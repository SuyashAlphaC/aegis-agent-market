// Read-only checks for the public operator's own accounts. This command never signs.
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import {
  formatEther,
  parseEther,
  getAddress,
  isAddress,
  Wallet,
  FetchRequest,
  JsonRpcProvider,
} from "ethers";
import { PrivateKey } from "@hiero-ledger/sdk";
import { readEnsParent } from "../services/ens";
import { publicMirror } from "../services/mirror";
import { read } from "../services/chain";
import type { Deployment } from "../services/model";

async function main() {
  const blockers: string[] = [],
    marketTasks: string[] = [];
  const marketRpc = new FetchRequest(
    process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
  );
  const swapRpc = new FetchRequest(
    process.env.SEPOLIA_RPC_URL ||
      "https://ethereum-sepolia-rpc.publicnode.com",
  );
  marketRpc.timeout = swapRpc.timeout = 12000;
  const market = new JsonRpcProvider(marketRpc, 296, { batchMaxCount: 1 });
  const swaps = new JsonRpcProvider(swapRpc, 11155111, { batchMaxCount: 1 });
  try {
    await Promise.all([market.getNetwork(), swaps.getNetwork()]);
    const manifest = ".aegis/testnet/deployment.json";
    const deployment = existsSync(manifest)
      ? read<Deployment>(manifest)
      : undefined;
    const deployed =
      deployment?.mode === "testnet" &&
      deployment.market.chain === 296 &&
      deployment.swaps.chain === 11155111 &&
      [deployment.market.wallet, deployment.swaps.wallet].every(isAddress) &&
      (
        await Promise.all([
          market.getCode(deployment.market.wallet),
          swaps.getCode(deployment.swaps.wallet),
        ])
      ).every((code) => code !== "0x");
    const checked = new Date().toISOString();
    const balances: Record<
      string,
      { address: string; hbar?: string; eth?: string }
    > = {};
    for (const role of [
      "OWNER",
      "BUYER",
      "HONEST",
      "ROGUE",
      "VERIFIER",
      "ENS_WRITER",
    ]) {
      const key =
        process.env[role + "_KEY"] ||
        (role === "ENS_WRITER" && process.env.OWNER_KEY);
      if (!key) {
        blockers.push("Set " + role + "_KEY locally.");
        continue;
      }
      let address: string;
      try {
        address = new Wallet(key).address;
      } catch {
        throw Error("Invalid " + role + "_KEY");
      }
      const entry: (typeof balances)[string] = { address };
      balances[role] = entry;
      if (role !== "ENS_WRITER") {
        const value = await market.getBalance(address);
        entry.hbar = formatEther(value);
        const minimum =
          role === "OWNER" && !(deployed && deployment?.owner === address)
            ? parseEther(process.env.MARKET_FUND_HBAR || "25")
            : role === "HONEST" || role === "ROGUE"
              ? parseEther("1")
              : 0n;
        if (value <= minimum)
          (role === "OWNER" ? blockers : marketTasks).push(
            "Fund " +
              role +
              " on Hedera testnet for " +
              (minimum ? formatEther(minimum) + " HBAR plus gas" : "gas") +
              (role === "HONEST" || role === "ROGUE"
                ? " before its next bonded job."
                : "."),
          );
      }
      if (["OWNER", "BUYER", "ENS_WRITER"].includes(role)) {
        const value = await swaps.getBalance(address);
        entry.eth = formatEther(value);
        const minimum =
          role === "OWNER" && !(deployed && deployment?.owner === address)
            ? parseEther(process.env.SWAP_FUND_ETH || "0.005")
            : 0n;
        if (value <= minimum)
          (role === "OWNER" ? blockers : marketTasks).push(
            "Fund " +
              role +
              " on Sepolia for " +
              (minimum ? formatEther(minimum) + " ETH plus gas." : "gas."),
          );
      }
    }
    const hcsKey = process.env.HCS_OPERATOR_KEY;
    let operatorId: string | null = null;
    if (!hcsKey) blockers.push("Set the HCS operator key locally.");
    else {
      const ecdsa = process.env.HCS_KEY_TYPE === "ecdsa";
      const key = ecdsa
        ? PrivateKey.fromStringECDSA(hcsKey)
        : PrivateKey.fromStringED25519(hcsKey);
      const identity =
        process.env.HCS_OPERATOR_ID ||
        (ecdsa ? "0x" + key.publicKey.toEvmAddress() : "");
      if (!identity) blockers.push("Set HCS_OPERATOR_ID.");
      else {
        const response = await fetch(
          publicMirror + "/api/v1/accounts/" + encodeURIComponent(identity),
          { signal: AbortSignal.timeout(15000) },
        );
        if (response.status === 404)
          blockers.push(
            "Fund and activate the HCS operator, then set HCS_OPERATOR_ID to its 0.0 account number.",
          );
        else if (!response.ok)
          throw Error("Hedera operator lookup HTTP " + response.status);
        else {
          const account = await response.json();
          operatorId = account.account;
          if (!process.env.HCS_OPERATOR_ID)
            blockers.push("Set HCS_OPERATOR_ID=" + operatorId);
          if (account.balance?.balance <= 0)
            blockers.push("Fund the HCS operator.");
          if (
            account.key?.key?.toLowerCase() !==
            key.publicKey.toStringRaw().toLowerCase()
          )
            blockers.push(
              "The configured operator key is not published as the account key. Complete alias activation or select the matching Hedera operator.",
            );
        }
      }
    }
    const parent = process.env.ENS_PARENT;
    const namespace = parent ? await readEnsParent(swaps, parent) : null;
    if (!namespace?.active || namespace.owner !== balances.OWNER?.address)
      blockers.push(
        "Register an active Sepolia ENSv2 parent with OWNER, then set ENS_PARENT.",
      );
    const token = process.env.SEPOLIA_TOKEN_OUT;
    const tokenDeployed =
      !!token &&
      isAddress(token) &&
      (await swaps.getCode(getAddress(token))) !== "0x";
    if (!tokenDeployed)
      blockers.push("Configure a deployed Sepolia output token.");
    if (!process.env.UNISWAP_API_KEY)
      marketTasks.push("Set UNISWAP_API_KEY for the swap quote and execution.");
    const report = {
      checked,
      deployed: Boolean(deployed),
      chains: { hedera: 296, sepolia: 11155111 },
      balances,
      operatorId,
      parent,
      namespace,
      token,
      tokenDeployed,
      blockers,
      marketTasks,
    };
    mkdirSync(".aegis/testnet", { recursive: true, mode: 0o700 });
    writeFileSync(
      ".aegis/testnet/readiness.json",
      JSON.stringify(report, null, 2) + "\n",
      { mode: 0o600 },
    );
    console.table(balances);
    for (const message of [...blockers, ...marketTasks]) console.log(message);
    console.log(
      "Public deployment readiness written to .aegis/testnet/readiness.json",
    );
    if (blockers.length || marketTasks.length) process.exitCode = 1;
  } finally {
    market.destroy();
    swaps.destroy();
  }
}
main().catch((error) => {
  console.error(
    error instanceof Error && error.message.length < 160
      ? error.message
      : "Public readiness check failed; inspect the RPC endpoints and operator configuration.",
  );
  process.exitCode = 1;
});
