import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AccountId } from "@hiero-ledger/sdk";
import { ledgerIntent } from "../services/ledger-intent";

test("concurrent or restarted ledger publishers retain the original transaction ID", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ledger-intent-"));
  try {
    const path = join(dir, "create.0");
    const account = AccountId.fromString("0.0.1000");
    const claims = await Promise.all(Array.from({ length: 8 }, () => ledgerIntent(path, account)));
    assert.equal(claims.filter(claim => claim.fresh).length, 1);
    const restarted = await ledgerIntent(path, account);
    assert.ok(claims.every(claim => claim.pending.id === restarted.pending.id));
    assert.equal(restarted.fresh, false);
    await assert.rejects(ledgerIntent(path, AccountId.fromString("0.0.1001")), /another account/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("recover an interrupted publication from the indexed consensus transaction", async (t) => {
  const { recover } = await import("../services/hcs");
  const { Client } = await import("@hiero-ledger/sdk");
  const client = Client.forTestnet({ scheduleNetworkUpdate: false });
  t.after(() => client.close());
  const pending = { state: "pending" as const, id: "0.0.1000@1700000000.000000001", created: 1700000000000 };
  let head = "1700000100.000000000";
  let operation: "CONSENSUSCREATETOPIC" | "CONSENSUSSUBMITMESSAGE" = "CONSENSUSCREATETOPIC";
  t.mock.method(globalThis, "fetch", async (url: URL) => Response.json({ transactions:
    url.search ? [{ consensus_timestamp: head }] :
    [{ transaction_id: "0.0.1000-1700000000-000000001", result: "SUCCESS", name: operation,
      entity_id: "0.0.1234", consensus_timestamp: "1700000010.000000001" }]
  }));
  await assert.rejects(recover(client, "https://mirror.invalid", pending, "CONSENSUSCREATETOPIC"), /finality/);
  head = "1700000200.000000000";
  const result = { kind: "complete", entity: "0.0.1234", timestamp: "1700000010.000000001" };
  assert.deepEqual(await recover(client, "https://mirror.invalid", pending, "CONSENSUSCREATETOPIC"), result);
  operation = "CONSENSUSSUBMITMESSAGE";
  assert.deepEqual(await recover(client, "https://mirror.invalid", pending, operation, "0.0.1234"), result);
});
