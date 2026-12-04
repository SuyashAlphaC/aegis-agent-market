import assert from "node:assert/strict";
import { test } from "node:test";
import { sample } from "../services/mirror";
import { digest } from "../services/model";
import { criteriaFor, deliveryDigest, formatPayment, hederaTestnet, matchesDelivery, orderTerms, relayValue, rehearsalChain, termsDigest } from "../services/paid-reports";

test("Hedera relay scales tinybar exactly, and only supports test chains", () => {
  assert.equal(relayValue(1n, hederaTestnet), 10_000_000_000n);
  assert.equal(relayValue(800_000_000n, hederaTestnet), 8_000_000_000_000_000_000n);
  assert.equal(formatPayment(1n, hederaTestnet), "0.00000001");
  assert.equal(relayValue(1n, rehearsalChain), 1n);
  assert.throws(() => relayValue(1n, 295n), /Unsupported payment network/);
});

test("report commitment binds the scope and precise signed result", () => {
  assert.deepEqual(criteriaFor(...orderTerms(sample)), sample);
  assert.throws(() => orderTerms({ ...sample, account: `0.0.${2n ** 64n}` }), /supported range/);
  const delivery = deliveryDigest(termsDigest(sample), 2n, -1_112_568n);
  const report = { criteriaHash: digest(sample), transactions: 2, netTinybar: "-1112568" };
  assert.ok(matchesDelivery(sample, report, delivery));
  assert.ok(!matchesDelivery({ ...sample, account: "0.0.1" }, report, delivery));
  assert.ok(!matchesDelivery(sample, { ...report, netTinybar: "1112568" }, delivery));
});
