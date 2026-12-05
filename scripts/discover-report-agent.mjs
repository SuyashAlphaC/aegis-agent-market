import { Contract, Interface, JsonRpcProvider } from 'ethers';

const chainId = 296;
const identityRegistry = '0x8004A818BFB912233c491871b3d84c89A494BD9e';
const mirrorNode = 'https://testnet.mirrornode.hedera.com';
const dataPrefix = 'data:application/json;base64,';
const registrationType = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';
const registryRef = `eip155:${chainId}:${identityRegistry}`;
const registryAbi = [
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
  'event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
];
const registryInterface = new Interface(registryAbi);

const [capability = 'hedera-net-hbar/v1', day = '2026-12-05'] = process.argv.slice(2);
const startSeconds = Date.parse(`${day}T00:00:00Z`) / 1000;
if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(startSeconds) ||
    new Date(startSeconds * 1000).toISOString().slice(0, 10) !== day) {
  throw new Error('Use a UTC registry event date in YYYY-MM-DD format.');
}

function decodeRegistration(uri) {
  if (!uri.startsWith(dataPrefix)) return null;
  try {
    return JSON.parse(Buffer.from(uri.slice(dataPrefix.length), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

async function* registryEvents(eventName) {
  let page = new URL(`/api/v1/contracts/${identityRegistry}/results/logs`, mirrorNode);
  page.searchParams.set('topic0', registryInterface.getEvent(eventName).topicHash);
  page.searchParams.set('limit', '100');
  page.searchParams.set('order', 'desc');
  page.searchParams.append('timestamp', `gte:${startSeconds}`);
  page.searchParams.append('timestamp', `lt:${startSeconds + 86_400}`);

  while (page) {
    const response = await fetch(page, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Mirror Node returned HTTP ${response.status}`);
    const { logs, links } = await response.json();
    yield* logs;
    page = links?.next ? new URL(links.next, mirrorNode) : null;
  }
}

const provider = new JsonRpcProvider('https://testnet.hashio.io/api', chainId, { batchMaxCount: 1 });
const registry = new Contract(identityRegistry, registryAbi, provider);

async function findByCapability() {
  for (const eventName of ['URIUpdated', 'Registered']) {
    for await (const log of registryEvents(eventName)) {
      const event = registryInterface.parseLog(log);
      const [agentId, uri] = event.args;
      const metadata = decodeRegistration(uri);
      if (metadata?.type !== registrationType || metadata.active !== true ||
          metadata.aegis?.capability !== capability ||
          !Array.isArray(metadata.registrations) || !Array.isArray(metadata.services)) continue;
      const self = metadata.registrations.find(
        (entry) => String(entry?.agentId) === String(agentId) &&
          typeof entry?.agentRegistry === 'string' &&
          entry.agentRegistry.toLowerCase() === registryRef.toLowerCase(),
      );
      const checkout = metadata.services.find((service) => service?.name === 'web')?.endpoint;
      if (!self || typeof checkout !== 'string' || !checkout.startsWith('https://') ||
          await registry.tokenURI(agentId) !== uri) continue;

      const id = agentId.toString();
      return {
        name: metadata.name,
        capability,
        agentId: id,
        registry: registryRef,
        owner: await registry.ownerOf(agentId),
        checkout,
        priceTinybar: metadata.aegis.priceTinybar,
        ledgerTopic: metadata.aegis.ledgerTopic,
        registryEvent: `https://hashscan.io/testnet/transaction/${log.timestamp}`,
        directoryProfile: `https://testnet.8004scan.io/agents/hedera-testnet/${id}`,
      };
    }
  }
  return null;
}

try {
  const agent = await findByCapability();
  if (agent) console.log(JSON.stringify(agent, null, 2));
  else {
    console.error(`No active agent found for ${capability} in Hedera Testnet registry events on ${day} UTC.`);
    process.exitCode = 1;
  }
} finally {
  provider.destroy();
}
