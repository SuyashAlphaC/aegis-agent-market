import type { Provider } from "ethers";
import type { Deployment } from "./model";

export function marketEscrows(market: Deployment["market"]) {
  return market.legacyEscrow ? [market.legacyEscrow, market.escrow] : [market.escrow];
}

export function marketEscrowName(market: Deployment["market"]) {
  return market.escrowVersion === 2 ? "JobEscrowV2" : "JobEscrow";
}

// The same five-minute acceptance floor also protects the worker client on legacy escrows.
export function hasWorkWindow(deadline: bigint, chainTime: bigint) {
  return deadline - chainTime >= 300n;
}

export async function checkWorkWindow(deadline: bigint, provider: Pick<Provider, "getBlock">) {
  const head = await provider.getBlock("latest");
  if (!head) throw Error("Cannot check remaining work time against the latest block.");
  if (!hasWorkWindow(deadline, BigInt(head.timestamp)))
    throw Error("The worker needs at least five minutes remaining before posting a bond.");
}
