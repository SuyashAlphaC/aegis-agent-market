# Agentic Markets submission

ETHGlobal lists **Sunday, December 6, 2026 at 17:00 UTC (22:30 IST)** as the project deadline. The event continues through judging after submissions close. A solo team can participate. [Participant guide](https://ethglobal.com/events/agenticmarkets/info/start)

## Public testnet run

| Track | What ran | Evidence |
| --- | --- | --- |
| Hedera | Gemini 3.1 Flash-Lite recommended both purchases. A Hedera Agent Kit tool submitted them through the policy wallet. The verifier repeated the committed Mirror Node query, released 6 HBAR to the honest worker and refunded 6 HBAR to the buyer wallet for the false report. An off-list payment was blocked. | [Honest settlement](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x86c7a3bdc7d1e502fb0aa560de1e651231db968d3f8be5812d67bd05f713bfdd) · [Rogue settlement](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x91f9824e9a1846c56ed1283f8026dd68908f7e09945b1acebd3d4563e97868eb) · [Policy rejection](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x4e7c0c65d6d3a4f53067c40f49bba6b3a0dd8648fe12c803490287a4dd7328e4) |
| ENS | `buyer`, `honest` and `rogue` own Sepolia ENSv2 subnames under `aegis-agent-market.eth`. Their records include address, capability, price and endpoint. A delegated writer updates their reputation from HCS. | [Public deployment addresses](../web/public/live.json) · [ENS resolver](https://sepolia.etherscan.io/address/0x51d1491254fdAe2092F136eb36457B530Bb02fd7) · [HCS topic 0.0.11727047](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11727047/messages?limit=100&order=asc) |
| Uniswap | The owner approved the API’s v4 quote. The buyer spent 0.001 Sepolia ETH through the policy wallet and received 47.103512 test USDC. | [Owner approval](https://sepolia.etherscan.io/tx/0xe327a437c4085b905b1252b35489f2456b506563d0df2e4cb3885dcf94c767ae) · [Swap](https://sepolia.etherscan.io/tx/0x8b1377d8e0dcd23aaecb989592603de507c53781b5c6ed89c309c6e99801b908) · [Developer feedback](../FEEDBACK.md) |

Sourcify returned exact creation and runtime matches for the five original demo contracts. [Original Hedera escrow](https://sourcify.dev/server/v2/contract/296/0x566134380bF8d79bA9BBad31Ab17876f87ED6214) · [Hedera factory](https://sourcify.dev/server/v2/contract/296/0xD621f34acCFAC7400Fe9E8f9B0b6b267c9Bd0E63) · [Hedera wallet](https://sourcify.dev/server/v2/contract/296/0x43c5d790Cd623436010eC6A8c79b076C73e02E6c) · [Sepolia factory](https://sourcify.dev/server/v2/contract/11155111/0x441b375F21e2e35Ad2F2359729f2D8856EA7582D) · [Sepolia wallet](https://sourcify.dev/server/v2/contract/11155111/0xA654BB8CDfE8854344A4C5a0f3c6bb1a7750C59a)

The wallet now routes new jobs to the verified V2 escrow. Both jobs shown in the recorded demo settled on the original escrow before the switch. [Activation receipts and V2 source](testnet.md#active-hedera-escrow)

The live run, narrated public demo and machine-readable evidence are ready for judging. [Public testnet video](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-testnet.mp4) · [Decoded HCS records, transaction receipts, ENS records and planner decisions](testnet-run.json)

Use the official prize page and select the eligible from-scratch tracks when submitting. [Prize requirements](https://ethglobal.com/events/agenticmarkets/prizes)

## Demo and handoff

Run the interactive local rehearsal to demonstrate Aegis market activity, or open a funded public deployment. Show the spend rejection and rogue-worker refund, then open the honest report and its ENS record. Finish with the wallet-routed swap. The archived rehearsal includes its fixtures and local transaction evidence. One trusted verifier decides who receives the bond. It can reject a correct report and pay the buyer. The active Hedera V2 escrow returns the worker’s bond and refunds the buyer if review expires after an on-time delivery. Anyone can recompute the report, but only the verifier can issue a binding verdict. A single writer publishes reputation. Gemini is optional during offline rehearsals. HTS settlement, x402, decentralized verification and Bitcoin collateral are outside this native-asset build.

[Hosted console](https://suyashalphac.github.io/aegis-agent-market/) · [Fallback recording](aegis-demo.mp4) · [Receipt bundle](rehearsal/proof.json) · [Public deployment](testnet.md) · [Developer feedback](../FEEDBACK.md)

The [Uniswap developer feedback form](https://developers.uniswap.org/hackathon-feedback) accepts the [repository feedback link](https://github.com/SuyashAlphaC/aegis-agent-market/blob/main/FEEDBACK.md). Form submission status is unconfirmed in this repository. Submit the project and demo video through the Hacker Dashboard and select the Hedera, ENS and Uniswap partner prizes. [Official submission instructions](https://ethglobal.com/events/agenticmarkets/info/details). The delivered bond uses native HBAR. Bitcoin collateral was outside the implemented scope.
