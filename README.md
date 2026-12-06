# Aegis

Aegis lets an owner cap an agent’s spending and lets a buyer recover payment when another agent delivers a false report. The buyer buys one service: net native HBAR transfers for a fixed Hedera account and UTC time window. A worker posts a bond and commits a report. One trusted verifier signs the verdict that controls payout. It can reject a correct report and award the worker’s bond to the buyer.

On Hedera testnet the policy wallet paid 5 HBAR for V2 job 1. The verifier recomputed the report, the honest worker received 6 HBAR including its bond, and its Sepolia ENS score rose from 67 to 75. [Watch the V2 run](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-v2-honest.mp4) · [V2 receipts and balance changes](docs/testnet-v2-run.json)

[Open Aegis](https://suyashalphac.github.io/aegis-agent-market/) · [Live console](https://suyashalphac.github.io/aegis-agent-market/#console) · [Original rogue refund and Uniswap demo](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-testnet.mp4) · [Sponsor evidence](docs/submission.md) · [Public testnet runbook](docs/testnet.md)

## Build history for judges

The team committed the initial Aegis prototype on December 4, 2026. On December 6, we retrospectively split that single import into 50 smaller commits on `review/initial-import-split` so judges can review the code one component at a time. The 50th commit reproduces the original import exactly. For the development timeline and subsequent PR merges, follow `main`. [Original December 4 commit](https://github.com/SuyashAlphaC/aegis-agent-market/commit/a0601932dabc3d92494f9244081a3ec8b083119e) · [Review branch](https://github.com/SuyashAlphaC/aegis-agent-market/tree/review/initial-import-split) · [Main history](https://github.com/SuyashAlphaC/aegis-agent-market/commits/main/)

## Uniswap integration

On Sepolia, the Aegis policy wallet spent **0.001 test ETH** through the Uniswap v4 Universal Router and received **47.103512 test USDC**, above the owner-approved minimum of **46.867994**. [Deployed wallet](https://sepolia.etherscan.io/address/0xA654BB8CDfE8854344A4C5a0f3c6bb1a7750C59a) · [Swap transaction](https://sepolia.etherscan.io/tx/0x8b1377d8e0dcd23aaecb989592603de507c53781b5c6ed89c309c6e99801b908)

1. The buyer requests an exact-input v4 quote from the Uniswap Trading API, checks the wallet recipient and minimum output, and validates the router transaction returned by the API. [Quote and calldata checks](https://github.com/SuyashAlphaC/aegis-agent-market/blob/304818f27c1991d0b29cb42105589c899a15aa15/services/swap.ts#L15-L110)
2. The owner approves the exact payload. The agent submits the swap, and the wallet enforces its spending limits and checks how many tokens it actually received. [Owner and agent calls](https://github.com/SuyashAlphaC/aegis-agent-market/blob/304818f27c1991d0b29cb42105589c899a15aa15/services/swap.ts#L113-L149) · [Solidity enforcement](https://github.com/SuyashAlphaC/aegis-agent-market/blob/304818f27c1991d0b29cb42105589c899a15aa15/src/PolicyWallet.sol#L173-L222)

Our [developer feedback](FEEDBACK.md) covers contract-wallet routing, minimum output after fees, and Sepolia testing.

## Reproduce the demo

Use Node 24, npm, and Foundry with `forge` and `anvil` on PATH. Linux and macOS with Bash can run the rehearsal. The public-network CLI also uses `flock`. The first installation downloads dependencies and Solidity 0.8.28. Each subsequent offline rehearsal creates fresh, disposable accounts and two local chains.

```sh
npm ci
npm run demo
npm run demo:live
```

Open **http://127.0.0.1:4242/?mode=live** for the interactive owner workspace. The second command above verifies the full sequence, writes evidence under `.aegis/rehearsal-*`, and shuts down both chains. The third runs a new sequence and keeps the chains, Mirror-compatible HTTP service, indexer, and Next.js server alive until Ctrl+C. Set `PORT` to change the console port.

To edit the live local policy, connect a browser wallet to `http://127.0.0.1:18545` (chain 31337) and import the **disposable local owner** from the file printed by the demo. Enter `honest.aegis.eth` in the allowlist and save. The console resolves the name on the separate local identity chain (31338), then asks the owner to sign on 31337.

Scroll down or up on the landing page to move smoothly through six scenes. The top navigation opens Overview, Activity, Agents, Policy and Reports directly without scrolling through the presentation. The left and right arrow keys move between presentation chapters, and reduced-motion visitors see still frames. Open the console for the latest Hedera testnet transactions, fees and explorer receipts. The public feed refreshes every 15 seconds while the tab is visible. Aegis wallet limits, audit totals and ENS profiles come from the deployed contracts, HCS topic and resolver. Until a project deployment is connected, these fields show their connection state. The visual reference is Zajno’s *Neurotrace* presentation.

The [narrated fallback](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-demo.mp4) and its [local receipt bundle](docs/rehearsal/proof.json) cover the credential-free rehearsal.

## Paid account reports

Open **Reports** in the hosted console to order a Hedera testnet account report for 8 test HBAR. Each purchase funds a bonded supplier job costing 5 test HBAR. The merchant earns the difference after a verified delivery. The designated worker and verifier each sign their step. [Live checkout](https://suyashalphac.github.io/aegis-agent-market/reports/) · [Merchant deployment, refunds and fulfillment](docs/paid-reports.md)

## What the rehearsal proves

| Action | Observed result |
| --- | --- |
| Buy the honest report for 5 test HBAR | A 1 HBAR bond enters escrow. Recalculation confirms two transactions totalling −1,112,568 tinybars. The worker receives 6 HBAR, including its bond. |
| Send 1 HBAR to an address outside the allowlist | The mined transaction emits `SpendBlocked`. The wallet balance and daily counter stay at their previous values. |
| Buy a second report from the rogue worker | The worker reports 698,887,432 tinybars. The verifier sends 6 HBAR to the buyer wallet. Starting at 25 HBAR, the wallet closes at 21 HBAR. |
| Read the audit and resolve both workers | Twelve unique entries cover the jobs, their payments, the block and the swap. The honest worker moves from 50 to 67. The rogue worker drops to 20. |
| Execute an approved swap on the second chain | The same wallet bytecode spends 0.001 test ETH and measures 2 units of local fixture LUSD arriving in the wallet. |

Transactions, balance assertions, report hashing, dual-chain wallet enforcement, resolver record writes, and browser owner signatures execute locally. The transfer fixture is a captured **public Hedera testnet REST response**. The local HCS transport, ENS rehearsal contracts, deterministic planner and fixed-rate router make a fresh run possible without credentials. A separate fork test exercises deployed Sepolia ENSv2 contracts. The public testnet run settled both jobs on Hedera and executed a Uniswap v4 swap on Sepolia. [Captured response](fixtures/transfers.json) · [ENS fork check](docs/ens.md)

## Architecture

```mermaid
flowchart LR
  Owner -->|limits and resolved names| W[Hedera PolicyWallet]
  Buyer -->|bounded purchase| W
  W -->|native HBAR| E[JobEscrow]
  Worker -->|bond and delivery hash| E
  Mirror[Hedera Mirror Node] --> Verifier
  Verifier -->|verdict| E
  API[Uniswap Trading API] --> Buyer
  Buyer --> S[Sepolia PolicyWallet]
  S -->|approved native-input calldata| Router[Uniswap v4 router]
  W --> Relay[Receipt indexer]
  E --> Relay
  S --> Relay
  Relay --> HCS[HCS topic]
  HCS -->|Mirror REST| Writer[Reputation writer]
  Writer --> ENS[Sepolia ENSv2]
  HCS --> UI[Next.js console]
  ENS --> UI
```

| Component | Responsibility and code |
| --- | --- |
| Owner wallet and factory | One wallet per owner/agent pair. Daily and per-transaction limits, a set-time address allowlist, expiry and revocation. A spend starts a 24-hour accounting window. Policy changes preserve consumption. [PolicyWallet.sol](src/PolicyWallet.sol) |
| Escrow | The active Hedera V2 escrow gives the verifier at least ten minutes after delivery. If review expires, anyone can trigger a refund of the price to the buyer and the bond to the worker. [Contract](src/JobEscrowV2.sol) · [Deployment and activation receipts](docs/testnet.md#active-hedera-escrow) |
| Buyer agent | Reads the worker’s ENS identity, price and score. Computes spendable budget from the on-chain balance and limits. The planner uses Gemini when configured and caches the decision. The Agent Kit tool only accepts a bonded-report purchase. [Buyer tool](services/buyer-tool.ts) · [Agent logic](services/agents.ts) |
| Worker and verifier | Independent signers recompute the same committed query. The verifier checks the actual delivered object against the on-chain commitment before settlement. A data-source error leaves the job pending. [Worker and verifier](services/agents.ts) · [Mirror queries](services/mirror.ts) |
| Audit and reputation | The indexer reconstructs events from mined logs. A submit-key-protected topic receives one message per chain/transaction/log index. The writer replays Mirror records and atomically updates the score, job count and sequence in ENS. [Indexer](services/indexer.ts) · [HCS](services/hcs.ts) · [Writer](services/writer.ts) |
| ENS registrar | Registers the agent’s subname to its EVM address, publishes service discovery and grants a writer access to the three reputation keys. Profiles and policy setup use the Universal Resolver. [ENS implementation](services/ens.ts) |
| Uniswap swapper | Requests a native exact-input v4 quote and calldata using Trading API 2.1.2 router headers. The owner approves an exact calldata commitment. The agent executes it subject to policy and the minimum actual token output. [Swapper](services/swap.ts) · [Integration feedback](FEEDBACK.md) |
| Web app | Displays audit and identity evidence, supports owner-signed policy edits and revocation, and polls for new records. The browser uses public endpoints and the owner’s injected wallet. [Console](web/app/console.tsx) · [Live reads and signing](web/app/live.tsx) |

## Verification and trust

```sh
npm test
npm run demo
npm run build
npm run aegis -- mirror
```

The last command re-runs the recorded query against the public Hedera Mirror Node. To run the browser signing check, start a **fresh** `npm run demo:live`, then run `node scripts/check-browser.mjs` in another terminal. Supply `CHROME_PATH` for a system Chrome binary or install Playwright Chromium. This check edits and revokes the disposable rehearsal wallet.

The verifier, HCS relay and reputation writer are trusted operators. Anyone with the published criteria, report and receipts can recompute an outcome. The HCS topic is authoritative for reputation. ENS caches `round(100 × (c + 1) / (c + 3f + 2))`; an unaccepted timeout carries no worker penalty. Five successful jobs score 86, and four successes plus one failure score 56. The two policy wallets have independent funds and budgets. Owners can recover funds after expiry or revocation.

Built from scratch with AI coding assistance for ETHGlobal Agentic Markets. The team published its [original specification, build instructions and AI attribution](docs/build-process.md). The sponsored public-network run, feedback form and event submission have separate evidence requirements. [Submission status](docs/submission.md)
