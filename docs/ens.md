# Agent names on Sepolia

Each Aegis agent owns a registered ENSv2 subname under the operator’s project name. A shared Permissioned Resolver publishes the wallet address, service discovery records and cached reputation. The owner policy resolves an agent’s name before storing the EVM address. This pins a policy decision to the reviewed address even if the ENS record changes later. The worker keys used with this integration have the same EVM address on Hedera and Sepolia.

The Agentic Markets ENS prize requires resolving names on Sepolia or mainnet and a working live demo link. For the demo, enter a worker name from your deployment, resolve it into the wallet allowlist, settle a job, then show its updated resolver records and the matching HCS sequence. [ETHGlobal prize requirements](https://ethglobal.com/events/agenticmarkets/prizes)

## Provision the namespace

1. Connect the registrar’s wallet to Ethereum Sepolia, chain ID `11155111`. Get test ETH for gas and register an available second-level `.eth` name in the Sepolia ENS App. Its ENSv2 registrar collects the registration fee in a supported test ERC-20. The app handles token approval and commit/reveal. Keep the name active for the duration of the demo. [Sepolia ENS App](https://sepolia.app.ens.domains/) · [ENS registrar](https://docs.ens.domains/ensv2/eth-registrar/)
2. Call `ensureEnsNamespace(registrar, parent)` with the owning signer and the full parent name. It uses the ENS Verifiable Factory to deploy the shared Permissioned Resolver. For a parent without a subregistry, it deploys a UserRegistry, sets both parent pointers and grants the registrar the roles to register, renew and identify the registry’s parent. If the parent already has a subregistry, the registrar needs its root `ROLE_REGISTRAR`. An existing subregistry is reused. Save the returned public configuration. [ENS subname registries](https://docs.ens.domains/ensv2/subnames/) · [ENS deployment addresses](https://docs.ens.domains/learn/deployments/)
3. Call `registerAgent(registrar, config, registration)` for each buyer or worker. The registration fields are `label`, `address`, `description`, `url`, `capability`, `price` and `endpoint`. Supply the worker’s actual endpoint or a project profile URL where applicable. The subname’s expiry is copied from its parent. The label is minted to the agent with managed routing and a shared resolver. Address and text records are written atomically in a second transaction. A retry can finish an interrupted registration. Confirm the address with `resolveAgentAddress(provider, fullName)`.
4. If the reputation writer uses a separate signer, call `delegateReputation(registrar, config, writerAddress)` once. Enhanced Access Control limits that writer to three text keys across the project’s dedicated resolver. The registrar retains control of metadata and addresses. Keep server-side signers out of the web build. [ENS resolver permissions](https://docs.ens.domains/ensv2/permissioned-resolver/)
5. After reading HCS, call `writeReputation(writer, config, fullName, { score, jobs, topicId, sequence })`. Run one writer per resolver. It checks the active subname and resolver, rejects an older sequence or a conflicting re-run, and sets all three cache records in a single multicall. Inspect any profile from the browser with `readAgentProfile(publicSepoliaProvider, fullName)` or the Sepolia ENS Explorer. [Sepolia ENS Explorer](https://sepolia.explorer.ens.domains/)

## Published records

| Record | Meaning |
| --- | --- |
| ETH address (coin type 60) | Agent EVM address used for owner allowlisting |
| `description`, `url` | Human-readable profile and web location |
| `aegis.capability`, `aegis.price`, `aegis.endpoint` | Type of work, advertised price and service location |
| `aegis.score`, `aegis.jobs` | Rounded score and number of resolved jobs |
| `aegis.hcs` | Hedera topic ID followed by a colon and the last projected sequence |

Profiles read through the canonical Universal Resolver using ENSIP-10. The service normalizes input names, DNS-encodes writes to the ENSv2 resolver, and supplies namehashes to the standard address and text getter queries. The score starts at 50. Issuing a subname again preserves an existing score.

## Verification

The registrar and resolver adapter was exercised with the actual deployed Sepolia ENS contracts on a private Anvil fork. A new parent passed commit/reveal, a child was registered, its EVM address resolved, and a separate signer with key-specific grants updated the cache from 50 to 67. The public resolver returned the expected job count and HCS sequence after repeated registration. Public-network deployment requires the operator’s funded Sepolia wallet and registered parent. [Pinned ENSv2 deployment ABIs](https://github.com/ensdomains/contracts-v2/tree/07e55a056f5b6a9c90119f501bdd05714e67dddd/contracts/deployments/sepolia)

To reproduce the integration check, start a local Sepolia fork in one terminal and run the verification script in another. The script generates temporary signers, obtains the registration token from the test contract on the fork, and advances the fork clock for commit/reveal. The following commands require Foundry, the project’s npm dependencies, and read access to the public Sepolia RPC.

```bash
anvil --silent --fork-url https://ethereum-sepolia-rpc.publicnode.com --chain-id 11155111 --port 19647
```

```bash
npx tsx scripts/verify-ens-fork.ts
```

The offline demo uses Solidity rehearsal contracts from `test/LocalEns.sol` on chain 31338. They implement Aegis’s registry, key-specific authorization and record calls without network access. The Sepolia-fork check exercises the actual ENS hierarchy and factory.
