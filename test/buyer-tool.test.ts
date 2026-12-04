import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HederaAgentAPI, ToolDiscovery } from "@hashgraph/hedera-agent-kit";
import { Client } from "@hiero-ledger/sdk";
import { Interface, type Signer, type TransactionRequest } from "ethers";
import {
  buyerPlugin,
  PURCHASE_REPORT,
  runBuyerTool,
} from "../services/buyer-tool.ts";
import { artifact } from "../services/chain.ts";
import type { Criteria, Deployment } from "../services/model.ts";

const addr = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const deployment: Deployment = {
  version: 1,
  mode: "local",
  parent: "test.eth",
  topic: "0.0.1",
  mirror: "http://localhost",
  owner: addr(1),
  buyer: addr(2),
  honest: addr(3),
  rogue: addr(4),
  verifier: addr(5),
  market: {
    chain: 31337,
    wallet: addr(6),
    rpc: "",
    start: 0,
    factory: addr(7),
    escrow: addr(8),
  },
  swaps: {
    chain: 31338,
    wallet: addr(9),
    rpc: "",
    start: 0,
    factory: addr(10),
    router: addr(11),
    token: addr(12),
  },
  ens: { parent: "test.eth", registry: addr(13), resolver: addr(14) },
};
const criteria: Criteria = {
  schema: "hedera-net-hbar/v1",
  account: "0.0.42",
  start: "100.000000000",
  end: "101.000000000",
};

test("Agent Kit discovers only the report purchase tool and rejects outside fields before chain access", async () => {
  const plugin = buyerPlugin({
    deployment,
    signer: {} as Signer,
    dir: ".",
    ratedWorker: "honest",
    rating: 50,
  });
  const tools = new ToolDiscovery([plugin]).getAllTools({});
  assert.deepEqual(
    tools.map((t) => t.method),
    [PURCHASE_REPORT],
  );
  const client = Client.forLocalNode({ scheduleNetworkUpdate: false });
  try {
    const api = new HederaAgentAPI(client, {}, tools);
    await assert.rejects(
      api.run(PURCHASE_REPORT, {
        role: "honest",
        criteria,
        price: "1",
        rating: 100,
      }),
      /Unrecognized key/,
    );
    await assert.rejects(
      api.run(PURCHASE_REPORT, {
        role: "honest",
        criteria: { ...criteria, end: criteria.start },
        price: "1",
      }),
      /Report window/,
    );
    await assert.rejects(
      api.run(PURCHASE_REPORT, { role: "stranger", criteria, price: "1" }),
      /enum value/i,
    );
    await assert.rejects(
      api.run(PURCHASE_REPORT, { role: "rogue", criteria, price: "1" }),
      /observed ENS profile/,
    );
    await assert.rejects(api.run("transfer", {}), /Invalid method/);
  } finally {
    client.close();
  }
});

test("buyer dispatch reaches the existing planner and preserves a skipped purchase result", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aegis-buyer-tool-"));
  const abi = new Interface(artifact("PolicyWallet").abi);
  const calls: string[] = [];
  const signer = {
    getAddress: async () => deployment.buyer,
    provider: {
      getNetwork: async () => ({ chainId: 31337n }),
      getBlock: async () => ({ timestamp: 200 }),
      getBalance: async () => 0n,
    },
    call: async (tx: TransactionRequest) => {
      const method = abi.getFunction(String(tx.data).slice(0, 10))!;
      calls.push(method.name);
      return abi.encodeFunctionResult(method, [0n]);
    },
  } as unknown as Signer;
  try {
    const purchase = await runBuyerTool(
      deployment,
      signer,
      "honest",
      criteria,
      "1",
      dir,
      50,
    );
    assert.equal(purchase.id, null);
    assert.equal(purchase.decision.action, "skip");
    assert.match(purchase.decision.reason, /budget/i);
    assert.deepEqual(calls.sort(), [
      "dailyCap",
      "perTxMax",
      "spent",
      "windowStart",
    ]);
    await assert.rejects(
      runBuyerTool(
        { ...deployment, buyer: deployment.owner },
        signer,
        "honest",
        criteria,
        "1",
        dir,
        50,
      ),
      /agent signer/,
    );
    await assert.rejects(
      runBuyerTool(
        { ...deployment, mode: "testnet" },
        signer,
        "honest",
        criteria,
        "1",
        dir,
        50,
      ),
      /market chain/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
