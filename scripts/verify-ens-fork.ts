import assert from "node:assert/strict";
import {
  Contract,
  JsonRpcProvider,
  NonceManager,
  Wallet,
  ZeroAddress,
  ZeroHash,
  hexlify,
  randomBytes,
} from "ethers";
import {
  delegateReputation,
  ensureEnsNamespace,
  readAgentProfile,
  registerAgent,
  writeReputation,
} from "../services/ens.ts";

// All writes go to the Anvil process bound to loopback. No external credentials are used.
const provider = new JsonRpcProvider("http://127.0.0.1:19647", undefined, {
  cacheTimeout: -1,
  pollingInterval: 150,
});
try {
  const info = await provider.send("anvil_nodeInfo", []);
  assert.ok(
    info.forkConfig?.forkBlockNumber,
    "Start a local Sepolia Anvil fork; see docs/ens.md",
  );
  assert.equal((await provider.getNetwork()).chainId, 11155111n);

  const signer = new NonceManager(Wallet.createRandom().connect(provider));
  const writer = new NonceManager(Wallet.createRandom().connect(provider));
  const agent = Wallet.createRandom().address;
  const owner = await signer.getAddress();
  for (const address of [owner, await writer.getAddress()]) {
    await provider.send("anvil_setBalance", [address, "0x8ac7230489e80000"]);
  }
  const token = new Contract(
    "0x240b0316df57887dbbe58b586508b19e633a14aa",
    [
      "function mint(address,uint256)",
      "function approve(address,uint256) returns (bool)",
    ],
    signer,
  );
  const registrar = new Contract(
    "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
    [
      "function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) pure returns (bytes32)",
      "function getRegisterPrice(string,uint64,address) view returns (uint256,uint256)",
      "function MIN_COMMITMENT_AGE() view returns (uint64)",
      "function commit(bytes32)",
      "function register(string,address,bytes32,address,address,uint64,address,bytes32) returns (uint256)",
    ],
    signer,
  );
  const label = "aegis-" + hexlify(randomBytes(6)).slice(2);
  const parent = label + ".eth";
  const duration = 365n * 86400n;
  const terms = [
    label,
    owner,
    hexlify(randomBytes(32)),
    ZeroAddress,
    ZeroAddress,
    duration,
  ];
  const [base, premium] = await registrar.getRegisterPrice(
    label,
    duration,
    token.target,
  );
  const price = base + premium;
  await (await token.mint(owner, price)).wait();
  await (await token.approve(registrar.target, price)).wait();
  await (
    await registrar.commit(await registrar.makeCommitment(...terms, ZeroHash))
  ).wait();
  await provider.send("evm_increaseTime", [
    Number(await registrar.MIN_COMMITMENT_AGE()) + 1,
  ]);
  await provider.send("evm_mine", []);
  await (await registrar.register(...terms, token.target, ZeroHash)).wait();

  const config = await ensureEnsNamespace(signer, parent);
  assert.deepEqual(await ensureEnsNamespace(signer, parent), config);
  const registration = {
    label: "honest",
    address: agent,
    description: "Test transfer report",
    url: "https://example.org/profile",
    capability: "net-transfers",
    price: "1 HBAR",
    endpoint: "https://example.org/worker",
  };
  const name = registration.label + "." + parent;
  await registerAgent(signer, config, registration);
  assert.equal(
    (await readAgentProfile(provider, name)).records["aegis.score"],
    "50",
  );
  await delegateReputation(signer, config, await writer.getAddress());
  const summary = { score: 67, jobs: 1, topicId: "0.0.42", sequence: 12 };
  await writeReputation(writer, config, name, summary);
  assert.deepEqual(await writeReputation(writer, config, name, summary), []);
  await registerAgent(signer, config, registration);
  const profile = await readAgentProfile(provider, name);
  assert.equal(profile.address, agent);
  assert.equal(profile.records["aegis.score"], "67");
  assert.equal(profile.records["aegis.jobs"], "1");
  assert.equal(profile.records["aegis.hcs"], "0.0.42:12");
  console.log(
    "Sepolia fork passed parent registration, subname issuance, delegation, cache update and read-back for " +
      name,
  );
} finally {
  provider.destroy();
}
