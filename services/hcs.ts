import {
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  TransactionId,
  AccountId,
  TransactionReceiptQuery,
} from "@hiero-ledger/sdk";
import { existsSync } from "node:fs";
import { canonical, eventKey, type Message } from "./model";
import { read, save, required } from "./chain";
import { readTopic } from "./mirror";

export function operator() {
  const value = required("HCS_OPERATOR_KEY");
  const key =
    process.env.HCS_KEY_TYPE === "ecdsa"
      ? PrivateKey.fromStringECDSA(value)
      : PrivateKey.fromStringED25519(value);
  const account = AccountId.fromString(required("HCS_OPERATOR_ID"));
  return {
    client: Client.forTestnet({ scheduleNetworkUpdate: false }).setOperator(
      account,
      key,
    ),
    account,
    key,
  };
}

export type Pending = { state: "pending" | "done"; id: string; created: number };
export type Operation = "CONSENSUSCREATETOPIC" | "CONSENSUSSUBMITMESSAGE";
type MirrorTransaction = {
  transaction_id: string;
  name: string;
  result: string;
  entity_id: string;
  consensus_timestamp: string;
};
const topicId = /^0\.0\.[1-9]\d*$/;
const recoveryDelay = 180_000;

function reserve(path: string, account: AccountId): Pending {
  const item: Pending = {
    state: "pending",
    id: String(TransactionId.generate(account)),
    created: Date.now(),
  };
  save(path, item);
  return item;
}

async function mirrorResponse(mirror: string, path: string) {
  return fetch(new URL(path, mirror), { signal: AbortSignal.timeout(15_000) });
}

async function lookupFinalTransaction(
  mirror: string,
  item: Pending,
): Promise<MirrorTransaction | undefined> {
  // Check that the mirror has indexed past expiry *before* consulting its transaction index.
  const head = await mirrorResponse(
    mirror,
    "/api/v1/transactions?limit=1&order=desc",
  );
  if (!head.ok) throw Error("Mirror head HTTP " + head.status);
  const stamp = (await head.json()).transactions?.[0]?.consensus_timestamp;
  if (typeof stamp !== "string" || !/^\d{1,12}\.\d{9}$/.test(stamp))
    throw Error(
      "Waiting for Mirror Node finality: missing consensus timestamp",
    );
  const milliseconds = Number(stamp) * 1000;
  if (
    !Number.isFinite(milliseconds) ||
    milliseconds < item.created + recoveryDelay
  )
    throw Error("Waiting for Mirror Node finality");
  const [payer, time] = item.id.split("@");
  const id = payer + "-" + time.replace(".", "-");
  const result = await mirrorResponse(mirror, "/api/v1/transactions/" + id);
  if (result.status === 404) return undefined;
  if (!result.ok)
    throw Error("Mirror transaction lookup HTTP " + result.status);
  const rows = (await result.json()).transactions;
  if (
    !Array.isArray(rows) ||
    rows.length === 0 ||
    !rows.every(
      (row) =>
        row &&
        typeof row.transaction_id === "string" &&
        typeof row.name === "string" &&
        typeof row.result === "string",
    ) ||
    !rows.some((row) => row.transaction_id === id)
  )
    throw Error("Unexpected Mirror transaction response for " + id);
  return rows.find(
    (row) => row.transaction_id === id && row.result === "SUCCESS",
  );
}

type Recovery =
  | { kind: "complete"; entity: string; sequence?: string; timestamp?: string }
  | { kind: "retry" }
  | { kind: "expired" };
