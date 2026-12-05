import { marketEscrowName } from "../services/escrow";
import {
  Interface,
  Transaction,
  getAddress,
  getBytes,
  hexlify,
  keccak256,
  toUtf8Bytes,
  type InterfaceAbi,
  type JsonRpcProvider,
} from "ethers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { provider, read, save } from "../services/chain";
import type { Deployment } from "../services/model";

const server = "https://sourcify.dev/server/v2";
type Name = "PolicyWallet" | "PolicyWalletFactory" | "JobEscrow" | "JobEscrowV2";
type Zone = "market" | "swaps";
type Artifact = {
  abi: InterfaceAbi;
  bytecode: { object: string };
  deployedBytecode: {
    object: string;
    immutableReferences?: Record<string, { start: number; length: number }[]>;
  };
  metadata: {
    compiler: { version: string };
    sources: Record<string, { keccak256: string }>;
    settings: {
      compilationTarget: Record<string, string>;
      [key: string]: unknown;
    };
  };
};

function compilerInput(name: Name) {
  const source =
    "src/" + (name === "PolicyWalletFactory" ? "PolicyWallet" : name) + ".sol";
  const a = read<Artifact>(join("out", source.slice(4), name + ".json"));
  const { compilationTarget, ...settings } = a.metadata.settings;
  if (compilationTarget[source] !== name)
    throw Error("Unexpected compiler target " + source);
  const sources: Record<string, { content: string }> = {};
  for (const [path, meta] of Object.entries(a.metadata.sources)) {
    const content = readFileSync(path, "utf8");
    if (keccak256(toUtf8Bytes(content)) !== meta.keccak256)
      throw Error("Source changed since compilation: " + path);
    sources[path] = { content };
  }
  return {
    artifact: a,
    input: { language: "Solidity", settings, sources },
    identifier: source + ":" + name,
  };
}

function compareRuntime(actual: string, a: Artifact) {
  const runtime = getBytes(actual);
  if (runtime.length !== getBytes(a.deployedBytecode.object).length)
    throw Error("On-chain runtime length differs");
  // Solidity patches immutable fields into the runtime during construction.
  // Their values are checked through the deployed contract below.
  for (const refs of Object.values(
    a.deployedBytecode.immutableReferences ?? {},
  ))
    for (const ref of refs) runtime.fill(0, ref.start, ref.start + ref.length);
  if (hexlify(runtime) !== a.deployedBytecode.object)
    throw Error("On-chain runtime differs from the compiled artifact");
}

async function preflight(
  dir: string,
  d: Deployment,
  zone: Zone,
  name: Name,
  rpc: JsonRpcProvider,
) {
  const net = d[zone];
  const address = getAddress(
    (name === "JobEscrow" || name === "JobEscrowV2")
      ? d.market.escrow
      : name === "PolicyWallet"
        ? net.wallet
        : net.factory,
  );
  const step = name === "PolicyWallet" ? "create-wallet" : name;
  const journal = read<{ raw: string }>(
    join(dir, "deploy-" + d.mode, net.chain + "-" + step + ".json"),
  );
  const signed = Transaction.from(journal.raw);
  const hash = keccak256(journal.raw);
  if (
    signed.chainId !== BigInt(net.chain) ||
    signed.from !== getAddress(d.owner)
  )
    throw Error("Journal sender or chain differs");
  const receipt = await rpc.getTransactionReceipt(hash);
  if (!receipt || receipt.status !== 1)
    throw Error("Missing successful creation receipt " + hash);
  const { artifact: a, input, identifier } = compilerInput(name);
  const abi = new Interface(a.abi);
  const getImmutable = async (method: string) => {
    const result = await rpc.call({
      to: address,
      data: abi.encodeFunctionData(method),
    });
    return getAddress(abi.decodeFunctionResult(method, result)[0]);
  };
  let constructorArgs = "0x";
  if (name === "PolicyWallet") {
    const factory = new Interface(
      compilerInput("PolicyWalletFactory").artifact.abi,
    );
    if (signed.to !== getAddress(net.factory))
      throw Error("Expected registered factory call for " + address);
    const args = factory.decodeFunctionData("createWallet", signed.data);
    const log = receipt.logs
      .filter((l) => getAddress(l.address) === getAddress(net.factory))
      .map((l) => factory.parseLog(l))
      .find(
        (l) =>
          l?.name === "WalletCreated" && getAddress(l.args.wallet) === address,
      );
    if (
      !log ||
      log.args.owner !== args[0] ||
      log.args.agentKey !== args[1] ||
      args[0] !== getAddress(d.owner) ||
      args[1] !== getAddress(d.buyer) ||
      (await getImmutable("owner")) !== args[0] ||
      (await getImmutable("agentKey")) !== args[1]
    )
      throw Error(
        "Wallet creation arguments, event or immutable getters differ",
      );
    // The factory forwards all six inputs to new PolicyWallet. Use the original
    // transaction for cap, expiry and recipients, which could have changed since.
    constructorArgs = abi.encodeDeploy(Array.from(args));
  } else {
    if (
      signed.to !== null ||
      !receipt.contractAddress ||
      getAddress(receipt.contractAddress) !== address
    )
      throw Error("Creation receipt address differs for " + address);
    if (name === "JobEscrow" || name === "JobEscrowV2") {
      const verifier = getAddress(d.verifier);
      if ((await getImmutable("trustedVerifier")) !== verifier)
        throw Error("Escrow verifier differs");
      constructorArgs = abi.encodeDeploy([verifier]);
    }
    if (signed.data !== a.bytecode.object + constructorArgs.slice(2))
      throw Error("Creation bytecode or constructor arguments differ");
  }
  compareRuntime(await rpc.getCode(address), a);
  return {
    chain: net.chain,
    address,
    name,
    constructorArgs,
    request: {
      stdJsonInput: input,
      compilerVersion: a.metadata.compiler.version,
      contractIdentifier: identifier,
      creationTransactionHash: hash,
    },
  };
}

