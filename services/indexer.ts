import { marketEscrowName, marketEscrows } from "./escrow";
import { existsSync } from "node:fs";
import { Interface, type JsonRpcProvider } from "ethers";
import { artifact, read, save } from "./chain";
import { digest, type Message, type Deployment } from "./model";

type JobRef = { agent: string; accepted: boolean; price: string; bond: string };
type Checkpoint = { next: number; jobs: Record<string, JobRef> };
export type Publish = (message: Message, blockTime: number) => Promise<void>;

// Each cursor advances only after every log in its block range has an acknowledged publication.
export async function indexChain(
  d: Deployment,
  zone: "market" | "swaps",
  provider: JsonRpcProvider,
  dir: string,
  publish: Publish,
) {
  const config = d[zone];
  const key = dir + "/cursor-" + config.chain + "-" + config.wallet + ".json";
  const state: Checkpoint = existsSync(key)
    ? read(key)
    : { next: config.start, jobs: {} };
  const tip = await provider.getBlock(
    d.mode === "testnet" && zone === "swaps" ? "finalized" : "latest",
  );
  if (!tip) throw Error("Confirmed chain head unavailable");
  const wallet = new Interface(artifact("PolicyWallet").abi);
  const escrow = new Interface(artifact(marketEscrowName(d.market)).abi);
  const escrows = marketEscrows(d.market);
  const addresses = zone === "market" ? [config.wallet, ...escrows] : [config.wallet];
  const names = new Map(
    [d.honest, d.rogue].map((a, i) => [
      a.toLowerCase(),
      ["honest", "rogue"][i] + "." + d.parent,
    ]),
  );
  const times = new Map<number, number>();
  for (let from = state.next; from <= tip.number; ) {
    const to = Math.min(tip.number, from + 99);
    const logs = (
      await Promise.all(
        addresses.map((address) =>
          provider.getLogs({ address, fromBlock: from, toBlock: to }),
        ),
      )
    )
      .flat()
      .sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
    const createdByTx = new Map<string, string>();
    for (const log of logs) {
      const isWallet =
        log.address.toLowerCase() === config.wallet.toLowerCase();
      const e = (isWallet ? wallet : escrow).parseLog(log);
      if (!e) continue;
      const a = e.args;
      let jobId = String(
        a.jobId ?? createdByTx.get(log.transactionHash) ?? "0",
      );
      let agent = "buyer." + d.parent;
      let type: Message["type"];
      let payload: Message["payload"];
      if (isWallet) {
        if (e.name !== "SpendExecuted" && e.name !== "SpendBlocked") continue;
        type = e.name === "SpendExecuted" ? "SPEND_EXECUTED" : "SPEND_BLOCKED";
        payload = {
          wallet: config.wallet,
          to: a.to,
          amount: String(a.amount),
          symbol: zone === "market" ? "HBAR" : "ETH",
        };
        if (type === "SPEND_BLOCKED") payload.reason = a.reason;
      } else {
        const source = escrows.find((address) => address.toLowerCase() === log.address.toLowerCase());
        if (!source) continue;
        // The original contract keeps its numeric cursor keys, including those written before migration.
        const key = d.market.legacyEscrow && source === d.market.escrow ? source.toLowerCase() + "/" + jobId : jobId;
        if (e.name === "JobCreated") {
          if (a.buyer.toLowerCase() !== d.market.wallet.toLowerCase()) continue;
          // An owner may later allowlist another worker. Preserve its address as its
          // audit identity until an authenticated ENS mapping is configured.
          const worker = names.get(a.worker.toLowerCase()) ?? a.worker;
          state.jobs[key] = {
            agent: worker,
            accepted: false,
            price: String(a.amount),
            bond: String(a.bond),
          };
          createdByTx.set(log.transactionHash, jobId);
        }
        const job = state.jobs[key];
        if (!job) continue;
        agent = job.agent;
        payload = { escrow: source };
        switch (e.name) {
          case "JobCreated":
            type = "JOB_CREATED";
            Object.assign(payload, {
              criteriaHash: a.criteriaHash,
              amount: job.price,
              bond: job.bond,
              worker: a.worker,
              deadline: String(a.deadline),
            });
            break;
          case "JobAccepted":
            type = "JOB_ACCEPTED";
            job.accepted = true;
            payload.bond = job.bond;
            break;
          case "Delivered":
            type = "DELIVERED";
            payload.deliveryHash = a.deliveryHash;
            break;
          case "ReviewExpired":
            type = "REVIEW_EXPIRED";
            payload.refunded = job.price;
            payload.bondReturned = job.bond;
            break;
          case "Resolved":
            type = "VERDICT";
            Object.assign(payload, {
              passed: a.verdict,
              timedOut: a.timedOut,
              accepted: job.accepted,
              amount: job.price,
              bond: job.accepted ? job.bond : "0",
            });
            break;
          default:
            continue;
        }
      }
      if (!times.has(log.blockNumber)) {
        const block = await provider.getBlock(log.blockNumber);
        if (!block) throw Error("Missing event block");
        times.set(log.blockNumber, block.timestamp);
      }
      await publish(
        {
          v: 1,
          type,
          chain: config.chain,
          jobId,
          agent,
          txId: log.transactionHash,
          index: log.index,
          payload,
          payloadHash: digest(payload),
        },
        times.get(log.blockNumber)!,
      );
    }
    from = to + 1;
    state.next = from;
    save(key, state);
  }
}
