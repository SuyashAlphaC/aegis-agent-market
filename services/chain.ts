import {
  Contract,
  ContractFactory,
  JsonRpcProvider,
  type ContractRunner,
  type Signer,
  type ContractTransactionResponse,
  type InterfaceAbi,
} from "ethers";
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
export const gas = { gasLimit: 1_500_000 };
export function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8"));
}
export function save(path: string, obj: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const pending = path + "." + process.pid + ".tmp";
  writeFileSync(pending, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
  renameSync(pending, path);
}
export function artifact(name: string) {
  const file =
    name === "PolicyWalletFactory"
      ? "PolicyWallet"
      : [
            "LocalToken",
            "LocalRouter",
            "LocalRegistry",
            "LocalResolver",
            "LocalUniversal",
          ].includes(name)
        ? "LocalInfrastructure"
        : name;
  return read<{ abi: InterfaceAbi; bytecode: { object: string } }>(
    "out/" + file + ".sol/" + name + ".json",
  );
}
export function contract(
  name: string,
  address: string,
  runner: ContractRunner,
) {
  return new Contract(address, artifact(name).abi, runner);
}
export async function deploy(name: string, signer: Signer, ...args: unknown[]) {
  const a = artifact(name);
  const factory = new ContractFactory(a.abi, a.bytecode.object, signer);
  const instance = await factory.deploy(...args, { gasLimit: 5_500_000 });
  await instance.waitForDeployment();
  return instance.getAddress();
}
export async function mined(tx: Promise<ContractTransactionResponse>) {
  const receipt = await (await tx).wait();
  if (!receipt || receipt.status !== 1)
    throw Error("Transaction did not succeed");
  return receipt;
}
export async function provider(url: string, expected: number) {
  // These are fixed RPC endpoints. Check the remote chain before using the
  // pinned network so receipt polling has no outstanding network detection on exit.
  const p = new JsonRpcProvider(url, expected, {
    cacheTimeout: -1,
    batchMaxCount: 1,
    staticNetwork: true,
  });
  p.pollingInterval = expected === 296 || expected === 11155111 ? 1500 : 350;
  if (BigInt(await p.send("eth_chainId", [])) !== BigInt(expected)) {
    p.destroy();
    throw Error("Unexpected RPC chain; expected " + expected);
  }
  return p;
}
export function required(key: string) {
  const value = process.env[key];
  if (!value) throw Error("Set " + key + " in the local project environment");
  return value;
}
