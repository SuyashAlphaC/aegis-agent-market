import { pathToFileURL } from 'node:url';
import { registrationMetadata } from '../services/registration-metadata.mjs';
import { Contract, Interface, JsonRpcProvider, isError } from 'ethers';

const chainId = 296;
const identityRegistry = '0x8004A818BFB912233c491871b3d84c89A494BD9e';
const mirrorNode = 'https://testnet.mirrornode.hedera.com';
const registrationType = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';
const registryRef = `eip155:${chainId}:${identityRegistry}`;
const registryAbi = [
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
  'event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
];
const registryInterface = new Interface(registryAbi);

// Without date arguments, walk the registry from newest to oldest. Optional
// UTC bounds allow repeatable searches without knowing the registration day.
function midnight(day) {
  const seconds = Date.parse(`${day}T00:00:00Z`) / 1000;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(seconds) ||
      new Date(seconds * 1000).toISOString().slice(0, 10) !== day)
    throw Error('Use UTC dates in YYYY-MM-DD format.');
  return seconds;
}
export async function* registryEvents(through, from, request = fetch) {
  const end = through ? midnight(through) + 86_400 : undefined;
  const start = from ? midnight(from) : undefined;
  if (start !== undefined && (end === undefined || start >= end)) throw Error('Invalid UTC search range.');
  const path = `/api/v1/contracts/${identityRegistry}/results/logs`;
  let page = new URL(path, mirrorNode);
  page.searchParams.set('limit', '100');
  page.searchParams.set('order', 'desc');
  if (start !== undefined) page.searchParams.append('timestamp', `gte:${start}`);
  if (end !== undefined) page.searchParams.append('timestamp', `lt:${end}`);
  const visited = new Set();
  while (page) {
    if (page.origin !== mirrorNode || page.pathname !== path || visited.has(page.href))
      throw Error('Invalid Mirror Node continuation');
    visited.add(page.href);
    const response = await request(page, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw Error(`Mirror Node returned HTTP ${response.status}`);
    const { logs, links } = await response.json();
    for (const log of logs) {
      const event = registryInterface.parseLog(log);
      if (event) yield { log, event };
    }
    page = links?.next ? new URL(links.next, mirrorNode) : null;
  }
}

async function findByCapability(capability, events, registry, provider) {
  const seen = new Map();
  let unavailable = 0;
  for await (const { log, event } of events) {
    const [agentId, uri] = event.args;
    // A registration can emit both events with the same URI.
    const uris = seen.get(agentId) ?? new Set();
    if (uris.has(uri)) continue;
    uris.add(uri);
    seen.set(agentId, uris);
    let metadata;
    try {
      metadata = await registrationMetadata(uri);
    } catch {
      unavailable++;
      continue;
    }
    if (metadata?.type !== registrationType || metadata.active !== true ||
        metadata.aegis?.capability !== capability ||
        !Array.isArray(metadata.registrations) || !Array.isArray(metadata.services)) continue;
    const self = metadata.registrations.find(
      (entry) => String(entry?.agentId) === String(agentId) &&
        typeof entry?.agentRegistry === 'string' &&
        entry.agentRegistry.toLowerCase() === registryRef.toLowerCase(),
    );
    const checkout = metadata.services.find((service) => service?.name === 'web')?.endpoint;
    if (!self || typeof checkout !== 'string' || !URL.canParse(checkout) ||
        new URL(checkout).protocol !== 'https:') continue;
    let owner;
    try {
      const blockTag = await provider.getBlockNumber();
      if (await registry.tokenURI(agentId, { blockTag }) !== uri) continue;
      owner = await registry.ownerOf(agentId, { blockTag });
    } catch (error) {
      if (isError(error, 'CALL_EXCEPTION')) continue;
      throw error;
    }

    const id = agentId.toString();
    return {
      name: metadata.name,
      capability,
      agentId: id,
      registry: registryRef,
      owner,
      checkout,
      priceTinybar: metadata.aegis.priceTinybar,
      ledgerTopic: metadata.aegis.ledgerTopic,
      registryEvent: `https://hashscan.io/testnet/transaction/${log.timestamp}`,
      directoryProfile: `https://testnet.8004scan.io/agents/hedera-testnet/${id}`,
    };
  }
  if (unavailable) console.error(`Could not read ${unavailable} registration document(s).`);
  return null;
}

async function main() {
  const [capability = 'hedera-net-hbar/v1', through, from] = process.argv.slice(2);
  const provider = new JsonRpcProvider('https://testnet.hashio.io/api', chainId, { batchMaxCount: 1 });
  try {
    const registry = new Contract(identityRegistry, registryAbi, provider);
    const agent = await findByCapability(capability, registryEvents(through, from), registry, provider);
    if (agent) console.log(JSON.stringify(agent, null, 2));
    else {
      console.error(`No active agent found for ${capability} among the Hedera Testnet registry events searched.`);
      process.exitCode = 1;
    }
  } finally {
    provider.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
