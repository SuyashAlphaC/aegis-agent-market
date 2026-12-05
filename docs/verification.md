# Verify deployed contracts

Hedera moved HashScan verification to the public Sourcify instance in May 2026. Aegis submits Solidity Standard JSON through Sourcify v2 for Hedera testnet (296) and Ethereum Sepolia (11155111). Both networks appear in Sourcify’s supported chain list with transaction tracing for factory creations. [Hedera announcement](https://hedera.com/blog/smart-contract-verification-sourcify-dev-now-supported/) · [Supported chains](https://sourcify.dev/server/chains) · [Sourcify API](https://docs.sourcify.dev/docs/api/)

## Public verification records

Sourcify reports exact matches for the creation and runtime bytecode of the three Hedera contracts listed below. The merchant constructor created its child escrow in the same deployment transaction.

| Contract | Address on Hedera testnet | Sourcify |
| --- | --- | --- |
| JobEscrowV2 | `0xbA4eFd736f97506af498088eA0E5DFaEc03C5466` | [Exact match](https://repo.sourcify.dev/296/0xbA4eFd736f97506af498088eA0E5DFaEc03C5466) |
| ReportSales | `0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373` | [Exact match](https://repo.sourcify.dev/296/0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373) |
| ReportEscrow | `0x504915f9e5589aB851a4BC752952437BfFE0C76A` | [Exact match](https://repo.sourcify.dev/296/0x504915f9e5589aB851a4BC752952437BfFE0C76A) |

The original public run also includes five source matches across Hedera and Sepolia. [Original verification records](testnet-run.json) · [V2 and Reports verification records](testnet-v2-run.json)

## Verify the market wallets, factories and escrow

From the deployment checkout, keep its private `.aegis/testnet/deploy-testnet` journal and the compiler configuration used to deploy. Build with Foundry, then generate and inspect the five submissions.

```sh
forge build
npm run verify:contracts
```

Each request includes the exact Solidity source contents, their compilation settings, the compiler build, the qualified contract name and the transaction hash that created the contract. The script checks the source hashes, the transaction receipt, the deployed runtime and its immutable address fields. The private deployment journal stays on the operator’s machine. Review the generated JSON in `.aegis/testnet/verification/`.

The Hedera escrow constructor takes the fixed verifier address. Both wallet factories have empty constructor arguments. Each policy wallet receives six arguments from its factory. The script recovers the original wallet owner, agent, daily cap, per-transaction limit, expiry and address list from the signed `createWallet` transaction. It checks the factory’s creation event and the resulting wallet address. The encoded constructor data is in `constructorArgs` beside the API request for inspection. Sourcify’s v2 API accepts the creation transaction hash and extracts the actual constructor data using the transaction or its internal creation trace.

Submit the sources and wait for the recorded result.

```sh
npm run verify:contracts -- --submit
```

A successful response prints runtime and creation match levels separately, plus explorer and Sourcify record links. A pending job prints its status URL. A rejection or missing runtime match gives a nonzero exit. Sourcify is the Sepolia verification destination too. The Sepolia Etherscan link opens the deployed address. Source verification on Etherscan is a separate service.

For a local dry run, keep the interactive rehearsal running and supply its printed working directory.

```sh
npm run demo -- --serve
# In another terminal, replace the directory with the one from that run.
npm run verify:contracts -- --dir .aegis/rehearsal-XXXXXX
```

Local preflight checks all five actual contracts on the two Anvil nodes. The generated request files and receipts document that rehearsal. Public verification requires a testnet deployment and a successful Sourcify response.

## Deployment transport

Hedera deployment uses chain-bound legacy transactions with the relay’s gas price. Sepolia deployment estimates each transaction against the current network, adds a 10% gas allowance and uses EIP-1559 fee estimates. Both send the journaled transaction through `eth_sendRawTransaction`. The largest directly deployed creation payload in this build is the wallet factory at 7,847 bytes. The largest deployed runtime is 7,820 bytes. Hiero’s default relay accepts 128 KiB of calldata and supports jumbo Ethereum transactions when contract bytecode is within the 24 KiB limit. Relay operators can select Hedera File Service transport instead. The Hedera testnet relay accepted the deployed wallet factory. [Creation receipt](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xbbd527590de51cc3124b090ec3081e9186a7be897e1e53db912b068f128f9e1b) [Hiero relay configuration](https://github.com/hiero-ledger/hiero-json-rpc-relay/blob/main/docs/configuration.md)

Keep the deployment journal private. It includes signed transactions so an interrupted run can recheck or rebroadcast the same hash. If a provider times out, query the creation hash and rerun with the same journal. A mined revert or a stale gas price can require operator inspection of the recorded nonce and receipt before retrying.
