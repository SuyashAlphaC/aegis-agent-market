import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { readFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { JsonRpcProvider } from "ethers";
import { eventKey, type Entry, type Message } from "../services/model";
import { sample } from "../services/mirror";
export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function localChain(
  chain: number,
  mnemonic: string | undefined,
  stop: (fn: () => void) => void,
  port?: number,
) {
  if (!port) {
    const probe = createNetServer();
    await new Promise<void>((r, j) =>
      probe.once("error", j).listen(0, "127.0.0.1", r),
    );
    port = (probe.address() as { port: number }).port;
    await new Promise<void>((r) => probe.close(() => r()));
  }
  const rpc = "http://127.0.0.1:" + port;
  const proc = spawn(
    "anvil",
    [
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--chain-id",
      String(chain),
      ...(mnemonic ? ["--mnemonic", mnemonic] : ["--mnemonic-random", "12"]),
      "--silent",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  stop(() => proc.kill());
  let failed = "";
  proc.on("error", (e) => {
    failed = e.message;
  });
  proc.stderr.on("data", (data) => {
    failed += String(data).slice(0, 300);
  });
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null || failed)
      throw Error("Anvil failed to start: " + failed);
    const head = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_chainId",
        params: [],
      }),
    })
      .then((r) => r.json())
      .catch(() => null);
    if (head && Number(head.result) === chain) {
      const p = new JsonRpcProvider(rpc, undefined, {
        cacheTimeout: -1,
        batchMaxCount: 1,
      });
      p.pollingInterval = 100;
      stop(() => p.destroy());
      return p;
    }
    await sleep(60);
  }
  throw Error("Local RPC did not start");
}
export async function mirrorFixture(
  stop: (fn: () => void) => void,
  dir: string,
) {
  const rows: Entry[] = [];
  const seen = new Set<string>();
  const capture = readFileSync("fixtures/transfers.json", "utf8");
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("content-type", "application/json");
    res.setHeader("access-control-allow-origin", "*");
    if (
      url.pathname === "/api/v1/transactions" &&
      url.searchParams.get("account.id") === sample.account &&
      url.searchParams.getAll("timestamp").join(",") ===
        ["gte:" + sample.start, "lt:" + sample.end].join(",")
    )
      res.end(capture);
    else if (url.pathname === "/api/v1/topics/0.0.1/messages") {
      const messages = rows.map(({ sequence, timestamp, ...m }) => ({
        message: Buffer.from(JSON.stringify(m)).toString("base64"),
        sequence_number: sequence,
        consensus_timestamp: timestamp,
      }));
      res.end(JSON.stringify({ messages, links: { next: null } }));
    } else if (
      /^\/agents\/(buyer|honest|rogue)\.json$/.test(url.pathname) &&
      existsSync(dir + url.pathname)
    ) {
      res.end(readFileSync(dir + url.pathname));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "No recorded response for this query" }));
    }
  });
  await new Promise<void>((r, j) =>
    server.once("error", j).listen(0, "127.0.0.1", r),
  );
  stop(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    url: "http://127.0.0.1:" + (server.address() as { port: number }).port,
    rows,
    publish: async (m: Message, time: number) => {
      const key = eventKey(m);
      if (!seen.has(key)) {
        rows.push({
          ...m,
          timestamp: time + "." + String(rows.length).padStart(9, "0"),
          sequence: rows.length + 1,
        });
        seen.add(key);
      }
    },
  };
}
