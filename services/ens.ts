import {
  Contract,
  Interface,
  ZeroAddress,
  dnsEncode,
  ensNormalize,
  getAddress,
  id,
  namehash,
  type Provider,
  type Signer,
  type TransactionResponse,
} from "ethers";

// Sepolia ENSv2 deployment and ABIs are linked in docs/ens.md.
const SEPOLIA = {
  chainId: 11155111n,
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  factory: "0xda70306c98e97ece36f997a21368e53298572991",
  registryImpl: "0x9bd8a88719068d09ecee662f36c0e3856708366a",
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  universalResolver: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
};

const registryAbi = [
  "function getState(uint256) view returns ((uint8 status,uint64 expiry,address latestOwner,uint256 tokenId,uint256 resource))",
  "function getSubregistry(string) view returns (address)",
  "function getResolver(string) view returns (address)",
  "function getParent() view returns (address parent,string label)",
  "function setParent(address,string)",
  "function setSubregistry(uint256,address)",
  "function register(string,address,address,address,uint256,uint64) returns (uint256)",
  "function hasRootRoles(uint256,address) view returns (bool)",
];
const universalAbi = [
  "function resolve(bytes name,bytes data) view returns (bytes result,address resolver)",
  "function findResolver(bytes name) view returns (address resolver,bytes32 node,uint256 offset)",
];
const resolverInterface = new Interface([
  "function setAddress(bytes name,uint256 coinType,bytes addressBytes)",
  "function setText(bytes name,string key,string value)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function grantSetterRoles(bytes setter,address account) returns (bool)",
  "function hasRoles(uint256 resource,uint256 roles,address account) view returns (bool)",
]);
const readInterface = new Interface([
  "function addr(bytes32 node) view returns (address)",
  "function text(bytes32 node,string key) view returns (string)",
]);

export type EnsConfig = {
  parent: string;
  registry: string;
  resolver: string;
  universalResolver?: string;
  ethRegistry?: string;
};
export type AgentRegistration = {
  label: string;
  address: string;
  description: string;
  url: string;
  capability: string;
  price: string;
  endpoint: string;
};
export type ReputationCache = {
  score: number;
  jobs: number;
  topicId: string;
  sequence: bigint | number | string;
};
const staticKeys = [
  "description",
  "url",
  "aegis.capability",
  "aegis.price",
  "aegis.endpoint",
];
const cacheKeys = ["aegis.score", "aegis.jobs", "aegis.hcs"];

function parentLabel(parent: string) {
  const labels = ensNormalize(parent).split(".");
  if (labels.length !== 2 || labels[1] !== "eth")
    throw new Error("Use an owned second-level .eth name on Sepolia");
  return labels[0];
}

async function onSepolia(provider: Provider | null) {
  if (!provider || (await provider.getNetwork()).chainId !== SEPOLIA.chainId) {
    throw new Error("ENS requires an Ethereum Sepolia RPC (chain 11155111)");
  }
  return provider;
}

async function ensNetwork(
  provider: Provider | null,
  universal: string | undefined,
) {
  if (
    provider &&
    universal &&
    getAddress(universal) !== getAddress(SEPOLIA.universalResolver) &&
    (await provider.getNetwork()).chainId === 31338n
  )
    return provider;
  return onSepolia(provider);
}

async function parentRegistry(provider: Provider, config: EnsConfig) {
  if ((await provider.getNetwork()).chainId === 31338n) {
    if (!config.ethRegistry)
      throw new Error(
        "Local rehearsal requires an explicit ENS parent registry",
      );
    return getAddress(config.ethRegistry);
  }
  return SEPOLIA.ethRegistry;
}

async function mined(tx: Promise<TransactionResponse>) {
  const receipt = await (await tx).wait();
  if (!receipt || receipt.status !== 1)
    throw new Error("ENS transaction was not confirmed");
  return receipt.hash;
}

export async function readEnsParent(provider: Provider, parent: string) {
  await onSepolia(provider);
  const label = parentLabel(parent);
  const eth = new Contract(SEPOLIA.ethRegistry, registryAbi, provider);
  const state = await eth.getState(id(label));
  return {
    label,
    active: state.status === 2n,
    owner: getAddress(state.latestOwner),
  };
}

