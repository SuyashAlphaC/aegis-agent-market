import { type Signer } from "ethers";
import { readAgentProfile, writeReputation } from "./ens";
import { reputation, type Deployment, type Entry } from "./model";
export async function refreshProfiles(
  d: Deployment,
  signer: Signer,
  entries: Entry[],
  sequence = entries.at(-1)?.sequence ?? 0,
) {
  const profiles = [];
  for (const role of ["buyer", "honest", "rogue"] as const) {
    const name = role + "." + d.parent;
    const { score, jobs } = reputation(entries, name);
    await writeReputation(signer, d.ens, name, {
      score,
      jobs,
      topicId: d.topic,
      sequence,
    });
    const p = await readAgentProfile(
      signer.provider!,
      name,
      d.ens.universalResolver,
    );
    if (
      p.records["aegis.score"] !== String(score) ||
      p.records["aegis.jobs"] !== String(jobs)
    )
      throw Error("ENS readback differs from audit topic");
    profiles.push({
      ...p,
      score,
      jobs,
      role: role === "buyer" ? "Buyer" : "Report worker",
    });
  }
  return profiles;
}
