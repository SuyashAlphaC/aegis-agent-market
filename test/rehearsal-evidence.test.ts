import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Interface } from "ethers";
import {
  AccountId,
  PrivateKey,
  TopicMessageSubmitTransaction,
  Transaction,
  TransactionId,
} from "@hiero-ledger/sdk";
import { artifact } from "../services/chain";
import { computeReport, sample } from "../services/mirror";
import { canonical, digest, reputation, type Entry } from "../services/model";

const load = (file: string) => JSON.parse(readFileSync(file, "utf8"));
test("published rehearsal links every audit record to a mined contract event and reproduces the committed reports", async () => {
  const { entries, receipts, verdicts, contracts } = load(
    "docs/rehearsal/proof.json",
  );
  const replay = load("docs/rehearsal/replay.json");
  const wallet = new Interface(artifact("PolicyWallet").abi);
  const escrow = new Interface(artifact("JobEscrow").abi);
  const names = {
    SPEND_BLOCKED: "SpendBlocked",
    SPEND_EXECUTED: "SpendExecuted",
    JOB_CREATED: "JobCreated",
    JOB_ACCEPTED: "JobAccepted",
    DELIVERED: "Delivered",
    REVIEW_EXPIRED: "ReviewExpired",
    VERDICT: "Resolved",
  };
  assert.equal(entries.length, 12);
  const expected = await computeReport(
    sample,
    "http://fixture",
    async () => new Response(readFileSync("fixtures/transfers.json", "utf8")),
  );
  assert.equal(expected.netTinybar, "-1112568");
  for (const e of entries as Entry[]) {
    const { receipt } = receipts.find(
      (r: { id: string; chain: string }) =>
        r.id === e.txId && Number(r.chain) === e.chain,
    );
    assert.equal(receipt.status, 1);
    const log = receipt.logs.find(
      (l: { index: number }) => l.index === e.index,
    );
    const isWallet = e.type.startsWith("SPEND_");
    const address = isWallet
      ? e.chain === 31337
        ? contracts.market.wallet
        : contracts.identity.wallet
      : contracts.market.escrow;
    assert.equal(log.address.toLowerCase(), address.toLowerCase());
    assert.equal(
      (isWallet ? wallet : escrow).parseLog(log)?.name,
      names[e.type],
    );
    assert.equal(digest(e.payload), e.payloadHash);
  }
  for (const v of verdicts) {
    const delivery = (entries as Entry[]).find(
      (e) => e.type === "DELIVERED" && e.jobId === v.id,
    )!;
    assert.equal(digest(v.actual), delivery.payload.deliveryHash);
    assert.deepEqual(v.expected, expected);
    assert.equal(v.passed, digest(v.actual) === digest(expected));
  }
  for (const p of replay.profiles) {
    const { score, jobs } = reputation(entries, p.name);
    assert.deepEqual([p.score, p.jobs], [score, jobs]);
  }
});

test("all six HCS message types fit a single signed Hiero topic transaction", async () => {
  const { entries } = load("docs/rehearsal/proof.json") as { entries: Entry[] };
  const signer = PrivateKey.generateED25519();
  const account = AccountId.fromString("0.0.1001");
  for (const { sequence, timestamp, ...message } of entries) {
    const bytes = Buffer.from(canonical(message));
    assert.ok(bytes.length <= 1024);
    const prepared = new TopicMessageSubmitTransaction()
      .setTopicId("0.0.12345")
      .setMessage(bytes)
      .setTransactionId(TransactionId.generate(account))
      .setNodeAccountIds([AccountId.fromString("0.0.3")])
      .freeze();
    const signed = await prepared.sign(signer);
    const decoded = Transaction.fromBytes(
      signed.toBytes(),
    ) as TopicMessageSubmitTransaction;
    assert.deepEqual(Buffer.from(decoded.message!), bytes);
  }
});