/** Set up a managed subtree under a Sepolia name already owned by the registrar. */
export async function ensureEnsNamespace(
  signer: Signer,
  parent: string,
): Promise<EnsConfig> {
  const provider = await onSepolia(signer.provider);
  const owner = getAddress(await signer.getAddress());
  const state = await readEnsParent(provider, parent);
  const label = state.label;
  parent = label + ".eth";
  const eth = new Contract(SEPOLIA.ethRegistry, registryAbi, signer);
  if (!state.active || state.owner !== owner)
    throw new Error(
      "Registrar must own the active Sepolia ENSv2 parent " + parent,
    );
  const factory = new Contract(
    SEPOLIA.factory,
    [
      "function deployProxy(address,uint256,bytes) returns (address)",
      "function predictProxyAddress(address,uint256) view returns (address)",
      "function verifyContract(address) view returns (address)",
    ],
    signer,
  );

  async function ensureProxy(
    kind: string,
    implementation: string,
    initializer: string,
    args: unknown[],
  ) {
    const salt = id("Aegis/" + kind + "/" + parent);
    const address: string = await factory.predictProxyAddress(owner, salt);
    if ((await provider.getCode(address)) === "0x") {
      const data = new Interface([initializer]).encodeFunctionData(
        "initialize",
        args,
      );
      await mined(factory.deployProxy(implementation, salt, data));
    }
    if (
      getAddress(await factory.verifyContract(address)) !==
      getAddress(implementation)
    ) {
      throw new Error("Unexpected " + kind + " implementation at " + address);
    }
    return address;
  }

  let registry: string = await eth.getSubregistry(label);
  if (registry === ZeroAddress) {
    // New registry only needs registration, canonical parent, and renewal roles.
    const roles = 1n | (1n << 8n) | (1n << 16n);
    registry = await ensureProxy(
      "registry",
      SEPOLIA.registryImpl,
      "function initialize((address,uint256)[])",
      [[[owner, roles]]],
    );
    const child = new Contract(registry, registryAbi, signer);
    const link = await child.getParent();
    if (link.parent === ZeroAddress)
      await mined(child.setParent(SEPOLIA.ethRegistry, label));
    else if (
      getAddress(link.parent) !== getAddress(SEPOLIA.ethRegistry) ||
      link.label !== label
    ) {
      throw new Error("Registry already points to a different parent");
    }
    await mined(eth.setSubregistry(id(label), registry));
  }
  if (
    !(await new Contract(registry, registryAbi, signer).hasRootRoles(1n, owner))
  ) {
    throw new Error(
      "Grant the registrar ROLE_REGISTRAR in the existing subregistry " +
        registry,
    );
  }
  // Grant the owner address and text writes, plus permission to delegate specific text keys.
  const textRole = 1n << 4n;
  const resolverRoles = 1n | textRole | (textRole << 128n);
  const resolver = await ensureProxy(
    "resolver",
    SEPOLIA.resolverImpl,
    "function initialize((address,uint256)[],bytes[])",
    [[[owner, resolverRoles]], []],
  );
  return {
    parent,
    registry,
    resolver,
    universalResolver: SEPOLIA.universalResolver,
  };
}

async function readRecord(
  provider: Provider,
  universalResolver: string,
  name: string,
  key?: string,
): Promise<string> {
  const node = namehash(name);
  const method = key === undefined ? "addr" : "text";
  const data = readInterface.encodeFunctionData(
    method,
    key === undefined ? [node] : [node, key],
  );
  const universal = new Contract(universalResolver, universalAbi, provider);
  const [encoded] = await universal.resolve(dnsEncode(name), data, {
    enableCcipRead: true,
  });
  return readInterface.decodeFunctionResult(method, encoded)[0];
}

export async function resolveAgentAddress(
  provider: Provider,
  name: string,
  universalResolver = SEPOLIA.universalResolver,
) {
  await ensNetwork(provider, universalResolver);
  const address = getAddress(
    await readRecord(provider, universalResolver, ensNormalize(name)),
  );
  if (address === ZeroAddress)
    throw new Error("No address published for " + name);
  return address;
}

export async function readAgentProfile(
  provider: Provider,
  name: string,
  universalResolver = SEPOLIA.universalResolver,
) {
  name = ensNormalize(name);
  const [address, records] = await Promise.all([
    resolveAgentAddress(provider, name, universalResolver),
    Promise.all(
      [...staticKeys, ...cacheKeys].map(async (key) => [
        key,
        await readRecord(provider, universalResolver, name, key),
      ]),
    ),
  ]);
  return {
    name,
    address,
    records: Object.fromEntries(records) as Record<string, string>,
  };
}

function setText(name: string, key: string, value: string) {
  return resolverInterface.encodeFunctionData("setText", [
    dnsEncode(name),
    key,
    value,
  ]);
}

async function checkRouting(
  provider: Provider,
  config: EnsConfig,
  name: string,
) {
  const [label, ...parent] = name.split(".");
  if (parent.join(".") !== ensNormalize(config.parent))
    throw new Error("Name outside the configured ENS subtree");
  const eth = new Contract(
    await parentRegistry(provider, config),
    registryAbi,
    provider,
  );
  const subregistry = await eth.getSubregistry(parentLabel(config.parent));
  if (getAddress(subregistry) !== getAddress(config.registry))
    throw new Error("Configured registry is detached from " + config.parent);
  const child = new Contract(config.registry, registryAbi, provider);
  const [state, pointer] = await Promise.all([
    child.getState(id(label)),
    child.getResolver(label),
  ]);
  if (
    state.status !== 2n ||
    getAddress(pointer) !== getAddress(config.resolver)
  ) {
    throw new Error(
      "Active agent name and resolver must match the configured namespace",
    );
  }
}

