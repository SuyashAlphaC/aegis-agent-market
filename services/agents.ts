import { checkWorkWindow, marketEscrowName } from "./escrow";
import {
  Contract,
  ZeroAddress,
  parseUnits,
  type Provider,
  type Signer,
  type TransactionReceipt,
} from "ethers";
import { existsSync } from "node:fs";
import { contract, gas, mined, read, save } from "./chain";
import { computeReport, validateCriteria } from "./mirror";
import {
  digest,
  type Value,
  type Criteria,
  type Report,
  type Deployment,
} from "./model";

export type WorkerRole = "honest" | "rogue";
export const marketDecimals = (d: Deployment) =>
  d.mode === "testnet" ? 8 : 18;
export const relayValue = (d: Deployment, n: bigint) =>
  d.mode === "testnet" ? n * 10_000_000_000n : n;
export function evidence(dir: string, value: Value) {
  const hash = digest(value);
  save(dir + "/objects/" + hash + ".json", value);
  return hash;
}
function loadObject<T extends Value>(dir: string, hash: string): T {
  const obj = read<T>(dir + "/objects/" + hash + ".json");
  if (digest(obj) !== hash) throw Error("Evidence file hash mismatch: " + hash);
  return obj;
}
function event(
  receipt: TransactionReceipt,
  address: string,
  c: Contract,
  name: string,
  jobId?: bigint,
) {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== address.toLowerCase()) continue;
    const parsed = c.interface.parseLog(log);
    if (
      parsed?.name === name &&
      (jobId === undefined || parsed.args.jobId === jobId)
    )
      return parsed.args;
  }
}
type Plan = { action: "hire" | "skip"; reason: string };
export async function plan(
  input: {
    worker: string;
    price: string;
    available: string;
    score: number;
    criteria: Criteria;
  },
  dir: string,
  gemini?: { key: string; model: string },
): Promise<Plan> {
  const cache =
    dir +
    "/plans/" +
    digest({ ...input, model: gemini?.model ?? "rules-v1" }) +
    ".json";
  if (existsSync(cache)) return read(cache);
  let decision: Plan;
  if (BigInt(input.price) > BigInt(input.available))
    decision = {
      action: "skip",
      reason: "Available policy budget is below the quoted price.",
    };
  else if (!gemini)
    decision =
      input.score >= 40
        ? {
            action: "hire",
            reason:
              "The worker meets the reputation floor and the report fits the policy budget.",
          }
        : {
            action: "skip",
            reason: "The worker falls below the reputation floor.",
          };
  else {
    if (!/^[a-z\d.-]+$/i.test(gemini.model))
      throw Error("Invalid Gemini model ID");
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        gemini.model +
        ":generateContent",
      {
        method: "POST",
        headers: {
          "x-goog-api-key": gemini.key,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    "You are a buyer procuring a fixed Hedera report. Hire only if within budget and reputation >=40/100. Return JSON with action (hire or skip) and one short reason. Terms: " +
                    JSON.stringify(input),
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0,
          },
        }),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!res.ok) throw Error("Gemini planner HTTP " + res.status);
    const body = await res.json();
    decision = JSON.parse(
      body.candidates?.[0]?.content?.parts?.[0]?.text ?? "null",
    );
    if (
      !decision ||
      !["hire", "skip"].includes(decision.action) ||
      typeof decision.reason !== "string"
    )
      throw Error("Invalid Gemini decision");
    if (input.score < 40 && decision.action === "hire")
      throw Error("Planner decision violates buyer reputation floor");
  }
  save(cache, decision);
  return decision;
}
export async function buy(
  d: Deployment,
  signer: Signer,
  role: WorkerRole,
  criteria: Criteria,
  price: string,
  dir: string,
  rating: number,
  gemini?: { key: string; model: string },
) {
  validateCriteria(criteria);
  if (
    BigInt(criteria.end.split(".")[0]) >
    BigInt(Math.floor(Date.now() / 1000) - 60)
  )
    throw Error(
      "Choose a settled Mirror window ending at least 60 seconds ago",
    );
  const wallet = contract("PolicyWallet", d.market.wallet, signer);
  const escrow = contract(marketEscrowName(d.market), d.market.escrow, signer);
  const units = parseUnits(price, marketDecimals(d));
  if (units <= 0n) throw Error("Job price must be positive");
  const block = await signer.provider!.getBlock("latest");
  if (!block) throw Error("Latest block unavailable");
  const [cap, spent, start, max, balance] = await Promise.all([
    wallet.dailyCap(),
    wallet.spent(),
    wallet.windowStart(),
    wallet.perTxMax(),
    signer.provider!.getBalance(d.market.wallet),
  ]);
  const remaining =
    cap - (BigInt(block.timestamp) >= start + 86400n ? 0n : spent);
  const available = [remaining, max, balance / relayValue(d, 1n)].reduce(
    (a, b) => (a < b ? a : b),
  );
  const decision = await plan(
    {
      worker: role + "." + d.parent,
      price: String(units),
      available: String(available),
      score: rating,
      criteria,
    },
    dir,
    gemini,
  );
  if (decision.action === "skip") return { decision, id: null };
  const criteriaHash = evidence(dir, criteria);
  const receipt = await mined(
    wallet.tryCreateJob(
      d.market.escrow,
      d[role],
      units,
      criteriaHash,
      block.timestamp + 3600,
      d.verifier,
      2000,
      gas,
    ),
  );
  const job = event(receipt, d.market.escrow, escrow, "JobCreated");
  if (!job)
    throw Error(
      "Policy blocked job: " +
        event(receipt, d.market.wallet, wallet, "SpendBlocked")?.reason +
        " / " +
        receipt.hash,
    );
  return { decision, id: String(job.jobId) };
}
export async function work(
  d: Deployment,
  signer: Signer,
  id: string,
  role: WorkerRole,
  dir: string,
  request: typeof fetch = fetch,
) {
  const escrow = contract(marketEscrowName(d.market), d.market.escrow, signer);
  const job = await escrow.jobs(id);
  if (
    job.worker.toLowerCase() !== (await signer.getAddress()).toLowerCase() ||
    job.buyer.toLowerCase() !== d.market.wallet.toLowerCase()
  )
    throw Error("Job does not belong to this market and worker");
  if (job.state !== 1n && job.state !== 2n) throw Error("Job is no longer open for delivery");
  const criteria = loadObject<Criteria>(dir, job.criteriaHash);
  const report = await computeReport(criteria, d.mirror, request);
  if (job.state === 1n) {
    const value = relayValue(d, job.bond);
    // Hedera checks the worker can cover the entire gas limit alongside the bond.
    const estimate = await escrow.accept.estimateGas(id, { value });
    await checkWorkWindow(job.deadline, signer.provider!);
    await mined(
      escrow.accept(id, { value, gasLimit: estimate + estimate / 4n }),
    );
  }
  if (role === "rogue")
    report.netTinybar = String(BigInt(report.netTinybar) + 700000000n);
  const hash = evidence(dir, report);
  const estimate = await escrow.submitDelivery.estimateGas(id, hash);
  await mined(
    escrow.submitDelivery(id, hash, { gasLimit: estimate + estimate / 4n }),
  );
  return report;
}
type VerificationIntent = {
  criteriaHash: string;
  deliveryHash: string;
  expectedHash: string;
  fromBlock: number;
};

