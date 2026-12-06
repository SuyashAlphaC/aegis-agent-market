# How we built Aegis

## Team and original plan

Suyash supplied the original build specification, directed the build and public testnet verification, and narrated the submission demo. The December 4 specification includes the architecture, contract interfaces, worker score formula, demo sequence, proposed integrations and scope cuts. The production of the hackathon demo continued after that design. The deployed V2 escrow, for example, returns the worker's bond if review expires after an on-time delivery. [Original build specification](build-spec.pdf) · [Public run and receipts](submission.md)

Teammate AviraL0013 contributed the paid-report checkout, merchant ledger, ERC-8004 registration and discovery. Teammate Slo-Pix contributed the landing presentation, console navigation and page-load improvements. The Sovereign team supplied the external testnet customer for order 2. [Paid reports](https://github.com/SuyashAlphaC/aegis-agent-market/pull/1) · [Ledger and external test](https://github.com/SuyashAlphaC/aegis-agent-market/pull/2) · [Identity and discovery](https://github.com/SuyashAlphaC/aegis-agent-market/pull/5) · [Presentation](https://github.com/SuyashAlphaC/aegis-agent-market/pull/3) · [Frontend polish](https://github.com/SuyashAlphaC/aegis-agent-market/pull/4)

## AI assistance and build instructions

Suyash used Codex to implement and test the specification, inspect failures, review pull requests and prepare public testnet evidence. AI-assisted work included the policy wallet and escrow, the buyer and verification services, the ENS and Uniswap clients, the console, and the rehearsal and deployment scripts. Claude review feedback identified the verifier-timeout risk that led to V2. At runtime the buyer used Gemini for purchase planning during the original public run. The verifier independently recomputes transfers from the Hedera Mirror Node. [Wallet](../src/PolicyWallet.sol) · [V2 escrow](../src/JobEscrowV2.sol) · [Buyer planner and runtime prompt](../services/agents.ts) · [ENS](../services/ens.ts) · [Swap](../services/swap.ts) · [Console](../web/app/console.tsx)

The initial implementation instruction included this excerpt accompanying the specification:

> Go through it deeply, analyze it completely and completely build the project from sratch in a fresh repo. Make sure the entire project is completed end-to end

A later design instruction specified how the presentation and live data should work:

> I didnt want the recorded loop in the UI, instead add it as an landing page ui animation, which is controlled with mouse scroll, rather being a recorded loop. Also make sure the app dashboards and all show real transactions, no mock or hardcoded data.

The visual reference for the original landing-page work was Zajno’s *Neurotrace*. Public-network activity, contract addresses and receipts are linked in the submission notes. Local rehearsals also use fixtures, including a fixed-rate router. [Project README](../README.md) · [Public evidence](submission.md)

## Commit history

The initial December 4 import was one commit. On December 6 it was retrospectively split into 50 commits for code navigation. Those commits describe parts of the import and do not represent 50 separately timed development milestones. The original history, subsequent pull requests and public testnet receipts allow reviewers to verify the sequence. [Original import](https://github.com/SuyashAlphaC/aegis-agent-market/commit/a0601932dabc3d92494f9244081a3ec8b083119e) · [Preserved history](https://github.com/SuyashAlphaC/aegis-agent-market/tree/archive/main-before-import-split)