/** Register a child token for the agent and set its discovery records. Safe to resume after registration. */
export async function registerAgent(
  signer: Signer,
  config: EnsConfig,
  agent: AgentRegistration,
): Promise<string[]> {
  const provider = await ensNetwork(signer.provider, config.universalResolver);
  const label = ensNormalize(agent.label);
  if (label.includes("."))
    throw new Error("Agent label must have a single component");
  const address = getAddress(agent.address);
  if (address === ZeroAddress)
    throw new Error("Agent requires a nonzero address");
  const name = label + "." + ensNormalize(config.parent);
  const registry = new Contract(config.registry, registryAbi, signer);
  const eth = new Contract(
    await parentRegistry(provider, config),
    registryAbi,
    signer,
  );
  const parent = parentLabel(config.parent);
  if (
    getAddress(await eth.getSubregistry(parent)) !== getAddress(config.registry)
  )
    throw new Error("Detached agent registry");
  const state = await registry.getState(id(label));
  const transactions: string[] = [];
  if (state.status === 0n) {
    const root = await eth.getState(id(parent));
    // The agent owns its identity token. The registrar controls routing for the demo.
    transactions.push(
      await mined(
        registry.register(
          label,
          address,
          ZeroAddress,
          config.resolver,
          0n,
          root.expiry,
        ),
      ),
    );
  } else if (state.status !== 2n || getAddress(state.latestOwner) !== address) {
    throw new Error(
      "Agent label already reserved or owned by another account: " + name,
    );
  }
  await checkRouting(provider, config, name);
  const resolver = new Contract(config.resolver, resolverInterface, signer);
  const calls = [
    resolverInterface.encodeFunctionData("setAddress", [
      dnsEncode(name),
      60n,
      address,
    ]),
  ];
  const fields = [
    agent.description,
    agent.url,
    agent.capability,
    agent.price,
    agent.endpoint,
  ];
  staticKeys.forEach((key, index) =>
    calls.push(setText(name, key, fields[index])),
  );
  // A retry must retain reputation that was already written from HCS.
  const universal = config.universalResolver ?? SEPOLIA.universalResolver;
  if ((await readRecord(provider, universal, name, "aegis.score")) === "") {
    calls.push(
      setText(name, "aegis.score", "50"),
      setText(name, "aegis.jobs", "0"),
    );
  }
  transactions.push(await mined(resolver.multicall(calls)));
  if ((await resolveAgentAddress(provider, name, universal)) !== address)
    throw new Error("ENS address read-back mismatch for " + name);
  return transactions;
}

/** Optional split-key operation. The writer can update only these three text keys on this resolver. */
export async function delegateReputation(
  signer: Signer,
  config: EnsConfig,
  writer: string,
): Promise<string[]> {
  await ensNetwork(signer.provider, config.universalResolver);
  const resolver = new Contract(config.resolver, resolverInterface, signer);
  const account = getAddress(writer);
  if (account === ZeroAddress)
    throw new Error("Writer requires a nonzero address");
  const calls: string[] = [];
  for (const key of cacheKeys) {
    if (!(await resolver.hasRoles(id(key), 1n << 4n, account))) {
      const setter = resolverInterface.encodeFunctionData("setText", [
        "0x",
        key,
        "",
      ]);
      calls.push(
        resolverInterface.encodeFunctionData("grantSetterRoles", [
          setter,
          account,
        ]),
      );
    }
  }
  return calls.length ? [await mined(resolver.multicall(calls))] : [];
}

/** A single sequential writer mirrors the HCS projection. One transaction updates all three records. */
export async function writeReputation(
  signer: Signer,
  config: EnsConfig,
  name: string,
  cache: ReputationCache,
): Promise<string[]> {
  const provider = await ensNetwork(signer.provider, config.universalResolver);
  name = ensNormalize(name);
  const { score, jobs, topicId } = cache;
  const sequence = BigInt(cache.sequence);
  if (
    !Number.isInteger(score) ||
    score < 0 ||
    score > 100 ||
    !Number.isSafeInteger(jobs) ||
    jobs < 0 ||
    !/^\d+\.\d+\.\d+$/.test(topicId) ||
    sequence < 0n
  )
    throw new Error("Invalid HCS reputation projection");
  await checkRouting(provider, config, name);
  const cursor = topicId + ":" + sequence;
  const universal = config.universalResolver ?? SEPOLIA.universalResolver;
  const current = await readRecord(provider, universal, name, "aegis.hcs");
  if (current) {
    const [topic, previous] = current.split(":");
    if (topic !== topicId)
      throw new Error("ENS cache already references a different HCS topic");
    if (BigInt(previous) > sequence)
      throw new Error("Refusing a stale HCS projection");
    if (current === cursor) {
      const [oldScore, oldJobs] = await Promise.all(
        cacheKeys
          .slice(0, 2)
          .map((key) => readRecord(provider, universal, name, key)),
      );
      if (oldScore === String(score) && oldJobs === String(jobs)) return [];
      throw new Error("Conflicting projection for the same HCS cursor");
    }
  }
  const values = [String(score), String(jobs), cursor];
  const resolver = new Contract(config.resolver, resolverInterface, signer);
  return [
    await mined(
      resolver.multicall(
        cacheKeys.map((key, i) => setText(name, key, values[i])),
      ),
    ),
  ];
}
