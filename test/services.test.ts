import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Interface, ZeroAddress, id, type JsonRpcProvider, type Signer } from "ethers";
import { evidence, verify, work } from "../services/agents.ts";
import { indexChain } from "../services/indexer";
import { artifact, save } from "../services/chain.ts";
import { computeReport, readTopic } from "../services/mirror.ts";
import {
  digest,
  reputation,
  score,
  type Criteria,
  type Deployment,
  type Entry,
} from "../services/model.ts";
import { quote, SEPOLIA_ROUTER, swap } from "../services/swap.ts";

const addr = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const mirror = "https://mirror.example";
const criteria: Criteria = {
  schema: "hedera-net-hbar/v1",
  account: "0.0.42",
  start: "100.000000000",
  end: "101.000000000",
};
const deployment: Deployment = {
  version: 1,
  mode: "testnet",
  parent: "aegis.eth",
  topic: "0.0.123",
  mirror,
  owner: addr(1),
  buyer: addr(2),
  honest: addr(3),
  rogue: addr(4),
  verifier: addr(5),
  market: {
    chain: 296,
    rpc: "",
    start: 0,
    factory: addr(6),
    escrow: addr(7),
    wallet: addr(8),
  },
  swaps: {
    chain: 11155111,
    rpc: "",
    start: 0,
    factory: addr(9),
    wallet: addr(10),
    router: SEPOLIA_ROUTER,
    token: addr(11),
  },
  ens: { parent: "aegis.eth", resolver: addr(12), registry: addr(13) },
};
const agentName = "honest.aegis.eth";

function verdict(
  sequence: number,
  passed: boolean,
  accepted = true,
  timedOut = false,
): Entry {
  const payload = {
    escrow: deployment.market.escrow,
    passed,
    accepted,
    timedOut,
  };
  return {
    v: 1,
    index: 0,
    chain: 296,
    type: "VERDICT",
    jobId: String(sequence),
    txId: id("tx-" + sequence),
    agent: agentName,
    payload,
    payloadHash: digest(payload),
    sequence,
    timestamp: "100.000000000",
  };
}

test("reputation counts verified outcomes once and handles timeout before or after acceptance", () => {
  const clean = Array.from({ length: 5 }, (_, i) => verdict(i + 1, true));
  assert.equal(score(0, 0), 50);
  assert.equal(reputation(clean, agentName).score, 86);
  const timedOut = verdict(5, false, true, true);
  const unaccepted = verdict(6, false, false, true);
  const duplicate = { ...timedOut, sequence: 9 };
  const duplicateVerdict = {
    ...timedOut,
    sequence: 10,
    txId: id("another-tx"),
  };
  const rows = [
    duplicate,
    ...clean.slice(0, 4),
    timedOut,
    unaccepted,
    duplicateVerdict,
  ];
  assert.deepEqual(reputation(rows, agentName), {
    score: 56,
    jobs: 5,
    passed: 4,
    failed: 1,
  });
  assert.equal(reputation(rows, "other.aegis.eth").jobs, 0);
  assert.throws(
    () =>
      reputation(
        [{ ...timedOut, payload: { ...timedOut.payload, passed: true } }],
        agentName,
      ),
    /Invalid audit message/,
  );
});

