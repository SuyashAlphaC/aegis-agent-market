// Run under the setup and audit locks (see docs/testnet.md).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ContractFactory, Wallet, ZeroHash, getAddress, type TransactionRequest } from "ethers";
import { artifact, contract, provider, read, required, save } from "../services/chain";
import type { Deployment } from "../services/model";
import { transact } from "./deploy";

const dir = ".aegis/testnet";
const file = join(dir, "deployment.json");
const d = read<Deployment>(file);
const journal = join(dir, "deploy-testnet");
const evidence = join(dir, "escrow-v2-cutover.json");

function updateDescriptors(escrow: string) {
  for (const role of ["buyer", "honest", "rogue"] as const) {
    const path = join(dir, "agents", role + ".json");
    if (!existsSync(path)) continue;
    const descriptor = read<{ address: string; escrow: string }>(path);
    assert.equal(getAddress(descriptor.address), getAddress(d[role]));
    if (descriptor.escrow !== escrow) save(path, { ...descriptor, escrow });
  }
}

async function migrate() {
  assert.equal(d.mode, "testnet");
  assert.equal(d.market.chain, 296);
  const rpc = await provider(process.env.HEDERA_RPC_URL || d.market.rpc, 296);
  try {
    const signer = new Wallet(required("OWNER_KEY"), rpc);
    const wallet = contract("PolicyWallet", d.market.wallet, rpc);
    assert.equal(signer.address, getAddress(d.owner));
    assert.equal(await wallet.owner(), signer.address);
    assert.equal(await wallet.agentKey(), getAddress(d.buyer));
    if (d.market.escrowVersion === 2) {
      assert.equal(await wallet.allowed(d.market.escrow), true);
      if (d.market.legacyEscrow) assert.equal(await wallet.allowed(d.market.legacyEscrow), false);
      updateDescriptors(d.market.escrow);
      console.log("V2 already active", d.market.escrow);
      return;
    }
    const old = getAddress(d.market.escrow);
    const legacy = contract("JobEscrow", old, rpc);
    assert.equal(await legacy.trustedVerifier(), getAddress(d.verifier));

    const net = { provider: rpc, signer, chain: 296, owner: signer.address, journal };
    const send = async (step: string, request: TransactionRequest) => {
      // A saved transaction already has its gas limit; estimation may fail after it has mined.
      const saved = existsSync(join(journal, "296-" + step + ".json"));
      const estimate = saved ? 0n : await rpc.estimateGas({ ...request, from: signer.address });
      return transact(net, step, { ...request, gasLimit: estimate * 5n / 4n });
    };

    const code = artifact("JobEscrowV2");
    const creation = await send("JobEscrowV2", await new ContractFactory(code.abi, code.bytecode.object).getDeployTransaction(d.verifier));
    assert.ok(creation.contractAddress);
    const next = getAddress(creation.contractAddress);
    const escrow = contract("JobEscrowV2", next, rpc);
    assert.deepEqual(await Promise.all([escrow.trustedVerifier(), escrow.MIN_JOB_WINDOW(), escrow.MIN_WORK_WINDOW(), escrow.REVIEW_WINDOW()]),
      [getAddress(d.verifier), 600n, 300n, 600n]);

    const legacyJobs = await legacy.jobCount();
    for (let id = 1n; id <= legacyJobs; id++) {
      const job = await legacy.jobs(id);
      if (getAddress(job.buyer) === getAddress(d.market.wallet) && job.state < 4n)
        throw Error("Legacy market job " + id + " is still open");
    }
    const head = await rpc.getBlock("latest");
    assert.ok(head);
    const at = { blockTag: head.number };
    const [cap, perTx, expiry, list, revoked, approval] = await Promise.all([
      wallet.dailyCap(at), wallet.perTxMax(at), wallet.expiry(at), wallet.getAllowlist(at),
      wallet.revoked(at), wallet.approvedSwap(at),
    ]);
    assert.ok(!revoked && expiry > BigInt(head.timestamp), "Wallet policy is inactive");
    assert.equal(approval, ZeroHash, "An outstanding swap commitment would be cleared by a policy edit");
    const recipients: string[] = Array.from(list, (a) => getAddress(String(a)));
    const step = "activate-JobEscrowV2";
    if (!existsSync(join(journal, "296-" + step + ".json"))) {
      assert.ok(recipients.includes(old) && !recipients.includes(next), "Unexpected current escrow allowlist");
    }
    const updated = recipients.map((a) => a === old ? next : a);
    const policy = await send(step, await wallet.setPolicy.populateTransaction(cap, perTx, expiry, updated));
    assert.deepEqual(await Promise.all([wallet.allowed(old), wallet.allowed(next), wallet.dailyCap(), wallet.perTxMax(), wallet.expiry()]),
      [false, true, cap, perTx, expiry]);
    assert.deepEqual(Array.from(await wallet.getAllowlist()), updated);
    const record = { chain: 296, wallet: d.market.wallet, verifier: d.verifier, legacyEscrow: old,
      escrow: next, escrowVersion: 2, creationTransaction: creation.hash, creationBlock: creation.blockNumber,
      policyTransaction: policy.hash, policyBlock: policy.blockNumber, legacyJobCount: String(legacyJobs) };
    save(evidence, record);
    save(file, { ...d, market: { ...d.market, legacyEscrow: old, escrow: next, escrowVersion: 2 } });
    updateDescriptors(next);
    console.log(JSON.stringify(record, null, 2));
  } finally { rpc.destroy(); }
}

migrate().catch((e) => { console.error(e.shortMessage ?? e.message); process.exitCode = 1; });
