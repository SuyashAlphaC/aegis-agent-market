import { parse, isLosslessNumber } from "lossless-json";
import {
  digest,
  verifiedEntries,
  type Criteria,
  type Report,
  type Entry,
  type Message,
} from "./model";

export const publicMirror = "https://testnet.mirrornode.hedera.com";
export const sample: Criteria = {
  schema: "hedera-net-hbar/v1",
  account: "0.0.3747370",
  start: "1796371300.000000000",
  end: "1796371308.000000000",
};
function nanos(ts: string) {
  if (!/^\d{1,12}\.\d{9}$/.test(ts))
    throw Error("Expected a seconds.nanoseconds timestamp");
  return BigInt(ts.replace(".", ""));
}
export function validateCriteria(c: Criteria) {
  if (c.schema !== "hedera-net-hbar/v1" || !/^0\.0\.[1-9]\d*$/.test(c.account))
    throw Error("Unsupported Mirror Node query");
  const duration = nanos(c.end) - nanos(c.start);
  if (duration <= 0n || duration > 3600n * 10n ** 9n)
    throw Error("Report window must be between one nanosecond and one hour");
}
async function* pages(url: URL, request: typeof fetch) {
  const { origin, pathname } = url;
  const visited = new Set<string>();
  for (;;) {
    if (
      url.origin !== origin ||
      url.pathname !== pathname ||
      visited.has(url.href)
    )
      throw Error("Invalid Mirror Node pagination");
    visited.add(url.href);
    const res = await request(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw Error("Mirror Node HTTP " + res.status);
    const body = parse(await res.text()) as {
      transactions?: unknown[];
      messages?: unknown[];
      links: { next: string | null };
    };
    yield body;
    if (body.links.next === null) return;
    url = new URL(body.links.next, origin);
  }
}
export async function computeReport(
  c: Criteria,
  mirror: string,
  request: typeof fetch = fetch,
): Promise<Report> {
  validateCriteria(c);
  const url = new URL("/api/v1/transactions", mirror);
  url.searchParams.set("account.id", c.account);
  url.searchParams.append("timestamp", "gte:" + c.start);
  url.searchParams.append("timestamp", "lt:" + c.end);
  url.searchParams.set("order", "asc");
  url.searchParams.set("limit", "100");
  let net = 0n,
    transactions = 0;
  for await (const page of pages(url, request)) {
    if (!Array.isArray(page.transactions))
      throw Error("Missing transactions in Mirror Node response");
    for (const raw of page.transactions) {
      const tx = raw as {
        consensus_timestamp: string;
        transfers: { account: string; amount: unknown }[];
      };
      if (
        nanos(tx.consensus_timestamp) < nanos(c.start) ||
        nanos(tx.consensus_timestamp) >= nanos(c.end)
      )
        throw Error("Mirror returned out-of-window transaction");
      transactions++;
      for (const t of tx.transfers)
        if (t.account === c.account) {
          if (!isLosslessNumber(t.amount) || !/^-?\d+$/.test(t.amount.value))
            throw Error("Invalid tinybar amount");
          net += BigInt(t.amount.value);
        }
    }
  }
  return { criteriaHash: digest(c), transactions, netTinybar: String(net) };
}
export async function topicSnapshot(
  mirror: string,
  topic: string,
  request: typeof fetch = fetch,
) {
  if (!/^0\.0\.\d+$/.test(topic)) throw Error("Invalid HCS topic");
  const url = new URL(
    "/api/v1/topics/" + topic + "/messages?order=asc&limit=100",
    mirror,
  );
  const entries: Entry[] = [];
  for await (const page of pages(url, request)) {
    if (!Array.isArray(page.messages)) throw Error("Missing HCS messages");
    for (const obj of page.messages) {
      const row = obj as {
        message: string;
        sequence_number: unknown;
        consensus_timestamp: string;
      };
      const bytes = Uint8Array.from(atob(row.message), (c) => c.charCodeAt(0));
      const message = JSON.parse(new TextDecoder().decode(bytes)) as Message;
      const sequence = Number(row.sequence_number);
      if (sequence !== entries.length + 1)
        throw Error("Incomplete HCS history before sequence " + sequence);
      entries.push({
        ...message,
        sequence,
        timestamp: row.consensus_timestamp,
      });
    }
  }
  return {
    entries: verifiedEntries(entries),
    sequence: entries.at(-1)?.sequence ?? 0,
  };
}

export async function readTopic(
  mirror: string,
  topic: string,
  request: typeof fetch = fetch,
) {
  return (await topicSnapshot(mirror, topic, request)).entries;
}
