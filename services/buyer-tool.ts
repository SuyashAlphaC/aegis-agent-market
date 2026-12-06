import {
  AgentMode,
  HederaAgentAPI,
  ToolDiscovery,
  type Plugin,
} from "@hashgraph/hedera-agent-kit";
import { Client } from "@hiero-ledger/sdk";
import { ZeroAddress, getAddress, type Signer } from "ethers";
import { z } from "zod/v3";
import { buy, type WorkerRole } from "./agents.ts";
import { validateCriteria } from "./mirror.ts";
import type { Criteria, Deployment } from "./model.ts";

export const PURCHASE_REPORT = "aegis_purchase_transfer_report";

const parameters = z
  .object({
    role: z.enum(["honest", "rogue"]),
    criteria: z
      .object({
        schema: z.literal("hedera-net-hbar/v1"),
        account: z.string(),
        start: z.string(),
        end: z.string(),
      })
      .strict(),
    price: z
      .string()
      .max(100)
      .regex(/^(0|[1-9]\d*)(\.\d+)?$/, "Expected a decimal HBAR price"),
  })
  .strict();

type BuyerContext = {
  deployment: Deployment;
  signer: Signer;
  dir: string;
  ratedWorker: WorkerRole;
  rating: number;
  gemini?: { key: string; model: string };
};
const purchaseResult = z.object({
  decision: z.object({ action: z.enum(["hire", "skip"]), reason: z.string() }),
  id: z.string().nullable(),
});

/** The model can choose a registered worker and a fixed query. Signer, addresses,
 * observed reputation, evidence storage and any Gemini credential belong to the host. */
export function buyerPlugin({
  deployment,
  signer,
  dir,
  ratedWorker,
  rating,
  gemini,
}: BuyerContext): Plugin {
  return {
    name: "aegis-buyer",
    version: "1.0.0",
    tools: () => [
      {
        method: PURCHASE_REPORT,
        name: "Purchase a Hedera transfer report",
        description:
          "Evaluate a fixed-window report and, if approved, fund it using the buyer PolicyWallet.",
        parameters,
        execute: async (_client, _context, raw: unknown) => {
          // HederaAgentAPI.run dispatches raw JSON. Validation belongs inside the tool as well.
          const { role, criteria, price } = parameters.parse(raw);
          validateCriteria(criteria);
          if (role !== ratedWorker)
            throw Error("Worker differs from the observed ENS profile");
          if (!Number.isInteger(rating) || rating < 0 || rating > 100)
            throw Error("Invalid observed reputation");
          const chain = deployment.mode === "testnet" ? 296 : 31337;
          if (
            deployment.market.chain !== chain ||
            !signer.provider ||
            (await signer.provider.getNetwork()).chainId !== BigInt(chain)
          ) {
            throw Error("Buyer signer must use the configured market chain");
          }
          if (
            getAddress(await signer.getAddress()) !==
            getAddress(deployment.buyer)
          ) {
            throw Error("Buyer tool requires the configured agent signer");
          }
          for (const address of [
            deployment.market.wallet,
            deployment.market.escrow,
            deployment[role],
            deployment.verifier,
          ]) {
            if (getAddress(address) === ZeroAddress)
              throw Error("Missing Aegis deployment address");
          }
          return buy(
            deployment,
            signer,
            role,
            criteria,
            price,
            dir,
            rating,
            gemini,
          );
        },
      },
    ],
  };
}

export async function runBuyerTool(
  deployment: Deployment,
  signer: Signer,
  role: WorkerRole,
  criteria: Criteria,
  price: string,
  dir: string,
  rating: number,
  gemini?: BuyerContext["gemini"],
): ReturnType<typeof buy> {
  const context = { mode: AgentMode.AUTONOMOUS };
  const plugin = buyerPlugin({
    deployment,
    signer,
    dir,
    ratedWorker: role,
    rating,
    gemini,
  });
  const tools = new ToolDiscovery([plugin]).getAllTools(context, {
    tools: [PURCHASE_REPORT],
  });
  // The kit dispatches an EVM tool; the signing authority stays in the capped wallet.
  const client =
    deployment.mode === "testnet"
      ? Client.forTestnet({ scheduleNetworkUpdate: false })
      : Client.forLocalNode({ scheduleNetworkUpdate: false });
  try {
    const api = new HederaAgentAPI(client, context, tools);
    const result = await api.run(PURCHASE_REPORT, { role, criteria, price });
    return purchaseResult.parse(JSON.parse(result));
  } finally {
    client.close();
  }
}