type Target = Awaited<ReturnType<typeof preflight>>;
async function body(url: string, method: "POST" | "GET", data?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const result = await res.json();
  if (!res.ok && !(method === "POST" && res.status === 409))
    throw Error(result.message ?? "Sourcify HTTP " + res.status);
  return { status: res.status, result };
}

async function submit(target: Target, dir: string) {
  const { chain, address } = target;
  const { status, result } = await body(
    server + "/verify/" + chain + "/" + address,
    "POST",
    target.request,
  );
  if (status !== 409) {
    const id = result.verificationId;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))
      throw Error("Sourcify did not return a verification ID");
    const jobUrl = server + "/verify/" + id;
    console.log("Submitted", target.name, jobUrl);
    let complete = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      const job = (await body(jobUrl, "GET")).result;
      if (job.isJobCompleted) {
        if (job.error)
          throw Error(job.error.message ?? "Verification job failed");
        complete = true;
        break;
      }
      await wait(3000);
    }
    if (!complete) throw Error("Verification is pending; check " + jobUrl);
  }
  const resultUrl = server + "/contract/" + chain + "/" + address;
  const record = (await body(resultUrl, "GET")).result;
  if (
    String(record.chainId) !== String(chain) ||
    getAddress(record.address) !== address ||
    !["match", "exact_match"].includes(record.runtimeMatch)
  )
    throw Error("No confirmed runtime match at " + resultUrl);
  save(
    join(dir, "verification", chain + "-" + address + "-status.json"),
    record,
  );
  const explorer =
    chain === 296
      ? "https://hashscan.io/testnet/contract/"
      : "https://sepolia.etherscan.io/address/";
  console.log(
    target.name,
    "runtime",
    record.runtimeMatch,
    "creation",
    record.creationMatch ?? "unmatched",
    resultUrl,
    explorer + address,
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: "string", default: ".aegis/testnet" },
      submit: { type: "boolean", default: false },
    },
  });
  const dir = values.dir!;
  const d = read<Deployment>(join(dir, "deployment.json"));
  if (d.mode !== "local" && d.mode !== "testnet")
    throw Error("Unknown deployment mode");
  const local = d.mode === "local";
  if (values.submit && local)
    throw Error("Local rehearsals support only dry runs");
  if (
    d.market.chain !== (local ? 31337 : 296) ||
    d.swaps.chain !== (local ? 31338 : 11155111)
  )
    throw Error("Unexpected deployment chain");
  const targets: Target[] = [];
  for (const zone of ["market", "swaps"] as const) {
    const net = d[zone];
    const configured =
      zone === "market"
        ? process.env.HEDERA_RPC_URL
        : process.env.SEPOLIA_RPC_URL;
    const rpc = await provider((!local && configured) || net.rpc, net.chain);
    try {
      const contracts: Name[] =
        zone === "market"
          ? [marketEscrowName(d.market), "PolicyWalletFactory", "PolicyWallet"]
          : ["PolicyWalletFactory", "PolicyWallet"];
      for (const name of contracts) {
        const target = await preflight(dir, d, zone, name, rpc);
        save(
          join(dir, "verification", net.chain + "-" + name + ".json"),
          target,
        );
        console.log(
          "Checked",
          net.chain,
          name,
          target.address,
          "creation",
          target.request.creationTransactionHash,
        );
        targets.push(target);
      }
    } finally {
      rpc.destroy();
    }
  }
  if (!values.submit) {
    console.log(
      "Dry run complete. Prepared",
      targets.length,
      "verification requests in",
      join(dir, "verification"),
    );
    return;
  }
  for (const target of targets) await submit(target, dir);
}
main().catch((error) => {
  console.error(error.shortMessage ?? error.message);
  process.exitCode = 1;
});