test("Mirror report commits a half-open window, paginates, and sums integer tinybars losslessly", async () => {
  const calls: URL[] = [];
  const request: typeof fetch = async (input) => {
    calls.push(new URL(String(input)));
    // Bare JSON integers preserve the bytes supplied by Mirror Node before parsing.
    const tx =
      calls.length === 1
        ? '{"consensus_timestamp":"100.000000000","transfers":[{"account":"0.0.42","amount":90071992547409931},{"account":"0.0.9","amount":4}]}'
        : '{"consensus_timestamp":"100.999999999","transfers":[{"account":"0.0.42","amount":-90071992547409921}]}';
    const next = calls.length === 1 ? '"/api/v1/transactions?next=1"' : "null";
    return new Response(
      '{"transactions":[' + tx + '],"links":{"next":' + next + "}}",
    );
  };
  assert.deepEqual(await computeReport(criteria, mirror, request), {
    criteriaHash: digest(criteria),
    transactions: 2,
    netTinybar: "10",
  });
  assert.equal(calls[0].searchParams.get("account.id"), criteria.account);
  assert.deepEqual(calls[0].searchParams.getAll("timestamp"), [
    "gte:" + criteria.start,
    "lt:" + criteria.end,
  ]);
  assert.equal(calls.length, 2);
  await assert.rejects(
    computeReport(criteria, mirror, async () =>
      Response.json({
        transactions: [{ consensus_timestamp: criteria.end, transfers: [] }],
        links: { next: null },
      }),
    ),
    /out-of-window/,
  );
  await assert.rejects(
    computeReport(criteria, mirror, async () =>
      Response.json({
        transactions: [],
        links: { next: "https://different.example/api/v1/transactions" },
      }),
    ),
    /Invalid Mirror Node pagination/,
  );
});

test("HCS Mirror pagination decodes verdicts and ignores redelivery of the same receipt log", async () => {
  const entry = verdict(1, true);
  const { sequence, timestamp, ...message } = entry;
  const encoded = Buffer.from(JSON.stringify(message)).toString("base64");
  let calls = 0;
  const rows = await readTopic(mirror, deployment.topic, async () => {
    calls++;
    return Response.json({
      messages: [
        {
          message: encoded,
          consensus_timestamp: timestamp,
          sequence_number: sequence + calls - 1,
        },
      ],
      links: {
        next:
          calls === 1 ? "/api/v1/topics/0.0.123/messages?cursor=next" : null,
      },
    });
  });
  assert.equal(calls, 2);
  assert.deepEqual(rows, [entry]);
});

