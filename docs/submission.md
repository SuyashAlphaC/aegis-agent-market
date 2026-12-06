# Agentic Markets submission

ETHGlobal lists **Sunday, December 6, 2026 at 17:00 UTC (22:30 IST)** as the project deadline. The event continues through judging after submissions close. A solo team can participate. [Participant guide](https://ethglobal.com/events/agenticmarkets/info/start)

## Active V2 escrow and paid checkout

On December 5, 2026, the policy wallet opened V2 job 1 for 5 test HBAR. The worker bonded 1 HBAR. Both the delivery and the verifier’s independent Mirror Node query counted two transactions and a net change of −1,112,568 tinybars. Settlement increased the worker’s balance by exactly 6 HBAR. [Purchase](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x88c92539c08e37c80e90916292f1cf33ede3c725a6d7dd588a9ed671663a64ef) · [Bond](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xecb0667b9f07852139d4887081a95bf257b9c0100f20de7c64ff59245b7c4467) · [Delivery](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x8883d1ee01e9b145634c184e7182ee0334acc25691a970339327e9ffed281b59) · [Settlement](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x13b26466711e7a5207252f5d9deaef5cf22e14ecc0f25f905c2a66b2b320d290)

HCS messages 13–17 trace that job. The Sepolia ENS writer recorded two completed jobs and a score of 75 for `honest.aegis-agent-market.eth`. [HCS verdict](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11727047/messages/17) · [ENS update](https://sepolia.etherscan.io/tx/0x481407e9ab9040a174c3e5e42f36f8bf907753ffbedc7ccea9ef24a28ed8a451) · [V2 evidence bundle](testnet-v2-run.json) · [Watch the V2 run](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-v2-honest.mp4)

The Reports checkout reads its 8 test HBAR price and 5 test HBAR supplier cost from a separate merchant on Hedera Testnet. The V2 evidence bundle captures the merchant before its first checkout. Sourcify matched the creation and runtime bytecode for the active market escrow, merchant and merchant-owned escrow. [Hosted checkout](https://suyashalphac.github.io/aegis-agent-market/reports/) · [JobEscrowV2](https://repo.sourcify.dev/296/0xbA4eFd736f97506af498088eA0E5DFaEc03C5466) · [ReportSales](https://repo.sourcify.dev/296/0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373) · [ReportEscrow](https://repo.sourcify.dev/296/0x504915f9e5589aB851a4BC752952437BfFE0C76A)

### Sovereign’s paid checkout test

On December 5, 2026, Sovereign, another hackathon team, used its own wallet (`0x41BDac718d184993c17b1d1d39EbF90aE0f06f1c`) to test Aegis checkout and fulfillment. Sovereign paid 8 test HBAR for order #2. The merchant funded a 5 test HBAR worker job from that payment in the same transaction. The verified report counted one transaction and a net increase of 300,000,000 tinybars (3 test HBAR) for Hedera account `0.0.11740486`. [Settled order #2](https://suyashalphac.github.io/aegis-agent-market/reports/?sales=0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373&order=2) · [Report proof JSON](paid-order-2-proof.json)

| Step | Result | HashScan receipt |
| --- | --- | --- |
| Checkout | Sovereign paid 8 test HBAR. The merchant committed 5 to the worker escrow. | [Payment and escrow funding](https://hashscan.io/testnet/transaction/1796471059.037251433) |
| Worker acceptance | The worker posted its 1 test HBAR bond. | [Bond](https://hashscan.io/testnet/transaction/1796471803.403158455) |
| Report delivery | The worker published the report and its delivery hash. | [Delivery](https://hashscan.io/testnet/transaction/1796471826.165005104) |
| Verification and payout | The verifier approved the report. The worker received 5 test HBAR in payment and recovered its 1 test HBAR bond. | [Payout](https://hashscan.io/testnet/transaction/1796471898.676829500) |
| Merchant settlement | The ledger recorded 8 test HBAR in revenue and 5 in supplier expense, leaving 3 in gross margin before network fees. | [Settlement](https://hashscan.io/testnet/transaction/1796471922.683548628) |

The merchant ledger also includes order #1, an Aegis team test. [Merchant contract on HashScan](https://hashscan.io/testnet/contract/0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373)

### Paid-report ledger snapshot

The snapshot covers both merchant orders from deployment through order #2 settlement. Across both orders, the merchant recorded 16 test HBAR in revenue, 10 in supplier expense, and 6 in gross margin before fees. The order entries identify the team test and Sovereign’s external paid test, with receipt timestamps for purchase, payout, and settlement. `npm run reports:ledger` verifies the snapshot against the public Hedera Testnet Mirror Node. [Ledger JSON](paid-report-ledger.json)

The snapshot was published to Hedera Consensus Service on Hedera Testnet topic `0.0.11749151` as message `1`. Run `npm run reports:ledger -- --verify-hcs 0.0.11749151 1` to verify the ledger accounting and compare the downloaded message with the snapshot. [HashScan topic](https://hashscan.io/testnet/topic/0.0.11749151) · [Submission receipt](https://hashscan.io/testnet/transaction/1796491528.735977193) · [Mirror Node message](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11749151/messages/1)

### Agent identity and discovery

Aegis Report Agent is ERC-8004 agent `#400` on Hedera Testnet (chain ID `296`). Its registration stores a checkout endpoint, the `hedera-net-hbar/v1` capability, the 8 test HBAR report price, and the HCS ledger topic. The registration is owned by Aegis’s dedicated publisher account `0.0.11749149`. Report sales and supplier costs run through the ReportSales contract described above. [Identity registry](https://hashscan.io/testnet/contract/0.0.7919997) · [Registration receipt](https://hashscan.io/testnet/transaction/1796498751.813421104) · [Metadata receipt](https://hashscan.io/testnet/transaction/1796498813.854756814)

Run `npm run reports:discover -- hedera-net-hbar/v1` from a repo checkout with dependencies installed. The client searches registry events across dates, newest first, and reads inline JSON, public HTTPS and IPFS registration documents. Optional UTC arguments scope the search by inclusive end date and then start date. For the recorded day use `npm run reports:discover -- hedera-net-hbar/v1 2026-12-05 2026-12-05`. It reads the public registry events, finds the matching registration, checks its current token URI and owner, and prints the checkout URL. Discovery uses read-only public endpoints and needs no wallet or API key. [8004scan Testnet profile](https://testnet.8004scan.io/agents/hedera-testnet/400) · [8004scan JSON record](https://api.8004scan.io/api/v1/agents/296/400)

## Original public run on V1

| Track | What ran | Evidence |
| --- | --- | --- |
| Hedera | Gemini 3.1 Flash-Lite recommended both purchases. A Hedera Agent Kit tool submitted them through the policy wallet. The verifier repeated the committed Mirror Node query, released 6 HBAR to the honest worker and refunded 6 HBAR to the buyer wallet for the false report. An off-list payment was blocked. | [Honest settlement](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x86c7a3bdc7d1e502fb0aa560de1e651231db968d3f8be5812d67bd05f713bfdd) · [Rogue settlement](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x91f9824e9a1846c56ed1283f8026dd68908f7e09945b1acebd3d4563e97868eb) · [Policy rejection](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x4e7c0c65d6d3a4f53067c40f49bba6b3a0dd8648fe12c803490287a4dd7328e4) |
| ENS | `buyer`, `honest` and `rogue` own Sepolia ENSv2 subnames under `aegis-agent-market.eth`. Their records include address, capability, price and endpoint. A delegated writer updates their reputation from HCS. | [Public deployment addresses](../web/public/live.json) · [ENS resolver](https://sepolia.etherscan.io/address/0x51d1491254fdAe2092F136eb36457B530Bb02fd7) · [HCS topic 0.0.11727047](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11727047/messages?limit=100&order=asc) |
| Uniswap | The owner approved the API’s v4 quote. The buyer spent 0.001 Sepolia ETH through the policy wallet and received 47.103512 test USDC. | [Owner approval](https://sepolia.etherscan.io/tx/0xe327a437c4085b905b1252b35489f2456b506563d0df2e4cb3885dcf94c767ae) · [Swap](https://sepolia.etherscan.io/tx/0x8b1377d8e0dcd23aaecb989592603de507c53781b5c6ed89c309c6e99801b908) · [Developer feedback](../FEEDBACK.md) |

Sourcify returned exact creation and runtime matches for the five original demo contracts. [Original Hedera escrow](https://sourcify.dev/server/v2/contract/296/0x566134380bF8d79bA9BBad31Ab17876f87ED6214) · [Hedera factory](https://sourcify.dev/server/v2/contract/296/0xD621f34acCFAC7400Fe9E8f9B0b6b267c9Bd0E63) · [Hedera wallet](https://sourcify.dev/server/v2/contract/296/0x43c5d790Cd623436010eC6A8c79b076C73e02E6c) · [Sepolia factory](https://sourcify.dev/server/v2/contract/11155111/0x441b375F21e2e35Ad2F2359729f2D8856EA7582D) · [Sepolia wallet](https://sourcify.dev/server/v2/contract/11155111/0xA654BB8CDfE8854344A4C5a0f3c6bb1a7750C59a)

The original recording shows the V1 honest settlement, rogue refund and Sepolia swap. [Public testnet video](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-testnet.mp4) · [Decoded HCS records, transaction receipts, ENS records and planner decisions](testnet-run.json)

Use the official prize page and select the eligible from-scratch tracks when submitting. [Prize requirements](https://ethglobal.com/events/agenticmarkets/prizes)

## Demo and handoff

Run the interactive local rehearsal to demonstrate Aegis market activity, or open a funded public deployment. Show the spend rejection and rogue-worker refund, then open the honest report and its ENS record. Finish with the wallet-routed swap. The archived rehearsal includes its fixtures and local transaction evidence. One trusted verifier decides who receives the bond. It can reject a correct report and pay the buyer. The active Hedera V2 escrow returns the worker’s bond and refunds the buyer if review expires after an on-time delivery. Anyone can recompute the report, but only the verifier can issue a binding verdict. A single writer publishes reputation. Gemini is optional during offline rehearsals. HTS settlement, x402, decentralized verification and Bitcoin collateral are outside this native-asset build.

[Hosted console](https://suyashalphac.github.io/aegis-agent-market/) · [Fallback recording](aegis-demo.mp4) · [Receipt bundle](rehearsal/proof.json) · [Public deployment](testnet.md) · [Developer feedback](../FEEDBACK.md)

The [Uniswap developer feedback form](https://developers.uniswap.org/hackathon-feedback) accepts the [repository feedback link](https://github.com/SuyashAlphaC/aegis-agent-market/blob/main/FEEDBACK.md). Form submission status is unconfirmed in this repository. Submit the project and demo video through the Hacker Dashboard and select the Hedera, ENS and Uniswap partner prizes. [Official submission instructions](https://ethglobal.com/events/agenticmarkets/info/details). The delivered bond uses native HBAR. Bitcoin collateral was outside the implemented scope.
