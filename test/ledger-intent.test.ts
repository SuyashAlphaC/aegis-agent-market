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