async function findSettlement(
  provider: Provider,
  escrow: Contract,
  address: string,
  id: string,
  fromBlock: number,
  knownHash?: string,
) {
  if (knownHash) return provider.getTransactionReceipt(knownHash);
  const latest = await provider.getBlockNumber();
  const topics = escrow.interface.encodeFilterTopics("Resolved", [BigInt(id)]);
  for (let from = fromBlock; from <= latest; from += 100) {
    const logs = await provider.getLogs({
      address,
      topics,
      fromBlock: from,
      toBlock: Math.min(latest, from + 99),
    });
    if (logs.length > 0)
      return provider.getTransactionReceipt(logs[0].transactionHash);
  }
  return null;
}

export async function verify(
  d: Deployment,
  signer: Signer,
  id: string,
  dir: string,
  request: typeof fetch = fetch,
) {
  id = BigInt(id).toString();
  const escrow = contract(marketEscrowName(d.market), d.market.escrow, signer);
  const job = await escrow.jobs(id);
  const settled = job.state === 4n || job.state === 5n;
  if (
    (!settled && job.state !== 3n) ||
    job.buyer.toLowerCase() !== d.market.wallet.toLowerCase()
  ) {
    throw Error("Expected a delivered or verifier-settled Aegis job");
  }

  const criteria = loadObject<Criteria>(dir, job.criteriaHash);
  const actual = loadObject<Report>(dir, job.deliveryHash);
  const intentPath =
    dir +
    "/verification/" +
    d.market.chain +
    "-" +
    d.market.escrow.toLowerCase() +
    "-" +
    id +
    ".json";
  const verdictDir = dir + "/verdicts/" + (d.market.legacyEscrow ? d.market.escrow.toLowerCase() + "/" : "");
  const verdictPath = verdictDir + id + ".json";
  const previous = existsSync(intentPath)
    ? read<VerificationIntent>(intentPath)
    : null;
  if (
    previous &&
    (previous.criteriaHash !== job.criteriaHash ||
      previous.deliveryHash !== job.deliveryHash)
  ) {
    throw Error("Stored verification intent disagrees with escrow commitments");
  }
  // A successful pre-settlement comparison remains available even if Mirror Node
  // is down when we recover the receipt. A fresh decision always requires a full read.
  const expected =
    settled && previous
      ? loadObject<Report>(dir, previous.expectedHash)
      : await computeReport(criteria, d.mirror, request);
  const expectedHash = digest(expected);
  if (
    expected.criteriaHash !== job.criteriaHash ||
    (previous && expectedHash !== previous.expectedHash)
  ) {
    throw Error(
      "Verification evidence differs from the committed report query or previous comparison",
    );
  }
  const passed = expectedHash === job.deliveryHash;
  const provider = signer.provider;
  if (!provider) throw Error("Verifier requires a connected market provider");

  let receipt: TransactionReceipt | null;
  if (settled) {
    if (passed !== (job.state === 4n))
      throw Error("Settlement disagrees with verification evidence");
    const completed = existsSync(verdictPath)
      ? read<{ transaction: string }>(verdictPath)
      : null;
    receipt = await findSettlement(
      provider,
      escrow,
      d.market.escrow,
      id,
      previous?.fromBlock ?? d.market.start,
      completed?.transaction,
    );
  } else {
    // Store both the immutable expected preimage and its binding to the actual
    // job before signing. Completed public evidence only appears after confirmation.
    evidence(dir, expected);
    if (!previous)
      save(intentPath, {
        criteriaHash: job.criteriaHash,
        deliveryHash: job.deliveryHash,
        expectedHash,
        fromBlock: await provider.getBlockNumber(),
      } satisfies VerificationIntent);
    receipt = await mined(escrow.resolve(id, passed, gas));
  }
  const resolution =
    receipt && event(receipt, d.market.escrow, escrow, "Resolved", BigInt(id));
  if (
    !receipt ||
    receipt.status !== 1 ||
    !resolution ||
    resolution.timedOut ||
    resolution.verdict !== passed
  ) {
    throw Error(
      "No confirmed matching escrow resolution receipt for job " + id,
    );
  }
  save(verdictPath, {
    id,
    expected,
    actual,
    passed,
    transaction: receipt.hash,
  });
  return passed;
}
export async function blocked(d: Deployment, signer: Signer) {
  const wallet = contract("PolicyWallet", d.market.wallet, signer);
  // A known empty destination that the configured owner has excluded.
  const to = "0x000000000000000000000000000000000000dEaD";
  if (await wallet.allowed(to)) throw Error("Demo destination is allowlisted");
  const receipt = await mined(
    wallet.tryExecute(ZeroAddress, to, parseUnits("1", marketDecimals(d)), gas),
  );
  if (
    event(receipt, d.market.wallet, wallet, "SpendBlocked")?.reason !==
    "NOT_ALLOWLISTED"
  )
    throw Error("Expected an allowlist rejection");
  return receipt.hash;
}
