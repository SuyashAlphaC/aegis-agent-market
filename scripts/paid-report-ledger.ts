import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  AccountId, Client, Hbar, PublicKey, TopicCreateTransaction, TopicMessageSubmitTransaction, TransactionId,
} from "@hiero-ledger/sdk";
import { Interface, SigningKey, getAddress, getBytes, keccak256 } from "ethers";
import { recover, type Operation } from "../services/hcs";
import { ledgerIntent } from "../services/ledger-intent";
import { save } from "../services/chain";
import ledger from "../docs/paid-report-ledger.json";
import { publicMirror } from "../services/mirror";
import { canonical, digest } from "../services/model";

const topicIdPattern = /^0\.0\.[1-9]\d*$/;
const salesAddress = getAddress("0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373");
const escrowAddress = getAddress("0x504915f9e5589aB851a4BC752952437BfFE0C76A");
const body = canonical(JSON.parse(JSON.stringify(ledger)));
const ledgerDigest = digest(JSON.parse(body));

const salesEvents = new Interface([
  "event Purchased(uint256 indexed id,address indexed customer,bytes32 criteriaHash,uint256 price,uint256 cost)",
  "event Settled(uint256 indexed id,bool passed,uint256 revenue,uint256 supplierCost,uint256 refund)",
]);
const escrowEvents = new Interface([
  "event JobCreated(uint256 indexed jobId,address indexed buyer,address indexed worker,uint256 amount,uint256 bond,bytes32 criteriaHash,uint64 deadline,address verifier)",
  "event Resolved(uint256 indexed jobId,bool verdict,bool timedOut)",
]);

type Log = { address: string; topics: string[]; data: string; timestamp: string };
type Transaction = {
  consensus_timestamp: string;
  transaction_id: string;
  result: string;
  transfers: { account: string; amount: number }[];
};
type FundingAccount = { account: string; balance: { balance: number } };

async function mirror<T>(path: string, allowMissing = false): Promise<T | null> {
  const response = await fetch(new URL(path, publicMirror), { signal: AbortSignal.timeout(15_000) });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw Error(`Mirror Node HTTP ${response.status} for ${path}`);
  return await response.json() as T;
}

async function evidence<T>(path: string): Promise<T> {
  const result = await mirror<T>(path);
  if (!result) throw Error(`Missing Mirror Node response for ${path}`);
  return result;
}

async function receipt(timestamp: string) {
  const rows = await evidence<{ transactions: Transaction[] }>(`/api/v1/transactions?timestamp=eq:${timestamp}`);
  const native = rows.transactions.find((row) => row.consensus_timestamp === timestamp);
  if (!native || native.result !== "SUCCESS") throw Error(`Missing successful receipt at ${timestamp}`);
  const result = await evidence<{ result: string; amount: number; logs: Log[] }>(`/api/v1/contracts/results/${native.transaction_id}`);
  assert.equal(result.result, "SUCCESS");
  return { native, ...result };
}

function findEvent(logs: Log[], address: string, abi: Interface, name: string) {
  for (const log of logs) {
    if (getAddress(log.address) !== address) continue;
    const event = abi.parseLog(log);
    if (event?.name === name) return event.args;
  }
  throw Error(`Missing ${name} event in transaction`);
}

