import { type Signer } from "ethers";
import { delegateReputation, registerAgent } from "../services/ens";
import type { Deployment } from "../services/model";
import { save } from "../services/chain";

export async function registerFleet(
  d: Deployment,
  registrar: Signer,
  writer: string,
  site: string,
  dir: string,
  descriptorSite = site,
) {
  for (const label of ["buyer", "honest", "rogue"] as const) {
    const name = label + "." + d.parent;
    const endpoint = new URL(
      "agents/" + label + ".json",
      descriptorSite.endsWith("/") ? descriptorSite : descriptorSite + "/",
    ).href;
    const capability =
      label === "buyer"
        ? "Procure bonded reports"
        : "Hedera net HBAR transfer report";
    const price = label === "buyer" ? "0 HBAR" : "5 HBAR";
    await registerAgent(registrar, d.ens, {
      label,
      address: d[label],
      capability,
      price,
      endpoint,
      description:
        label === "buyer"
          ? "Purchases reports subject to an owner policy."
          : "Produces a bonded report for a fixed Hedera account and time window.",
      url: new URL("?agent=" + name, site).href,
    });
    save(dir + "/agents/" + label + ".json", {
      name,
      address: d[label],
      capability,
      price,
      chain: d.market.chain,
      escrow: d.market.escrow,
      criteria: "hedera-net-hbar/v1",
      settlement: "native",
      bondBps: 2000,
      endpoint,
    });
  }
  if ((await registrar.getAddress()).toLowerCase() !== writer.toLowerCase())
    await delegateReputation(registrar, d.ens, writer);
}
