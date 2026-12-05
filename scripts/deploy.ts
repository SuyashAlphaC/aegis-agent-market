// Deployment signs a transaction, checkpoints it privately, then broadcasts it. A retry
// resubmits the same hash, including for the initial native transfer to each wallet.
import {
  ContractFactory,
  Interface,
  JsonRpcProvider,
  Signer,
  Transaction,
  ZeroAddress,
  getAddress,
  keccak256,
  parseEther,
  parseUnits,
  type TransactionRequest,
} from "ethers";
import {
  existsSync,
  linkSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { artifact, contract, read } from "../services/chain";
import type { Deployment } from "../services/model";
import { SEPOLIA_ROUTER } from "../services/swap";

type Setup = {
  market: JsonRpcProvider;
  swaps: JsonRpcProvider;
  ownerMarket: Signer;
  ownerSwaps: Signer;
  buyer: string;
  honest: string;
  rogue: string;
  verifier: string;
  mode: Deployment["mode"];
  dir: string;
  token: string;
  router: string;
};
type Network = {
  provider: JsonRpcProvider;
  signer: Signer;
  chain: number;
  owner: string;
  journal: string;
};
type Anchor = { number: number; hash: string; timestamp: number };

function checkpoint<T>(file: string, value: T): T {
  // A concurrent run can win the link. Both then use its fully written transaction.
  const temp = file + "." + randomUUID() + ".tmp";
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  try {
    linkSync(temp, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(temp);
  }
  return read<T>(file);
}

async function assertChain(provider: JsonRpcProvider, chain: number) {
  if (BigInt(await provider.send("eth_chainId", [])) !== BigInt(chain))
    throw Error("Refusing deployment on unexpected chain; expected " + chain);
}

async function anchor(provider: JsonRpcProvider): Promise<Anchor> {
  const block = await provider.getBlock("latest");
  if (!block?.hash) throw Error("Cannot determine deployment start block");
  return { number: block.number, hash: block.hash, timestamp: block.timestamp };
}

export async function transact(
  net: Network,
  step: string,
  request: TransactionRequest,
) {
  await assertChain(net.provider, net.chain);
  const file = join(net.journal, net.chain + "-" + step + ".json");
  let raw: string;
  if (existsSync(file)) {
    raw = read<{ raw: string }>(file).raw;
  } else {
    const nonce = Number(
      BigInt(
        await net.provider.send("eth_getTransactionCount", [
          net.owner,
          "pending",
        ]),
      ),
    );
    // Sepolia's state creation cost can exceed the fixed Hedera gas allowance.
    let gasLimit = request.gasLimit;
    let fees: TransactionRequest;
    if (net.chain === 11155111) {
      const [estimate, prices] = await Promise.all([
        net.provider.estimateGas({
          ...request,
          from: net.owner,
          gasLimit: undefined,
        }),
        net.provider.getFeeData(),
      ]);
      gasLimit = estimate + estimate / 10n;
      if (prices.maxFeePerGas === null || prices.maxPriorityFeePerGas === null)
        throw Error("Sepolia fee estimate unavailable");
      fees = {
        type: 2,
        maxFeePerGas: prices.maxFeePerGas,
        maxPriorityFeePerGas: prices.maxPriorityFeePerGas,
      };
    } else {
      fees = {
        type: 0,
        gasPrice: BigInt(await net.provider.send("eth_gasPrice", [])),
      };
    }
    const signed = await net.signer.signTransaction({
      ...request,
      gasLimit,
      from: net.owner,
      nonce,
      ...fees,
      chainId: net.chain,
    });
    raw = checkpoint(file, { raw: signed }).raw;
  }
  const tx = Transaction.from(raw);
  if (
    tx.from !== net.owner ||
    tx.chainId !== BigInt(net.chain) ||
    tx.to !== (request.to ?? null) ||
    tx.data !== (request.data ?? "0x") ||
    tx.value !== BigInt(request.value ?? 0)
  )
    throw Error("Saved " + step + " transaction differs from deployment plan");
  const hash = keccak256(raw);
  let receipt = await net.provider.getTransactionReceipt(hash);
  if (!receipt) {
    if (!(await net.provider.getTransaction(hash))) {
      try {
        await net.provider.broadcastTransaction(raw);
      } catch (error) {
        if (!(await net.provider.getTransaction(hash))) throw error;
      }
    }
    receipt = await net.provider.waitForTransaction(hash, 1, 120_000);
  }
  if (!receipt || receipt.status !== 1)
    throw Error(
      "Deployment " + step + " did not confirm successfully: " + hash,
    );
  return receipt;
}

async function createContract(net: Network, name: string, ...args: unknown[]) {
  const a = artifact(name);
  const data = (
    await new ContractFactory(a.abi, a.bytecode.object).getDeployTransaction(
      ...args,
    )
  ).data;
  const tx = await transact(net, name, { data, gasLimit: 5_500_000n });
  if (
    !tx.contractAddress ||
    (await net.provider.getCode(tx.contractAddress)) === "0x"
  )
    throw Error("Deployed bytecode missing for " + name);
  return getAddress(tx.contractAddress);
}

async function prepareWallet(
  net: Network,
  buyer: string,
  recipients: string[],
  cap: bigint,
  perTx: bigint,
  expiry: number,
  funding: bigint,
) {
  const factory = await createContract(net, "PolicyWalletFactory");
  const factoryAbi = new Interface(artifact("PolicyWalletFactory").abi);
  const data = factoryAbi.encodeFunctionData("createWallet", [
    net.owner,
    buyer,
    cap,
    perTx,
    expiry,
    recipients,
  ]);
  await transact(net, "create-wallet", {
    to: factory,
    data,
    gasLimit: 3_500_000n,
  });
  const wallet = getAddress(
    await contract("PolicyWalletFactory", factory, net.provider).walletOf(
      net.owner,
      buyer,
    ),
  );
  if (wallet === ZeroAddress || (await net.provider.getCode(wallet)) === "0x")
    throw Error("Policy wallet is missing");
  if (funding > 0n)
    await transact(net, "fund-wallet", {
      to: wallet,
      value: funding,
      gasLimit: 100_000n,
    });
  return { factory, wallet };
}

function publicRpc(
  provider: JsonRpcProvider,
  mode: Setup["mode"],
  env: string,
  fallback: string,
) {
  // Signing RPCs can contain metered API keys in the path. Only local node URLs or
  // explicitly public RPCs are copied to the deployment manifest.
  const url = new URL(
    mode === "local"
      ? provider._getConnection().url
      : process.env[env] || fallback,
  );
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (mode === "local"
      ? !local ||
        url.pathname !== "/" ||
        !["http:", "https:"].includes(url.protocol)
      : url.protocol !== "https:")
  )
    throw Error("Use a credential-free browser RPC endpoint for " + env);
  return url.href;
}

export async function deployMarkets(
  s: Setup,
): Promise<Pick<Deployment, "market" | "swaps">> {
  const local = s.mode === "local";
  if (!local && s.mode !== "testnet") throw Error("Unknown deployment mode");
  const chains = local ? [31337, 31338] : [296, 11155111];
  await Promise.all([
    assertChain(s.market, chains[0]),
    assertChain(s.swaps, chains[1]),
  ]);
  const owner = getAddress(await s.ownerMarket.getAddress());
  if (owner !== getAddress(await s.ownerSwaps.getAddress()))
    throw Error("Both wallets must use the same owner");
  const [buyer, honest, rogue, verifier, token, router] = [
    s.buyer,
    s.honest,
    s.rogue,
    s.verifier,
    s.token,
    s.router,
  ].map(getAddress);
  const actors = [owner, buyer, honest, rogue, verifier];
  if (actors.includes(ZeroAddress) || new Set(actors).size !== actors.length)
    throw Error("Use distinct, nonzero agent and owner addresses");
  if (token === router || (!local && router !== getAddress(SEPOLIA_ROUTER)))
    throw Error("Unexpected swap router or token");
  if (
    (
      await Promise.all([s.swaps.getCode(token), s.swaps.getCode(router)])
    ).includes("0x")
  )
    throw Error("Missing swap router or token bytecode");
  const mrpc = publicRpc(
    s.market,
    s.mode,
    "PUBLIC_HEDERA_RPC_URL",
    "https://testnet.hashio.io/api",
  );
  const srpc = publicRpc(
    s.swaps,
    s.mode,
    "PUBLIC_SEPOLIA_RPC_URL",
    "https://ethereum-sepolia-rpc.publicnode.com",
  );
  const hbar = process.env.MARKET_FUND_HBAR || "25";
  const eth = process.env.SWAP_FUND_ETH || "0.005";
  const marketFunding =
    parseUnits(hbar, local ? 18 : 8) * (local ? 1n : 10n ** 10n);
  const swapFunding = parseEther(eth);
  if (marketFunding < 0n || swapFunding < 0n)
    throw Error("Initial funding must be nonnegative");

  const journal = join(s.dir, "deploy-" + s.mode);
  mkdirSync(journal, { recursive: true, mode: 0o700 });
  const file = join(journal, "plan.json");
  const config = {
    actors,
    token,
    router,
    marketFunding: String(marketFunding),
    swapFunding: String(swapFunding),
  };
  // Legacy plans retain their original creation transaction and escrow bytecode on retry.
  type Plan = {
    escrowVersion?: 2;
    config: typeof config;
    market: Anchor;
    swaps: Anchor;
  };
  const plan = existsSync(file)
    ? read<Plan>(file)
    : checkpoint<Plan>(file, {
        escrowVersion: 2,
        config,
        market: await anchor(s.market),
        swaps: await anchor(s.swaps),
      });
  if (JSON.stringify(plan.config) !== JSON.stringify(config))
    throw Error(
      "Deployment configuration changed; inspect the existing deployment journal",
    );
  const [mAnchor, sAnchor] = await Promise.all([
    s.market.getBlock(plan.market.number),
    s.swaps.getBlock(plan.swaps.number),
  ]);
  if (mAnchor?.hash !== plan.market.hash || sAnchor?.hash !== plan.swaps.hash)
    throw Error("Checkpoint belongs to a different chain history");

  const marketNet: Network = {
    provider: s.market,
    signer: s.ownerMarket,
    chain: chains[0],
    owner,
    journal,
  };
  const swapNet: Network = {
    provider: s.swaps,
    signer: s.ownerSwaps,
    chain: chains[1],
    owner,
    journal,
  };
  const decimals = local ? 18 : 8;
  const lifetime = 30 * 24 * 3600;
  const escrowVersion = plan.escrowVersion ?? 1;
  const escrow = await createContract(
    marketNet, escrowVersion === 2 ? "JobEscrowV2" : "JobEscrow", verifier,
  );
  const market = await prepareWallet(
    marketNet,
    buyer,
    [escrow, honest, rogue],
    parseUnits("50", decimals),
    parseUnits("10", decimals),
    plan.market.timestamp + lifetime,
    marketFunding,
  );
  const swaps = await prepareWallet(
    swapNet,
    buyer,
    [router, token],
    parseEther("0.01"),
    parseEther("0.005"),
    plan.swaps.timestamp + lifetime,
    swapFunding,
  );
  return {
    market: {
      ...market,
      escrow,
      escrowVersion,
      chain: chains[0],
      start: plan.market.number,
      rpc: mrpc,
    },
    swaps: {
      ...swaps,
      router,
      token,
      chain: chains[1],
      start: plan.swaps.number,
      rpc: srpc,
    },
  };
}