async function verifyLedger() {
  assert.equal(ledger.network, "hedera-testnet");
  assert.equal(ledger.chainId, 296);
  assert.ok(Buffer.byteLength(body) <= 1024, "Ledger must fit in a single HCS message");
  const [merchant, settled] = await Promise.all([
    evidence<{ evm_address: string }>(`/api/v1/contracts/${ledger.merchant}`),
    evidence<{ logs: Log[]; links: { next: string | null } }>(
      `/api/v1/contracts/${salesAddress}/results/logs?timestamp=gte:${ledger.from}&timestamp=lte:${ledger.through}&order=asc&limit=100`,
    ),
  ]);
  assert.equal(getAddress(merchant.evm_address), salesAddress);
  assert.equal(settled.links.next, null, "The snapshot must include every merchant settlement");
  const settlementTimes = settled.logs.filter((log) => salesEvents.parseLog(log)?.name === "Settled").map((log) => log.timestamp);
  assert.deepEqual(settlementTimes, ledger.orders.map((order) => order.settlement));

  for (const order of ledger.orders) {
    const [purchase, payout, settlement] = await Promise.all([
      receipt(order.purchase), receipt(order.payout), receipt(order.settlement),
    ]);
    const id = BigInt(order.id);
    const charge = findEvent(purchase.logs, salesAddress, salesEvents, "Purchased");
    const job = findEvent(purchase.logs, escrowAddress, escrowEvents, "JobCreated");
    const resolved = findEvent(payout.logs, escrowAddress, escrowEvents, "Resolved");
    const booked = findEvent(settlement.logs, salesAddress, salesEvents, "Settled");
    assert.equal(purchase.amount, order.revenue);
    assert.deepEqual([charge[0], charge[3], charge[4]], [id, BigInt(order.revenue), BigInt(order.supplierExpense)]);
    assert.deepEqual([job[0], job[1], job[3]], [id, salesAddress, BigInt(order.supplierExpense)]);
    assert.deepEqual([...resolved], [id, true, false]);
    assert.deepEqual([...booked], [id, true, BigInt(order.revenue), BigInt(order.supplierExpense), 0n]);
    const worker = await evidence<{ account: string }>(`/api/v1/accounts/${job[2]}`);
    const transfer = payout.native.transfers.find((entry) => entry.account === worker.account);
    assert.equal(BigInt(transfer?.amount ?? 0), BigInt(order.supplierExpense) + job[4]);
  }
  const revenue = ledger.orders.reduce((sum, order) => sum + order.revenue, 0);
  const supplierExpense = ledger.orders.reduce((sum, order) => sum + order.supplierExpense, 0);
  assert.deepEqual(ledger.totals, { revenue, supplierExpense, grossMarginBeforeFees: revenue - supplierExpense });
  console.log(`Verified ${ledger.orders.length} settlements and ${Buffer.byteLength(body)} ledger bytes.`);
  console.log(`Ledger digest ${ledgerDigest}`);
}

async function verifyMessage(topic: string, sequence: string, publicationWait = false) {
  if (!topicIdPattern.test(topic) || !/^[1-9]\d*$/.test(sequence)) throw Error("Invalid HCS topic or sequence");
  const tries = publicationWait ? 30 : 1;
  for (let attempt = 0; attempt < tries; attempt++) {
    const message = await mirror<{ message: string; consensus_timestamp: string; payer_account_id: string }>(
      `/api/v1/topics/${topic}/messages/${sequence}`, true,
    ).catch((error: unknown) => {
      if (!publicationWait || attempt === tries - 1) throw error;
      return null;
    });
    if (message) {
      assert.equal(Buffer.from(message.message, "base64").toString("utf8"), body);
      console.log(`Verified HCS ${topic} message ${sequence} at ${message.consensus_timestamp}, payer ${message.payer_account_id}.`);
      console.log(`https://hashscan.io/testnet/topic/${topic}`);
      console.log(`https://hashscan.io/testnet/transaction/${message.consensus_timestamp}`);
      return;
    }
    if (attempt < tries - 1) await delay(2000);
  }
  throw Error(`HCS message ${topic}/${sequence} is not visible in Mirror Node yet`);
}

const run = promisify(execFile);
async function windowsSigner(operation: "PublicKey" | "Sign", hash?: string) {
  const args = ["-NoProfile", "-NonInteractive", "-File",
    fileURLToPath(new URL("./paid-report-ledger-signer.ps1", import.meta.url)),
    "-Operation", operation, "-Name", `Aegis-Hcs-Ledger-${ledgerDigest.slice(2, 22)}`];
  if (hash) args.push("-Hash", hash);
  return (await run("pwsh.exe", args, { windowsHide: true })).stdout.trim();
}

async function signHederaTransaction(bytes: Uint8Array) {
  const signature = await windowsSigner("Sign", keccak256(bytes).slice(2));
  assert.match(signature, /^[0-9a-f]{128}$/i);
  // Windows can return a high-S ECDSA signature. Hedera expects its canonical low-S form.
  const curveOrder = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const s = BigInt(`0x${signature.slice(64)}`);
  const lowS = s > curveOrder / 2n ? curveOrder - s : s;
  return getBytes(`0x${signature.slice(0, 64)}${lowS.toString(16).padStart(64, "0")}`);
}

