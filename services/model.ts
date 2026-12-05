import { keccak256, toUtf8Bytes } from "ethers";

export type Value =
  | string
  | boolean
  | number
  | null
  | Value[]
  | { [k: string]: Value };
export function canonical(value: Value): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
        .join(",") +
      "}"
    );
  if (typeof value === "number" && !Number.isSafeInteger(value))
    throw Error("Unsafe JSON integer");
  return JSON.stringify(value);
}
export function digest(value: Value) {
  return keccak256(toUtf8Bytes(canonical(value)));
}

export type Criteria = {
  schema: "hedera-net-hbar/v1";
  account: string;
  start: string;
  end: string;
};
export type Report = {
  criteriaHash: string;
  transactions: number;
  netTinybar: string;
};
export type EventType =
  | "JOB_CREATED"
  | "JOB_ACCEPTED"
  | "DELIVERED"
  | "REVIEW_EXPIRED"
  | "VERDICT"
  | "SPEND_EXECUTED"
  | "SPEND_BLOCKED";
export type Message = {
  v: 1;
  chain: number;
  txId: string;
  index: number;
  type: EventType;
  jobId: string;
  agent: string;
  payload: Record<string, string | boolean>;
  payloadHash: string;
};
export type Entry = Message & { sequence: number; timestamp: string };
export const eventKey = (e: Message) => [e.chain, e.txId, e.index].join("/");
export const score = (c: number, f: number) =>
  Math.round((100 * (c + 1)) / (c + 3 * f + 2));
export function verifiedEntries(rows: Entry[]) {
  const seen = new Map<string, string>();
  return [...rows]
    .sort((a, b) => a.sequence - b.sequence)
    .filter((e) => {
      if (
        e.v !== 1 ||
        !Number.isSafeInteger(e.sequence) ||
        e.sequence < 1 ||
        !Number.isSafeInteger(e.chain) ||
        e.chain < 1 ||
        !Number.isSafeInteger(e.index) ||
        e.index < 0 ||
        !/^0x[0-9a-f]{64}$/i.test(e.txId) ||
        !e.payload ||
        ![
          "JOB_CREATED",
          "JOB_ACCEPTED",
          "DELIVERED",
          "REVIEW_EXPIRED",
          "VERDICT",
          "SPEND_EXECUTED",
          "SPEND_BLOCKED",
        ].includes(e.type) ||
        digest(e.payload) !== e.payloadHash
      )
        throw Error("Invalid audit message at sequence " + e.sequence);
      const key = eventKey(e);
      const identity = canonical([e.type, e.jobId, e.agent, e.payloadHash]);
      if (seen.has(key)) {
        if (seen.get(key) !== identity)
          throw Error("Conflicting audit messages for " + key);
        return false;
      }
      seen.set(key, identity);
      return true;
    });
}
export function reputation(rows: Entry[], name: string) {
  const jobs = new Set<string>();
  let c = 0,
    f = 0;
  for (const e of verifiedEntries(rows)) {
    if (
      e.agent !== name ||
      e.type !== "VERDICT" ||
      e.payload.accepted === false
    )
      continue;
    if (typeof e.payload.passed !== "boolean")
      throw Error("Verdict missing boolean result");
    const id = e.chain + "/" + e.payload.escrow + "/" + e.jobId;
    if (jobs.has(id)) continue;
    jobs.add(id);
    if (e.payload.passed) c++;
    else f++;
  }
  return { score: score(c, f), jobs: c + f, passed: c, failed: f };
}
export type Deployment = {
  version: 1;
  mode: "testnet" | "local";
  parent: string;
  topic: string;
  mirror: string;
  owner: string;
  buyer: string;
  honest: string;
  rogue: string;
  verifier: string;
  market: {
    chain: number;
    rpc: string;
    start: number;
    factory: string;
    wallet: string;
    escrow: string;
    escrowVersion?: 1 | 2;
    legacyEscrow?: string;
  };
  swaps: {
    chain: number;
    rpc: string;
    start: number;
    factory: string;
    wallet: string;
    router: string;
    token: string;
  };
  ens: {
    parent: string;
    registry: string;
    resolver: string;
    universalResolver?: string;
  };
};