test("the legacy worker declines a short remaining window before signing the bond", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aegis-worker-window-"));
  try {
    const escrow = new Interface(artifact("JobEscrow").abi);
    const job = escrow.encodeFunctionResult("jobs", [
      deployment.market.wallet, deployment.honest, deployment.verifier, 50n, 10n,
      evidence(dir, criteria), id("empty"), 1000n, 1n,
    ]);
    let sends = 0;
    const signer = {
      getAddress: async () => deployment.honest,
      call: async () => job,
      estimateGas: async () => 50_000n,
      provider: { getBlock: async () => ({ timestamp: 701 }) },
      sendTransaction: async () => { sends++; throw Error("Unexpected bond"); },
    } as unknown as Signer;
    await assert.rejects(work(deployment, signer, "1", "honest", dir,
      async () => Response.json({ transactions: [], links: { next: null } })), /five minutes remaining/);
    assert.equal(sends, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("indexing an expired review records the returned funds and preserves worker reputation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aegis-review-expiry-"));
  try {
    const market = { ...deployment.market, escrowVersion: 2 as const };
    const escrow = new Interface(artifact("JobEscrowV2").abi);
    const events: [string, unknown[]][] = [
      ["JobCreated", [2, market.wallet, deployment.honest, 50, 10, id("criteria"), 1000, deployment.verifier]],
      ["JobAccepted", [2]],
      ["Delivered", [2, id("report")]],
      ["ReviewExpired", [2]],
    ];
    const logs = events.map(([name, args], index) => ({
      ...escrow.encodeEventLog(escrow.getEvent(name)!, args),
      blockNumber: 1, index, transactionHash: id(name), address: market.escrow,
    }));
    const provider = {
      getBlock: async () => ({ number: 1, timestamp: 2000 }),
      getLogs: async ({ address }: { address: string }) => address === market.escrow ? logs : [],
    } as unknown as JsonRpcProvider;
    const entries: Entry[] = [];
    await indexChain({ ...deployment, market }, "market", provider, dir, async (message) => {
      entries.push({ ...message, sequence: entries.length + 1, timestamp: "2000.000000000" });
    });
    const expiry = entries.at(-1)!;
    assert.equal(expiry.type, "REVIEW_EXPIRED");
    assert.deepEqual(expiry.payload, { escrow: market.escrow, refunded: "50", bondReturned: "10" });
    assert.deepEqual(reputation(entries, agentName), { score: 50, jobs: 0, passed: 0, failed: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a migrated market indexes reused job IDs without overwriting legacy cursor history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aegis-escrow-cutover-"));
  try {
    const market = { ...deployment.market, escrow: addr(98), legacyEscrow: deployment.market.escrow, escrowVersion: 2 as const };
    const oldJob = { agent: "rogue." + deployment.parent, accepted: true, price: "70", bond: "14" };
    const cursor = join(dir, "cursor-" + market.chain + "-" + market.wallet + ".json");
    save(cursor, { next: 2, jobs: { "1": oldJob } });
    const abi = new Interface(artifact("JobEscrowV2").abi);
    const log = (address: string, name: string, args: unknown[], index: number) => ({
      ...abi.encodeEventLog(abi.getEvent(name)!, args),
      address, blockNumber: 2, index, transactionHash: id(name),
    });
    const logs = [
      log(market.escrow, "JobCreated", [1, market.wallet, deployment.honest, 50, 10, id("criteria"), 1000, deployment.verifier], 0),
      log(market.legacyEscrow, "Resolved", [1, false, false], 1),
      log(market.escrow, "JobAccepted", [1], 2),
    ];
    const provider = {
      getBlock: async () => ({ number: 2, timestamp: 2000 }),
      getLogs: async ({ address }: { address: string }) => logs.filter((entry) => entry.address === address),
    } as unknown as JsonRpcProvider;
    const entries: Entry[] = [];
    await indexChain({ ...deployment, market }, "market", provider, dir, async (message) => {
      entries.push({ ...message, sequence: entries.length + 1, timestamp: "2000.000000000" });
    });
    assert.deepEqual(entries.map(e => [e.type, e.payload.escrow, e.agent, e.payload.bond]), [
      ["JOB_CREATED", market.escrow, agentName, "10"],
      ["VERDICT", market.legacyEscrow, oldJob.agent, "14"],
      ["JOB_ACCEPTED", market.escrow, agentName, "10"],
    ]);
    const saved = JSON.parse(await readFile(cursor, "utf8"));
    assert.deepEqual(saved.jobs["1"], oldJob);
    assert.equal(saved.jobs[market.escrow.toLowerCase() + "/1"].accepted, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("temporary Mirror failure leaves a delivered job pending for a verifier retry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aegis-report-test-"));
  try {
    const criteriaHash = evidence(dir, criteria);
    const reportHash = evidence(dir, {
      criteriaHash,
      transactions: 1,
      netTinybar: "4",
    });
    const escrow = new Interface(artifact("JobEscrow").abi);
    const job = escrow.encodeFunctionResult("jobs", [
      deployment.market.wallet,
      deployment.honest,
      deployment.verifier,
      50n,
      10n,
      criteriaHash,
      reportHash,
      200n,
      3n,
    ]);
    let settlements = 0;
    const signer = {
      call: async () => job,
      sendTransaction: async () => {
        settlements++;
        throw Error("Unexpected settlement");
      },
    } as unknown as Signer;
    await assert.rejects(
      verify(
        deployment,
        signer,
        "1",
        dir,
        async () => new Response("busy", { status: 503 }),
      ),
      /HTTP 503/,
    );
    assert.equal(settlements, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("verifier recovers the exact settlement receipt after a crash without a second Mirror read or payout", async (t) => {
  for (const passed of [true, false])
    await t.test(passed ? "paid worker" : "slashed bond", async () => {
      const dir = await mkdtemp(join(tmpdir(), "aegis-verifier-retry-"));
      try {
        const criteriaHash = evidence(dir, criteria);
        const actual = {
          criteriaHash,
          transactions: 0,
          netTinybar: passed ? "0" : "91",
        };
        const deliveryHash = evidence(dir, actual);
        const escrow = new Interface(artifact("JobEscrow").abi);
        const txHash = id("verifier-settlement");
        let state = 3n;
        let sends = 0;
        let logs = escrow.encodeEventLog(escrow.getEvent("Resolved")!, [
          1n,
          passed,
          false,
        ]);
        const provider = {
          getBlockNumber: async () => 800,
          getLogs: async (filter: {
            address: string;
            fromBlock: number;
            topics: string[];
          }) => {
            assert.equal(filter.fromBlock, 800);
            assert.equal(filter.address, deployment.market.escrow);
            assert.deepEqual(
              filter.topics,
              escrow.encodeFilterTopics("Resolved", [1n]),
            );
            return [{ transactionHash: txHash }];
          },
          getTransactionReceipt: async (hash: string) => {
            assert.equal(hash, txHash);
            return {
              status: 1,
              hash,
              logs: [{ address: deployment.market.escrow, ...logs }],
            };
          },
        };
        const signer = {
          provider,
          call: async () =>
            escrow.encodeFunctionResult("jobs", [
              deployment.market.wallet,
              deployment.honest,
              deployment.verifier,
              50n,
              10n,
              criteriaHash,
              deliveryHash,
              200n,
              state,
            ]),
          sendTransaction: async () => {
            sends++;
            state = passed ? 4n : 5n;
            throw Error("process lost after mining");
          },
        } as unknown as Signer;
        await assert.rejects(
          verify(deployment, signer, "1", dir, async () =>
            Response.json({ transactions: [], links: { next: null } }),
          ),
          /process lost after mining/,
        );
        await assert.rejects(readFile(join(dir, "verdicts", "1.json")), {
          code: "ENOENT",
        });
        const unavailable = async () => {
          throw Error("Unexpected second Mirror read");
        };
        assert.equal(
          await verify(deployment, signer, "1", dir, unavailable),
          passed,
        );
        assert.equal(
          await verify(deployment, signer, "1", dir, unavailable),
          passed,
        );
        const saved = JSON.parse(
          await readFile(join(dir, "verdicts", "1.json"), "utf8"),
        );
        assert.equal(saved.transaction, txHash);
        assert.deepEqual(saved.actual, actual);
        assert.equal(saved.expected.netTinybar, "0");
        assert.equal(saved.passed, passed);
        logs = escrow.encodeEventLog(escrow.getEvent("Resolved")!, [
          2n,
          passed,
          false,
        ]);
        await assert.rejects(
          verify(deployment, signer, "1", dir, unavailable),
          /matching escrow resolution/,
        );
        logs = escrow.encodeEventLog(escrow.getEvent("Resolved")!, [
          1n,
          passed,
          true,
        ]);
        await assert.rejects(
          verify(deployment, signer, "1", dir, unavailable),
          /matching escrow resolution/,
        );
        assert.equal(sends, 1);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
});

const amount = 100000000000000n;
const { wallet, router, token } = deployment.swaps;
function responses() {
  const classic = {
    swapper: wallet,
    chainId: 11155111,
    tradeType: "EXACT_INPUT",
    slippage: 0.5,
    route: [],
    input: { amount: String(amount), token: ZeroAddress },
    output: { amount: "10000000", token, recipient: wallet },
    aggregatedOutputs: [
      {
        amount: "9900000",
        minAmount: "9850500",
        recipient: wallet,
        token,
        bps: 9900,
      },
    ],
  };
  const data = new Interface([
    "function execute(bytes,bytes[],uint256)",
  ]).encodeFunctionData("execute", ["0x10", ["0x"], 2_000_000_000]);
  return {
    quote: {
      requestId: "fixture",
      routing: "CLASSIC",
      permitData: null,
      quote: classic,
    },
    swap: {
      requestId: "fixture",
      swap: {
        to: router,
        from: wallet,
        value: String(amount),
        chainId: 11155111,
        data,
      },
    },
  };
}

test("Uniswap API receives a wallet-funded Sepolia v4 request and the same classic quote for calldata", async () => {
  const replies = responses();
  const calls: string[] = [];
  const result = await quote(
    deployment,
    amount,
    "test-key",
    async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://trade-api.gateway.uniswap.org");
      assert.equal(init?.method, "POST");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-universal-router-version"), "2.1.2");
      assert.equal(headers.get("x-api-key"), "test-key");
      const body = JSON.parse(String(init?.body));
      calls.push(url.pathname);
      if (url.pathname === "/v1/quote") {
        assert.deepEqual(body, {
          type: "EXACT_INPUT",
          amount: String(amount),
          tokenInChainId: 11155111,
          tokenOutChainId: 11155111,
          tokenIn: ZeroAddress,
          tokenOut: token,
          swapper: wallet,
          recipient: wallet,
          protocols: ["V4"],
          routingPreference: "BEST_PRICE",
          slippageTolerance: 0.5,
        });
        return Response.json(replies.quote);
      }
      assert.deepEqual(body.quote, replies.quote.quote);
      assert.ok(body.deadline > Date.now() / 1000);
      return Response.json(replies.swap);
    },
  );
  assert.deepEqual(calls, ["/v1/quote", "/v1/swap"]);
  assert.equal(result.minOut, "9850500");
  assert.equal(result.data, replies.swap.swap.data);
  const otherChain = {
    provider: { getNetwork: async () => ({ chainId: 1n }) },
  } as unknown as Signer;
  await assert.rejects(
    swap(deployment, result, otherChain, "approve"),
    /wrong chain/,
  );
  await assert.rejects(
    swap(deployment, { ...result, validUntil: 1 }, {} as Signer, "execute"),
    /Expired quote/,
  );
});

test("inconsistent Uniswap quote or transaction terms prevent building a wallet order", async (t) => {
  type Reply = ReturnType<typeof responses>;
  const cases: [string, (r: Reply) => void][] = [
    [
      "quote trade type",
      (r) => {
        r.quote.quote.tradeType = "EXACT_OUTPUT";
      },
    ],
    [
      "failed quote simulation",
      (r) => {
        Object.assign(r.quote.quote, {
          txFailureReasons: ["SIMULATION_ERROR"],
        });
      },
    ],
    [
      "unexpected permit",
      (r) => {
        Object.assign(r.quote, {
          permitData: { domain: {}, types: {}, values: {} },
        });
      },
    ],
    [
      "quote input",
      (r) => {
        r.quote.quote.input.amount = "1";
      },
    ],
    [
      "quote chain",
      (r) => {
        r.quote.quote.chainId = 1;
      },
    ],
    [
      "quote recipient",
      (r) => {
        r.quote.quote.output.recipient = addr(42);
      },
    ],
    [
      "quote router mode",
      (r) => {
        r.quote.routing = "DUTCH_V2";
      },
    ],
    [
      "post-fee recipient",
      (r) => {
        r.quote.quote.aggregatedOutputs[0].recipient = addr(42);
      },
    ],
    [
      "minimum below slippage budget",
      (r) => {
        r.quote.quote.aggregatedOutputs[0].minAmount = "1";
      },
    ],
    [
      "transaction router",
      (r) => {
        r.swap.swap.to = addr(42);
      },
    ],
    [
      "transaction chain",
      (r) => {
        r.swap.swap.chainId = 1;
      },
    ],
    [
      "transaction sender",
      (r) => {
        r.swap.swap.from = addr(42);
      },
    ],
    [
      "transaction value",
      (r) => {
        r.swap.swap.value = "0";
      },
    ],
    [
      "transaction calldata",
      (r) => {
        r.swap.swap.data = "0x";
      },
    ],
  ];
  for (const [name, change] of cases)
    await t.test(name, async () => {
      const replies = responses();
      change(replies);
      await assert.rejects(
        quote(deployment, amount, "test-key", async (input) =>
          Response.json(
            String(input).endsWith("/quote") ? replies.quote : replies.swap,
          ),
        ),
      );
    });
  await assert.rejects(
    quote(
      deployment,
      amount,
      "test-key",
      async () => new Response("", { status: 429 }),
    ),
    /quote HTTP 429/,
  );
  await assert.rejects(
    quote(deployment, amount, "test-key", async (input) =>
      String(input).endsWith("/quote")
        ? Response.json(responses().quote)
        : new Response("", { status: 503 }),
    ),
    /swap HTTP 503/,
  );
});
