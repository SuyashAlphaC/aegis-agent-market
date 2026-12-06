import { randomUUID } from "node:crypto";
import { link, readFile, unlink, writeFile } from "node:fs/promises";
import { TransactionId, type AccountId } from "@hiero-ledger/sdk";
import type { Pending } from "./hcs";

// Each attempt is immutable. Concurrent publishers must use the winning ID,
// even if the first publisher stops between reserving it and sending it.
export async function ledgerIntent(path: string, account: AccountId) {
  const temp = path + "." + randomUUID();
  const pending: Pending = { state: "pending", id: String(TransactionId.generate(account)), created: Date.now() };
  await writeFile(temp, JSON.stringify(pending), { flag: "wx", flush: true });
  try {
    await link(temp, path);
    return { pending, fresh: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const saved: Pending = JSON.parse(await readFile(path, "utf8"));
    if (TransactionId.fromString(saved.id).accountId?.toString() !== account.toString())
      throw Error("Journaled ledger transaction belongs to another account");
    return { pending: saved, fresh: false };
  } finally {
    await unlink(temp);
  }
}