async function publish() {
  if (process.platform !== "win32") throw Error("Publishing uses the Windows non-exportable signer. Public verification works on other platforms.");
  const stateDir = new URL("../.aegis/", import.meta.url);
  const checkpoint = new URL(`paid-report-ledger-${ledgerDigest.slice(2, 22)}.json`, stateDir);
  const saved = await readFile(checkpoint, "utf8").then((value) => JSON.parse(value) as { topic: string; sequence?: string }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  let topic = saved?.topic;
  if (topic && !topicIdPattern.test(topic)) throw Error("Invalid topic in ledger checkpoint");
  if (topic && saved?.sequence) return verifyMessage(topic, saved.sequence, true);

  const uncompressed = await windowsSigner("PublicKey");
  assert.match(uncompressed, /^04[0-9a-f]{128}$/i);
  const key = PublicKey.fromBytesECDSA(getBytes(SigningKey.computePublicKey(`0x${uncompressed}`, true)));
  const address = getAddress(`0x${key.toEvmAddress().replace(/^0x/, "")}`);
  const fundingPath = `/api/v1/accounts/${address}`;
  console.log(`Hedera Testnet publisher ${address}. Waiting for an activated account.`);
  let account = await mirror<FundingAccount>(fundingPath, true);
  while (!account) {
    await delay(5000);
    account = await mirror<FundingAccount>(fundingPath, true);
  }
  const payer = AccountId.fromString(account.account);
  const client = Client.forTestnet({ scheduleNetworkUpdate: false })
    .setOperatorWith(AccountId.fromString(account.account), key, signHederaTransaction)
    .setRequestTimeout(20_000);
  try {
    await mkdir(stateDir, { recursive: true });
    const journal = fileURLToPath(checkpoint);
    async function execute(operation: Operation, target?: string): Promise<string> {
      const cost = target ? 30_000_000 : 200_000_000;
      for (let attempt = 0; ; attempt++) {
        const path = journal + "." + operation + "." + attempt;
        const { pending, fresh } = await ledgerIntent(path, payer);
        if (!fresh) {
          const found = await recover(client, publicMirror, pending, operation, target);
          if (found.kind === "expired") continue;
          if (found.kind === "complete") {
            if (!target) return found.entity;
            if (found.sequence && found.sequence !== "0") return found.sequence;
            const message = await evidence<{ topic_id: string; sequence_number: number }>(
              "/api/v1/topics/messages/" + found.timestamp,
            );
            assert.equal(message.topic_id, target);
            return String(message.sequence_number);
          }
        }
        let balance = await evidence<FundingAccount>(fundingPath);
        if (balance.balance.balance < cost) {
          console.log(`Waiting for ${cost / 1e8} test HBAR at ${address}.`);
          do {
            await delay(5000);
            balance = await evidence<FundingAccount>(fundingPath);
          } while (balance.balance.balance < cost);
          // Reconcile this same ID after the wait; its validity window may have passed.
          attempt--;
          continue;
        }
        const tx = target
          ? new TopicMessageSubmitTransaction().setTopicId(target).setMessage(body).setMaxChunks(1).setMaxTransactionFee(new Hbar(0.3))
          : new TopicCreateTransaction().setTopicMemo("Aegis paid reports ledger, December 5 2026").setSubmitKey(key).setMaxTransactionFee(new Hbar(1.5));
        tx.setTransactionId(TransactionId.fromString(pending.id)).setTransactionValidDuration(120).setRegenerateTransactionId(false);
        console.log(operation, pending.id);
        const receipt = await (await tx.execute(client)).getReceipt(client);
        const result = target ? receipt.topicSequenceNumber : receipt.topicId;
        if (!result) throw Error("Missing HCS receipt field for " + pending.id);
        return result.toString();
      }
    }
    if (!topic) {
      topic = await execute("CONSENSUSCREATETOPIC");
      assert.match(topic, topicIdPattern);
      save(journal, { topic });
    }
    // A previous publisher version may have confirmed submission and saved only its topic.
    const first = await mirror<{ message: string }>(`/api/v1/topics/${topic}/messages/1`, true);
    const sequence = first && Buffer.from(first.message, "base64").toString("utf8") === body
      ? "1" : await execute("CONSENSUSSUBMITMESSAGE", topic);
    save(journal, { topic, sequence });
    await verifyMessage(topic, sequence, true);
  } finally {
    client.close();
  }
}

const [action, topic, sequence] = process.argv.slice(2);
if (action !== undefined && action !== "--publish" && action !== "--verify-hcs") {
  throw Error("Use reports:ledger, reports:ledger -- --publish, or reports:ledger -- --verify-hcs TOPIC SEQUENCE");
}
await verifyLedger();
if (action === "--publish") await publish();
if (action === "--verify-hcs") await verifyMessage(topic, sequence);
