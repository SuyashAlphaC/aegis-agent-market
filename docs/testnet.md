# Run on Hedera testnet and Ethereum Sepolia

The published market is already funded and deployed. Its [manifest](../web/public/live.json), [V2 receipts](testnet-v2-run.json), [original run](testnet-run.json) and [hosted console](https://suyashalphac.github.io/aegis-agent-market/#console) are public. The setup sequence below provisions a new deployment. Existing operators can resume from their saved journal.

Use the repository root for every command. The market runs on chain 296, and ENSv2 and the Uniswap swap run on chain 11155111. The signers never bridge funds. A single operator directory stores criteria, deliveries, planning decisions, confirmed deployment transactions and the HCS outbox. Give buyer, worker and verifier processes access to the shared evidence directory when running them separately.

1. Install Node 24, Foundry and `flock`, then run `npm ci` and `npm run contracts`.
2. Run `npm run testnet:prepare`. On first use it creates a private, mode-0600 `.env` with distinct test-only keys and prints public addresses to `.aegis/testnet/funding.json`. Running it again preserves existing keys. For an operator who already has funded keys, populate `.env` from `.env.example` first. The owner needs enough HBAR and Sepolia ETH to deploy and fund both wallets. The buyer needs gas on both networks. Each worker needs its bond and Hedera gas. The verifier needs Hedera gas. The HCS operator needs a funded account and a matching ED25519 or ECDSA key. A separate ENS writer needs Sepolia gas. Fund and activate the Hedera EVM aliases before use. The operator’s activated Hedera account number goes in `HCS_OPERATOR_ID`. [Hedera testnet faucet](https://portal.hedera.com/faucet) · [Sepolia faucet directory](https://ethereum.org/developers/docs/networks/#sepolia)
3. Provide an active Sepolia ENSv2 parent owned by the owner key. Set `SITE_URL` to the public console URL, including the repository path. Choose a deployed Sepolia output token with an active native-input v4 route. Set the Uniswap API key. Enable Gemini by supplying its API key and a model ID available to that project. [ENS setup](ens.md) · [Uniswap supported chains](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains)
4. Run `npm run testnet:status`. It queries both networks, checks signer balances, operator activation, Sepolia ENS ownership and output-token bytecode, then writes `.aegis/testnet/readiness.json`. The public market uses `aegis-agent-market.eth`. A separate deployment needs its own parent or permission from its owner. The default Sepolia output token is Circle USDC. A Trading API quote determines whether v4 liquidity is available. [Circle token addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [ENSv2 registration](https://docs.ens.domains/ensv2/tutorial-app-developers/)
5. Run setup and inspect the generated addresses. The two initial funding amounts default to 25 HBAR and 0.005 Sepolia ETH. The deployment journal binds its signed transactions to the originating chain history and reuses them on restart. Store the operator directory with the deployment. New journals represent new deployments.

```sh
npm run aegis -- init
npm run aegis -- register
npm run aegis -- export
npm run verify:contracts
```

`.aegis/testnet/deployment.json` contains the actual factory, wallet, escrow, topic and ENS contract addresses. `web/public/live.json` is its browser-facing deployment manifest. The export takes public RPC URLs explicitly. Private RPCs, API keys and evidence journals belong in the operator environment. After inspecting the verification requests, use the submission command in [the explorer verification guide](verification.md).

The hosted console reads network-wide transactions directly from the public Hedera Mirror Node before project deployment. Export and publish the confirmed deployment to activate Aegis-specific wallet state, verified audit receipts and ENS profiles.

## Active Hedera escrow

At block 43,950,041 the owner switched the existing market wallet to `JobEscrowV2` at `0xbA4eFd736f97506af498088eA0E5DFaEc03C5466` (Hedera ID `0.0.11740311`). The policy kept its 50 HBAR daily cap, 10 HBAR per-transaction cap, expiry and two worker addresses. The two jobs on the original escrow had already settled. Their receipts and scores remain on the same HCS topic. [Deployment receipt](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xeac7ab04dec349fd23c65684057d6f9d0eb403074dc1aa07f00c5cea80d2cdb3) · [Wallet policy receipt](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xac4c4a6e36de3b43ba1b3ee404c22eaa08c61d94da57d784baaa32ef4668e0fe) · [Verified V2 source](https://sourcify.dev/server/v2/contract/296/0xbA4eFd736f97506af498088eA0E5DFaEc03C5466)

V2 job 1 settled at block 43,950,455. The policy wallet paid 5 HBAR and the worker recovered its 1 HBAR bond along with the price. HCS messages 13–17 and the Sepolia ENS update reference this job. [End-to-end evidence](testnet-v2-run.json) · [Public walkthrough](https://github.com/SuyashAlphaC/aegis-agent-market/raw/refs/heads/main/docs/aegis-v2-honest.mp4)

The operator used the following commands for this in-place migration. The migration journals the signed creation and policy transactions, checks wallet ownership and unsettled legacy jobs, and updates the local manifest and registered agent descriptors. Running it again on the migrated directory checks the active policy. The original escrow address is retained in `market.legacyEscrow` for historical receipt checks. New verdict files are stored under the active escrow address because job numbers restart at 1.

```sh
flock -n .aegis/testnet/setup.lock flock -n .aegis/testnet/topic.lock node_modules/.bin/tsx --env-file=.env scripts/migrate-market-escrow.ts
npm run verify:contracts
npm run aegis -- export
```

## Drive the market

Run `npm run aegis -- watch` in one terminal to publish confirmed EVM events to HCS and project reputation from the Mirror Node into ENS. Keep one relay/writer per deployment. For a one-shot pass use `audit` followed by `reputation`; indexing Sepolia waits for finalized blocks. Mirror Node indexing and Sepolia finality introduce a visible delay.

```sh
npm run aegis -- buyer honest
# Set JOB_ID to the ID printed by this purchase.
npm run aegis -- worker honest "$JOB_ID"
npm run aegis -- verify "$JOB_ID"
npm run aegis -- audit
npm run aegis -- reputation
npm run aegis -- export
```

The decision includes its reason, and a skipped purchase returns a null ID. The buyer requires a score of at least 40. A slashed worker may no longer qualify for a new purchase. Historical queries must end at least one minute in the past and span at most one hour. A commitment covers the account, schema and both timestamp boundaries. Transfer amounts include fees affecting the selected account. A later retry can resume an accepted job. The worker checks the Mirror data and requires at least five minutes of chain time before posting a bond. On the active V2 escrow a buyer must allow at least ten minutes when creating a job, and the contract enforces five minutes remaining at acceptance. A delivery reserves the later of the original deadline and ten minutes after submission for review. On review expiry the buyer recovers the price, the worker recovers the bond, and reputation is unaffected. Anyone can settle an expired escrow using `npm run aegis -- timeout JOB_ID`.

The public rogue worker scores 20 against a buyer minimum of 40. After the slash its balance was below the next 1 HBAR bond. Funding alone cannot qualify it for another purchase. To repeat the adversarial demo, use `npm run demo`, which starts a separate rehearsal with fresh identities. For a new public rehearsal, provision a distinct funded worker identity with its own ENS name, allowlist entry, eligible reputation and enough HBAR for the bond and gas. The original refund remains available to judges. [Rogue settlement](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0x91f9824e9a1846c56ed1283f8026dd68908f7e09945b1acebd3d4563e97868eb)

The Hedera relay takes native transaction values in 18-decimal weibars. Solidity sees 8-decimal tinybars. The adapter converts at the RPC boundary when posting a bond and reading a balance. Contract calls set explicit gas limits. [Hedera unit reference](https://github.com/hashgraph/hedera-docs/blob/main/skill.md)

## Swap and publish evidence

```sh
npm run aegis -- quote 0.001
npm run aegis -- approve
npm run aegis -- swap
npm run aegis -- export
```

Inspect the quoted input, guaranteed output, token, router and calldata before owner approval. The same quote is consumed by the buyer’s separate key. A stale quote requires a fresh quote and approval. A blocked attempt also enters the audit topic. The Sepolia wallet measures output-token balance change before charging the policy window. No route or API authentication failure is reported as an executed swap.

Inspect and commit the exported public manifest, evidence objects, verdicts and agent descriptors. A push to `main` rebuilds the GitHub Pages console. The same Next.js static export can be served by another static host. With the live manifest available, the console reads both testnets directly. Re-run export after new reports to publish their content-addressed evidence; live audit messages arrive independently.

Use the pinned source and configured constructor arguments to verify contracts, then record the resulting public transaction and explorer URLs in the submission. [Explorer verification](verification.md)
