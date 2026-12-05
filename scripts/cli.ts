import { marketEscrowName } from "../services/escrow";
import { Wallet, parseEther } from "ethers";
import { existsSync, mkdirSync, cpSync } from "node:fs";
import { createTopic, hcsPublisher } from "../services/hcs";
import {
  provider,
  read,
  save,
  required,
  contract,
  gas,
  mined,
} from "../services/chain";
import { ensureEnsNamespace, readAgentProfile } from "../services/ens";
import { runBuyerTool as buy } from "../services/buyer-tool";
import { blocked, verify, work, type WorkerRole } from "../services/agents";
import { quote, swap, SEPOLIA_ROUTER, type Quote } from "../services/swap";
import {
  publicMirror,
  topicSnapshot,
  sample,
  computeReport,
} from "../services/mirror";
import { indexChain } from "../services/indexer";
import { refreshProfiles } from "../services/writer";
import { deployMarkets } from "./deploy";
import { registerFleet } from "./identities";
import type { Criteria, Deployment } from "../services/model";
const dir = ".aegis/testnet";
const file = dir + "/deployment.json";
const [action, arg, extra] = process.argv.slice(2);
const worker = (name?: string): WorkerRole => {
  if (name !== "honest" && name !== "rogue")
    throw Error("Choose honest or rogue");
  return name;
};
function criteria(): Criteria {
  if (
    !process.env.REPORT_ACCOUNT &&
    !process.env.REPORT_START &&
    !process.env.REPORT_END
  )
    return sample;
  return {
    schema: "hedera-net-hbar/v1",
    account: required("REPORT_ACCOUNT"),
    start: required("REPORT_START"),
    end: required("REPORT_END"),
  };
}
async function main() {
  if (action === "mirror") {
    console.log(await computeReport(criteria(), publicMirror));
    return;
  }
  const actions = [
    "init",
    "register",
    "buyer",
    "worker",
    "verify",
    "blocked",
    "timeout",
    "audit",
    "reputation",
    "quote",
    "approve",
    "swap",
    "export",
    "watch",
  ];
  if (!actions.includes(action)) {
    console.log("aegis " + actions.join(" | ") + " | mirror");
    return;
  }
  if (action !== "init" && !existsSync(file))
    throw Error("Run npm run aegis -- init first");
  const market = await provider(
    process.env.HEDERA_RPC_URL ?? "https://testnet.hashio.io/api",
    296,
  );
  const swaps = await provider(required("SEPOLIA_RPC_URL"), 11155111).catch(
    (error) => {
      market.destroy();
      throw error;
    },
  );
  const marketKey = (name: string) =>
    new Wallet(required(name + "_KEY"), market);
  const swapKey = (name: string) => new Wallet(required(name + "_KEY"), swaps);
  const writer = () =>
    new Wallet(process.env.ENS_WRITER_KEY || required("OWNER_KEY"), swaps);
  const quoteFile = dir + "/quote.json";
  mkdirSync(dir, { recursive: true });
  try {
    if (action === "init") {
      if (existsSync(file)) {
        console.log("Existing testnet deployment", file);
        return;
      }
      const parent = required("ENS_PARENT");
      const ens = await ensureEnsNamespace(swapKey("OWNER"), parent);
      const personal = {
        owner: marketKey("OWNER").address,
        buyer: marketKey("BUYER").address,
        honest: marketKey("HONEST").address,
        rogue: marketKey("ROGUE").address,
        verifier: marketKey("VERIFIER").address,
      };
      if (new Set(Object.values(personal)).size !== 5)
        throw Error("Use distinct owner, buyer, worker and verifier keys");
      const markets = await deployMarkets({
        ...personal,
        market,
        swaps,
        ownerMarket: marketKey("OWNER"),
        ownerSwaps: swapKey("OWNER"),
        dir,
        mode: "testnet",
        router: SEPOLIA_ROUTER,
        token: required("SEPOLIA_TOKEN_OUT"),
      });
      const topic = await createTopic(dir, publicMirror);
      const d: Deployment = {
        version: 1,
        mode: "testnet",
        parent: ens.parent,
        topic,
        mirror: publicMirror,
        ens,
        ...personal,
        ...markets,
      };
      save(file, d);
      console.log("Deployment saved", file);
      return;
    }
    const d = read<Deployment>(file);
    const audit = async () => {
      const publisher = await hcsPublisher(dir, d.topic, d.mirror);
      try {
        await indexChain(d, "market", market, dir, publisher.publish);
        await indexChain(d, "swaps", swaps, dir, publisher.publish);
      } finally {
        publisher.close();
      }
    };
    const project = async () => {
      const { entries, sequence } = await topicSnapshot(d.mirror, d.topic);
      return refreshProfiles(d, writer(), entries, sequence);
    };
    switch (action) {
      case "register":
        await registerFleet(
          d,
          swapKey("OWNER"),
          writer().address,
          required("SITE_URL"),
          dir,
        );
        break;
      case "buyer": {
        const role = worker(arg);
        const p = await readAgentProfile(
          swaps,
          role + "." + d.parent,
          d.ens.universalResolver,
        );
        if (
          p.address.toLowerCase() !== d[role].toLowerCase() ||
          !/^\d+(\.\d+)? HBAR$/.test(p.records["aegis.price"])
        )
          throw Error("Unexpected agent identity or price");
        const rating = Number(p.records["aegis.score"]);
        if (!Number.isInteger(rating) || rating < 0 || rating > 100)
          throw Error("Invalid ENS reputation");
        const gemini = process.env.GEMINI_API_KEY
          ? { key: process.env.GEMINI_API_KEY, model: required("GEMINI_MODEL") }
          : undefined;
        console.log(
          await buy(
            d,
            marketKey("BUYER"),
            role,
            criteria(),
            p.records["aegis.price"].split(" ")[0],
            dir,
            rating,
            gemini,
          ),
        );
        break;
      }
      case "worker":
        console.log(
          await work(
            d,
            marketKey(worker(arg).toUpperCase()),
            extra,
            worker(arg),
            dir,
          ),
        );
        break;
      case "verify":
        console.log({
          passed: await verify(d, marketKey("VERIFIER"), arg, dir),
        });
        break;
      case "blocked":
        console.log(await blocked(d, marketKey("BUYER")));
        break;
      case "timeout":
        console.log(
          (
            await mined(
              contract(
                marketEscrowName(d.market),
                d.market.escrow,
                marketKey("BUYER"),
              ).claimTimeout(arg, gas),
            )
          ).hash,
        );
        break;
      case "audit":
        await audit();
        break;
      case "reputation":
        console.log(await project());
        break;
      case "watch":
        await audit();
        await project();
        break;
      case "quote": {
        const q = await quote(
          d,
          parseEther(arg ?? "0.001"),
          required("UNISWAP_API_KEY"),
        );
        save(quoteFile, q);
        console.log(q);
        break;
      }
      case "approve":
        console.log(
          await swap(d, read<Quote>(quoteFile), swapKey("OWNER"), "approve"),
        );
        break;
      case "swap":
        console.log(
          await swap(d, read<Quote>(quoteFile), swapKey("BUYER"), "execute"),
        );
        break;
      case "export": {
        const pub = structuredClone(d);
        pub.market.rpc =
          process.env.PUBLIC_HEDERA_RPC_URL ?? "https://testnet.hashio.io/api";
        pub.swaps.rpc = required("PUBLIC_SEPOLIA_RPC_URL");
        for (const url of [pub.market.rpc, pub.swaps.rpc]) {
          const u = new URL(url);
          if (u.protocol !== "https:" || u.username || u.password || u.search)
            throw Error(
              "Use public HTTPS read endpoints without credentials or query keys",
            );
        }
        save("web/public/live.json", pub);
        for (const folder of ["agents", "objects", "verdicts"])
          if (existsSync(dir + "/" + folder))
            cpSync(dir + "/" + folder, "web/public/" + folder, {
              recursive: true,
            });
        console.log("Exported public deployment and evidence to web/public");
        break;
      }
    }
  } finally {
    market.destroy();
    swaps.destroy();
  }
}
function transient(error: unknown) {
  if (!(error instanceof Error)) return false;
  const e = error as Error & {
    code?: string;
    shortMessage?: string;
    cause?: Error & { code?: string };
    status?: { toString(): string };
  };
  const diagnostic = [
    e.name,
    e.message,
    e.shortMessage,
    e.code,
    e.status?.toString(),
    e.cause?.message,
    e.cause?.code,
  ].join(" ");
  return /TIMEOUT|TIMED.OUT|FETCH FAILED|NETWORK_ERROR|NETWORK (ERROR|REQUEST)|SERVER_ERROR|ECONN(REFUSED|RESET|ABORTED)|EAI_AGAIN|ENETUNREACH|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|RATE LIMIT|TOO MANY REQUESTS|\b(BUSY|PLATFORM_NOT_ACTIVE|DUPLICATE_TRANSACTION|RECEIPT_NOT_FOUND|TRANSACTION_EXPIRED)\b|\b(408|425|429|500|502|503|504)\b|Waiting for Mirror Node finality|Mirror Node HTTP 404/i.test(
    diagnostic,
  );
}
async function watch() {
  let backoff = 1000;
  for (;;) {
    let delay = 12_000;
    try {
      await main();
      if (backoff > 1000)
        console.log(
          "Watch recovered and refreshed the audit and reputation records.",
        );
      backoff = 1000;
    } catch (error) {
      if (!transient(error)) throw error;
      delay = backoff;
      backoff = Math.min(60_000, backoff * 2);
      const message =
        (error as { shortMessage?: string; message: string }).shortMessage ??
        (error as Error).message;
      console.error(
        "Watch will retry in " +
          delay / 1000 +
          "s from its saved cursor. " +
          message.replace(/https?:\/\/[^\s"]+/g, "[endpoint]").slice(0, 220),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
(action === "watch" ? watch() : main()).catch((e) => {
  console.error(e.shortMessage ?? e.message);
  process.exitCode = 1;
});
