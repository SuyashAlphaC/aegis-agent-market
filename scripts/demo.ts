import { marketEscrowName } from "../services/escrow";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, readdirSync } from "node:fs";
import {
  AbiCoder,
  HDNodeWallet,
  Wallet,
  formatEther,
  parseEther,
} from "ethers";
import { deployMarkets } from "./deploy";
import { setupLocalEns } from "./local-ens";
import { localChain, mirrorFixture, sleep } from "./rehearsal";
import { registerFleet } from "./identities";
import { contract, deploy, mined, save, read } from "../services/chain";
import { runBuyerTool as buy } from "../services/buyer-tool";
import { work, verify, blocked } from "../services/agents";
import { indexChain } from "../services/indexer";
import { readTopic, sample } from "../services/mirror";
import { refreshProfiles } from "../services/writer";
import { swap, type Quote } from "../services/swap";
import type { Deployment, Entry } from "../services/model";
import type { ConsoleData } from "../web/app/console";
import { readAgentProfile } from "../services/ens";

const port = Number(process.env.PORT || 4242);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Invalid console port");
const localSite = "http://127.0.0.1:" + port + "/";
const serving = process.argv.includes("--serve");
const publishReplay = process.argv.includes("--record");
const cleanups: (() => void)[] = [];
function clean() {
  for (const f of cleanups.splice(0).reverse()) f();
}
process.once("SIGINT", () => {
  clean();
  process.exit(0);
});
process.once("SIGTERM", () => {
  clean();
  process.exit(0);
});
async function main() {
  execFileSync("forge", ["build", "--quiet"], { stdio: "inherit" });
  mkdirSync(".aegis", { recursive: true });
  const dir = mkdtempSync(".aegis/rehearsal-");
  const phrase = Wallet.createRandom().mnemonic!.phrase;
  const market = await localChain(
    31337,
    phrase,
    (f) => cleanups.push(f),
    serving ? 18545 : undefined,
  );
  const swaps = await localChain(
    31338,
    phrase,
    (f) => cleanups.push(f),
    serving ? 18546 : undefined,
  );
  const mirror = await mirrorFixture((f) => cleanups.push(f), dir);
  const [ownerM, buyer, honest, rogue, verifier] = await Promise.all(
    [0, 1, 2, 3, 4].map((i) => market.getSigner(i)),
  );
  const [ownerS, buyerS, writer] = await Promise.all(
    [0, 1, 5].map((i) => swaps.getSigner(i)),
  );
  const personal = {
    owner: ownerM.address,
    buyer: buyer.address,
    honest: honest.address,
    rogue: rogue.address,
    verifier: verifier.address,
  };
  const token = await deploy("LocalToken", ownerS);
  const router = await deploy("LocalRouter", ownerS, token);
  await mined(contract("LocalToken", token, ownerS).setMinter(router));
  const markets = await deployMarkets({
    market,
    swaps,
    mode: "local",
    ownerMarket: ownerM,
    ownerSwaps: ownerS,
    dir,
    ...personal,
    token,
    router,
  });
  const ens = await setupLocalEns(ownerS, "aegis.eth");
  const d: Deployment = {
    version: 1,
    mode: "local",
    parent: ens.parent,
    topic: "0.0.1",
    mirror: mirror.url,
    ens,
    ...markets,
    ...personal,
  };
  save(dir + "/deployment.json", d);
  await registerFleet(
    d,
    ownerS,
    writer.address,
    serving ? localSite : "https://suyashalphac.github.io/aegis-agent-market/",
    dir,
    mirror.url,
  );
  const audit = async () => {
    await indexChain(d, "market", market, dir, mirror.publish);
    await indexChain(d, "swaps", swaps, dir, mirror.publish);
    return readTopic(mirror.url, d.topic);
  };
  const wallet = contract("PolicyWallet", d.market.wallet, ownerM);
  const escrow = contract(marketEscrowName(d.market), d.market.escrow, ownerM);
  const opening = await market.getBalance(d.market.wallet);
  const price = parseEther("5");
  async function job(role: "honest" | "rogue") {
    const profile = await readAgentProfile(
      swaps,
      role + "." + d.parent,
      ens.universalResolver,
    );
    assert.equal(profile.address, d[role]);
    const { decision, id } = await buy(
      d,
      buyer,
      role,
      sample,
      profile.records["aegis.price"].split(" ")[0],
      dir,
      Number(profile.records["aegis.score"]),
    );
    assert.ok(id, decision.reason);
    const signer = role === "honest" ? honest : rogue;
    const report = await work(d, signer, id, role, dir);
    assert.equal(await market.getBalance(d.market.escrow), price + price / 5n);
    const workerBefore = await market.getBalance(signer.address);
    const passed = await verify(d, verifier, id, dir);
    assert.equal(passed, role === "honest");
    assert.equal((await escrow.jobs(id)).state, passed ? 4n : 5n);
    assert.equal(await market.getBalance(d.market.escrow), 0n);
    assert.equal(
      (await market.getBalance(signer.address)) - workerBefore,
      passed ? price + price / 5n : 0n,
    );
    console.log(
      role,
      "job",
      id,
      passed ? "paid" : "slashed",
      "reported",
      report.netTinybar,
      "tinybar",
    );
    return id;
  }
  const first = await job("honest");
  assert.equal(await market.getBalance(d.market.wallet), opening - price);
  const before = await wallet.spent();
  await blocked(d, buyer);
  assert.equal(await wallet.spent(), before);
  assert.equal(await market.getBalance(d.market.wallet), opening - price);
  console.log(
    "Off-allowlist payment blocked; balance and spending counter preserved.",
  );
  const second = await job("rogue");
  assert.equal(
    await market.getBalance(d.market.wallet),
    opening - price + price / 5n,
  );
  const amount = parseEther("0.001"),
    minOut = amount * 1990n;
  const deadline = (await swaps.getBlock("latest"))!.timestamp + 300;
  const data = contract(
    "LocalRouter",
    router,
    ownerS,
  ).interface.encodeFunctionData("execute", [
    "0x10",
    [
      AbiCoder.defaultAbiCoder().encode(
        ["address", "uint256"],
        [d.swaps.wallet, minOut],
      ),
    ],
    deadline,
  ]);
  const q: Quote = {
    router,
    token,
    wallet: d.swaps.wallet,
    amount: String(amount),
    minOut: String(minOut),
    data,
    validUntil: deadline,
    chainId: 31338,
  };
  await swap(d, q, ownerS, "approve");
  await swap(d, q, buyerS, "execute");
  assert.equal(
    await contract("LocalToken", token, ownerS).balanceOf(d.swaps.wallet),
    amount * 2000n,
  );
  const entries = await audit();
  assert.equal(entries.length, 12);
  assert.equal((await audit()).length, entries.length);
  const profiles = await refreshProfiles(d, writer, entries);
  assert.deepEqual(
    profiles.map((p) => [p.score, p.jobs]),
    [
      [50, 0],
      [67, 1],
      [20, 1],
    ],
  );
  const details = (e: Entry) => {
    switch (e.type) {
      case "REVIEW_EXPIRED":
        return "Review expired. The buyer recovered the price and the worker recovered the bond.";
      case "VERDICT":
        return e.payload.passed
          ? "Report matches the Mirror Node recomputation. Worker received 5 HBAR and its 1 HBAR bond."
          : "Report differs from Mirror Node. Buyer recovered 5 HBAR and the worker’s 1 HBAR bond.";
      case "SPEND_BLOCKED":
        return "Counterparty outside the allowlist. The wallet retained its balance and emitted SpendBlocked.";
      case "SPEND_EXECUTED":
        return e.chain === 31338
          ? "Rehearsal router delivered 2 LUSD to the policy wallet for 0.001 test ETH."
          : "Buyer wallet placed 5 test HBAR into job escrow.";
      case "JOB_ACCEPTED":
        return "Worker posted the 20% bond.";
      case "DELIVERED":
        return "Committed report " + e.payload.deliveryHash;
      case "JOB_CREATED":
        return (
          "Fixed account and time window committed as " + e.payload.criteriaHash
        );
    }
  };
  const snapshots: ConsoleData = {
    auditReady: true,
    network: "Local EVM rehearsal",
    topic: "0.0.1 (local)",
    profiles,
    events: entries.map((e) => ({
      ...e,
      detail: details(e),
      verdict: e.type === "VERDICT" ? e.payload.passed === true : undefined,
    })),
    policy: {
      symbol: "test HBAR",
      agentKey: d.buyer,
      address: d.market.wallet,
      owner: d.owner,
      dailyCap: formatEther(await wallet.dailyCap()),
      perTxMax: formatEther(await wallet.perTxMax()),
      expiry: Number(await wallet.expiry()),
      allowlist: Array.from(await wallet.getAllowlist()),
      spent: formatEther(await wallet.spent()),
      balance: formatEther(await market.getBalance(d.market.wallet)),
      revoked: await wallet.revoked(),
    },
  };
  save(dir + "/replay.json", snapshots);
  const receipts = await Promise.all(
    [...new Set(entries.map((e) => e.chain + "/" + e.txId))].map(async (k) => {
      const [chain, id] = k.split("/");
      const r = await (
        chain === "31338" ? swaps : market
      ).getTransactionReceipt(id);
      return { chain, id, receipt: r!.toJSON() };
    }),
  );
  const contracts = {
    market: {
      chain: d.market.chain,
      start: d.market.start,
      factory: d.market.factory,
      wallet: d.market.wallet,
      escrow: d.market.escrow,
    },
    identity: {
      chain: d.swaps.chain,
      start: d.swaps.start,
      factory: d.swaps.factory,
      wallet: d.swaps.wallet,
      router: d.swaps.router,
      outputToken: d.swaps.token,
      ...d.ens,
    },
  };
  const decisions = readdirSync(dir + "/plans")
    .sort()
    .map((f) => read(dir + "/plans/" + f));
  save(dir + "/proof.json", {
    mode: "local-rehearsal",
    marketChain: 31337,
    identityChain: 31338,
    contracts,
    decisions,
    source:
      "Captured Hedera REST response, local HCS transport, local ENS fixtures and fixed-rate router",
    entries,
    receipts,
    criteria: sample,
    verdicts: [first, second].map((k) =>
      read(dir + "/verdicts/" + k + ".json"),
    ),
    profiles,
  });
  if (publishReplay) {
    save("docs/rehearsal/replay.json", snapshots);
    cpSync(dir + "/proof.json", "docs/rehearsal/proof.json");
    cpSync(dir + "/agents", "docs/rehearsal/agents", { recursive: true });
  }
  console.log(
    "Verified",
    entries.length,
    "audit records. Scores:",
    profiles.map((p) => p.score).join(", "),
    ". Evidence in",
    dir,
  );
  if (serving) {
    save("web/public/local.json", d);
    cleanups.push(() => rmSync("web/public/local.json", { force: true }));
    save(dir + "/local-owner.json", {
      chain: 31337,
      privateKey: HDNodeWallet.fromPhrase(phrase).privateKey,
    });
    console.log(
      "Interactive console at " +
        localSite +
        "?mode=live. Disposable local owner key:",
      dir + "/local-owner.json",
    );
    const web = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "dev",
        "web",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      { stdio: "inherit" },
    );
    cleanups.push(() => web.kill());
    let done = false;
    web.once("exit", (code) => {
      done = true;
      if (code) process.exitCode = code;
    });
    while (!done) {
      await sleep(4000);
      if (!done) await refreshProfiles(d, writer, await audit());
    }
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(clean);