export async function recover(
  client: Client,
  mirror: string,
  item: Pending,
  operation: Operation,
  expectedTopic?: string,
): Promise<Recovery> {
  if (!Number.isSafeInteger(item.created) || item.created <= 0)
    throw Error("Invalid creation time in HCS transaction journal");
  const id = TransactionId.fromString(item.id);
  if (Date.now() - item.created < recoveryDelay) {
    const receipt = await new TransactionReceiptQuery()
      .setTransactionId(id)
      .setValidateStatus(false)
      .execute(client, 6500)
      .catch(() => null);
    if (receipt?.status.toString() !== "SUCCESS") return { kind: "retry" };
    const entity = expectedTopic ?? String(receipt.topicId ?? "");
    if (!topicId.test(entity))
      throw Error("HCS success receipt missing topic ID for " + item.id);
    return { kind: "complete", entity, sequence: receipt.topicSequenceNumber?.toString() };
  }
  const result = await lookupFinalTransaction(mirror, item);
  if (!result) return { kind: "expired" };
  if (
    result.name !== operation ||
    !topicId.test(result.entity_id) ||
    (expectedTopic && result.entity_id !== expectedTopic)
  )
    throw Error(
      "Unexpected HCS transaction or topic in mirror receipt for " + item.id,
    );
  return { kind: "complete", entity: result.entity_id, timestamp: result.consensus_timestamp };
}

export async function createTopic(dir: string, mirror: string) {
  const path = dir + "/topic.json";
  if (existsSync(path)) {
    const saved = read<string>(path);
    if (!topicId.test(saved)) throw Error("Invalid saved HCS topic ID");
    return saved;
  }
  const intent = dir + "/topic-create.json";
  const { client, account, key } = operator();
  try {
    let item: Pending | undefined = existsSync(intent)
      ? read<Pending>(intent)
      : undefined;
    if (item) {
      const recovered = await recover(
        client,
        mirror,
        item,
        "CONSENSUSCREATETOPIC",
      );
      if (recovered.kind === "complete") {
        save(path, recovered.entity);
        return recovered.entity;
      }
      if (recovered.kind === "expired") item = undefined;
      else if (
        TransactionId.fromString(item.id).accountId?.toString() !==
        account.toString()
      )
        throw Error("Pending topic creation uses a different operator");
    }
    item ??= reserve(intent, account);
    const tx = new TopicCreateTransaction()
      .setTopicMemo("Aegis | agent commerce audit v1")
      .setSubmitKey(key.publicKey)
      .setTransactionId(TransactionId.fromString(item.id))
      .setTransactionValidDuration(120)
      .setRegenerateTransactionId(false);
    const res = await tx.execute(client);
    const entity = String((await res.getReceipt(client)).topicId ?? "");
    if (!topicId.test(entity)) throw Error("HCS did not return a topic ID");
    save(path, entity);
    return entity;
  } finally {
    client.close();
  }
}

export async function hcsPublisher(dir: string, topic: string, mirror: string) {
  const { client, account } = operator();
  try {
    const known = new Set((await readTopic(mirror, topic)).map(eventKey));
    async function publish(m: Message) {
      const key = eventKey(m);
      const path = dir + "/outbox/" + topic + "/" + key + ".json";
      if (known.has(key)) {
        save(path, { state: "done", id: "mirror", created: Date.now() });
        return;
      }
      let item: Pending | undefined = existsSync(path) ? read(path) : undefined;
      if (item?.state === "done") return;
      const bytes = Buffer.from(canonical(m));
      if (bytes.length > 1024)
        throw Error("Audit message exceeds one HCS transaction");
      if (item) {
        const recovered = await recover(
          client,
          mirror,
          item,
          "CONSENSUSSUBMITMESSAGE",
          topic,
        );
        if (recovered.kind === "complete") {
          save(path, { ...item, state: "done" });
          known.add(key);
          return;
        }
        if (recovered.kind === "expired") item = undefined;
      }
      item ??= reserve(path, account);
      const result = await new TopicMessageSubmitTransaction()
        .setTopicId(topic)
        .setMessage(bytes)
        .setTransactionId(TransactionId.fromString(item.id))
        .setTransactionValidDuration(120)
        .setRegenerateTransactionId(false)
        .execute(client);
      await result.getReceipt(client);
      save(path, { ...item, state: "done" });
      known.add(key);
    }
    return { publish, close: () => client.close() };
  } catch (e) {
    client.close();
    throw e;
  }
}
