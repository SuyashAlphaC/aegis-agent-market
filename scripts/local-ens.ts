import {
  ContractFactory,
  ZeroAddress,
  dnsEncode,
  ensNormalize,
  type InterfaceAbi,
  type Signer,
} from "ethers";
import { readFileSync } from "node:fs";
import type { EnsConfig } from "../services/ens.ts";

export async function setupLocalEns(
  owner: Signer,
  parent: string,
): Promise<EnsConfig> {
  const provider = owner.provider;
  if (!provider || (await provider.getNetwork()).chainId !== 31338n) {
    throw new Error(
      "Rehearsal ENS fixtures require local identity chain 31338",
    );
  }
  parent = ensNormalize(parent);
  const labels = parent.split(".");
  if (labels.length !== 2 || labels[1] !== "eth")
    throw new Error("Expected a second-level .eth rehearsal parent");
  async function deploy(name: string, ...args: unknown[]) {
    const file = JSON.parse(
      readFileSync("out/LocalEns.sol/" + name + ".json", "utf8"),
    ) as {
      abi: InterfaceAbi;
      bytecode: { object: string };
    };
    const contract = await new ContractFactory(
      file.abi,
      file.bytecode.object,
      owner,
    ).deploy(...args);
    await contract.waitForDeployment();
    return contract;
  }
  const root = await deploy("RehearsalRegistry");
  const ethRegistry = await root.getAddress();
  const registry = await (await deploy("RehearsalRegistry")).getAddress();
  const resolver = await (await deploy("RehearsalResolver")).getAddress();
  const universalResolver = await (
    await deploy(
      "RehearsalUniversalResolver",
      ethRegistry,
      labels[0],
      dnsEncode(parent),
    )
  ).getAddress();
  const expiry =
    BigInt((await provider.getBlock("latest"))!.timestamp) + 365n * 86400n;
  const tx = await root.getFunction("register")(
    labels[0],
    await owner.getAddress(),
    registry,
    ZeroAddress,
    0n,
    expiry,
  );
  await tx.wait();
  return { parent, registry, resolver, universalResolver, ethRegistry };
}
