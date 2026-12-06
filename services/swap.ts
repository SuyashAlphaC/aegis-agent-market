import { ZeroAddress, getAddress, keccak256, type Signer } from "ethers";
import { contract, gas, mined } from "./chain";
import type { Deployment } from "./model";
export const SEPOLIA_ROUTER = "0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3";
export type Quote = {
  router: string;
  token: string;
  wallet: string;
  amount: string;
  minOut: string;
  data: string;
  validUntil: number;
  chainId: number;
};
export async function quote(
  d: Deployment,
  amount: bigint,
  key: string,
  request: typeof fetch = fetch,
): Promise<Quote> {
  if (d.swaps.chain !== 11155111 || amount <= 0n)
    throw Error("Expected a positive Sepolia native input");
  const post = async (path: string, body: unknown) => {
    const res = await request(
      "https://trade-api.gateway.uniswap.org/v1/" + path,
      {
        method: "POST",
        headers: {
          "x-api-key": key,
          "x-universal-router-version": "2.1.2",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!res.ok) throw Error("Uniswap " + path + " HTTP " + res.status);
    return res.json();
  };
  const result = await post("quote", {
    type: "EXACT_INPUT",
    amount: String(amount),
    tokenInChainId: 11155111,
    tokenOutChainId: 11155111,
    tokenIn: ZeroAddress,
    tokenOut: d.swaps.token,
    swapper: d.swaps.wallet,
    recipient: d.swaps.wallet,
    protocols: ["V4"],
    routingPreference: "BEST_PRICE",
    slippageTolerance: 0.5,
  });
  const q = result.quote;
  const wallet = getAddress(d.swaps.wallet);
  const token = getAddress(d.swaps.token);
  if (
    result.routing !== "CLASSIC" ||
    result.permitData ||
    result.permitTransaction ||
    !q ||
    Number(q.chainId) !== 11155111 ||
    q.txFailureReasons?.length ||
    (q.tradeType != null && q.tradeType !== "EXACT_INPUT") ||
    getAddress(q.input.token) !== ZeroAddress ||
    BigInt(q.input.amount) !== amount ||
    getAddress(q.output.token) !== token ||
    getAddress(q.swapper) !== wallet ||
    (q.output.recipient && getAddress(q.output.recipient) !== wallet)
  ) {
    throw Error("Unexpected Uniswap quote terms");
  }
  // The first aggregated output is the swapper's post-fee share. Older fee-free quotes
  // may omit the split; in that case use our requested 0.5% maximum slippage.
  const output = q.aggregatedOutputs?.[0];
  if (
    output &&
    (getAddress(output.recipient) !== wallet ||
      getAddress(output.token) !== token)
  ) {
    throw Error("Unexpected Uniswap quote recipient");
  }
  const quoted = BigInt(output?.amount ?? q.output.amount);
  const floor = (quoted * 995n) / 1000n;
  const guaranteed =
    output?.minAmount == null ? floor : BigInt(output.minAmount);
  if (guaranteed <= 0n || guaranteed < floor || guaranteed > quoted) {
    throw Error("Invalid Uniswap output guarantee");
  }
  const validUntil = Math.floor(Date.now() / 1000) + 300;
  const { swap } = await post("swap", { quote: q, deadline: validUntil });
  if (
    !swap ||
    getAddress(swap.to) !== getAddress(d.swaps.router) ||
    getAddress(swap.to) !== getAddress(SEPOLIA_ROUTER) ||
    (swap.from && getAddress(swap.from) !== wallet) ||
    BigInt(swap.value) !== amount ||
    Number(swap.chainId) !== 11155111 ||
    !/^0x(?:3593564c|24856bc3)(?:[a-f0-9]{2})+$/i.test(swap.data)
  ) {
    throw Error("Uniswap returned unexpected transaction");
  }
  return {
    router: d.swaps.router,
    token: d.swaps.token,
    wallet: d.swaps.wallet,
    amount: String(amount),
    minOut: String(guaranteed),
    data: swap.data,
    chainId: 11155111,
    validUntil,
  };
}
export async function swap(
  d: Deployment,
  q: Quote,
  signer: Signer,
  action: "approve" | "execute",
) {
  if (
    q.validUntil <= Date.now() / 1000 ||
    q.chainId !== d.swaps.chain ||
    getAddress(q.wallet) !== getAddress(d.swaps.wallet) ||
    getAddress(q.router) !== getAddress(d.swaps.router) ||
    getAddress(q.token) !== getAddress(d.swaps.token)
  )
    throw Error("Expired quote or mismatched deployment");
  if (
    !signer.provider ||
    (await signer.provider.getNetwork()).chainId !== BigInt(d.swaps.chain)
  ) {
    throw Error("Swap signer is connected to the wrong chain");
  }
  const w = contract("PolicyWallet", d.swaps.wallet, signer);
  const args = [q.router, q.token, BigInt(q.amount), BigInt(q.minOut)];
  if (action === "approve")
    return (await mined(w.approveSwap(...args, keccak256(q.data), gas))).hash;
  const receipt = await mined(w.trySwap(...args, q.data, gas));
  const logs = receipt.logs
    .filter((l) => l.address.toLowerCase() === q.wallet.toLowerCase())
    .map((l) => w.interface.parseLog(l));
  if (!logs.some((l) => l?.name === "SpendExecuted"))
    throw Error(
      "Swap blocked: " +
        logs.find((l) => l?.name === "SpendBlocked")?.args.reason +
        " / " +
        receipt.hash,
    );
  return receipt.hash;
}
