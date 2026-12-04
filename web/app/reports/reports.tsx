"use client";

import { BrowserProvider, JsonRpcProvider, ZeroAddress, ZeroHash, getAddress, isAddress, type Eip1193Provider, type TransactionResponse } from "ethers";
import Link from "next/link";
import { useEffect, useState } from "react";
import { computeReport, publicMirror } from "../../../services/mirror";
import { criteriaFor, deliveryDigest, formatPayment, hederaTestnet, matchesDelivery, orderTerms, relayValue, rehearsalChain, reportEscrow, reportSales, termsDigest, testnetRpc } from "../../../services/paid-reports";
import type { Criteria } from "../../../services/model";
import "./reports.css";

type Market = {
  escrow: string;
  owner: string;
  worker: string;
  verifier: string;
  price: bigint;
  cost: bigint;
  revenue: bigint;
  expense: bigint;
  withdrawable: bigint;
};
type Order = {
  id: bigint;
  customer: string;
  criteria: Criteria;
  settled: boolean;
  refund: bigint;
  bond: bigint;
  deadline: bigint;
  state: number;
  deliveryHash: string;
  result: { transactions: bigint; netTinybar: bigint } | null;
};

const labels = ["Unknown order", "Waiting for worker", "In progress", "Waiting for verification", "Verified", "Rejected", "Timed out"];
const configuredMarket = process.env.NEXT_PUBLIC_REPORT_SALES ?? "";
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

function injected() {
  const provider = (window as Window & { ethereum?: Eip1193Provider }).ethereum;
  if (!provider) throw Error("Open this page in a browser with an EVM wallet.");
  return new BrowserProvider(provider, undefined, { cacheTimeout: -1 });
}

function termsTimestamp(value: string) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time) || time < 0) throw Error("Enter a valid start and end time.");
  return BigInt(time) * 1_000_000n;
}

function message(error: unknown) {
  if (typeof error === "object" && error && "shortMessage" in error && typeof error.shortMessage === "string") return error.shortMessage;
  return error instanceof Error ? error.message : String(error);
}

export default function Reports() {
  const [chain, setChain] = useState(hederaTestnet);
  const [marketInput, setMarketInput] = useState(configuredMarket);
  const [marketAddress, setMarketAddress] = useState("");
  const [orderInput, setOrderInput] = useState("");
  const [market, setMarket] = useState<Market>();
  const [order, setOrder] = useState<Order>();
  const [actor, setActor] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");
  const [headTime, setHeadTime] = useState(0n);
  const unit = chain === hederaTestnet ? "test HBAR" : "local ETH";
  const amount = (value: bigint) => `${formatPayment(value, chain)} ${unit}`;

  async function load(address: string, id: string, network = chain) {
    if (!isAddress(address) || same(address, ZeroAddress)) throw Error("Enter a valid ReportSales contract address.");
    if (id && (!/^[1-9][0-9]*$/.test(id) || BigInt(id) >= 2n ** 256n)) throw Error("Enter a positive order ID.");
    const provider = network === rehearsalChain ? injected() : new JsonRpcProvider(testnetRpc, 296, { batchMaxCount: 1 });
    try {
      if ((await provider.getNetwork()).chainId !== network) throw Error("Select the report network in your wallet.");
      if ((await provider.getCode(address)) === "0x") throw Error("No report contract found at this address on the selected network.");
      const sales = reportSales(address, provider);
      const head = await provider.getBlock("latest");
      if (!head) throw Error("Could not read the latest block.");
      const at = { blockTag: head.number };
      const [escrowAddress, owner, worker, price, cost, revenue, expense, withdrawable] = await Promise.all([
        sales.escrow(at), sales.owner(at), sales.worker(at), sales.price(at), sales.supplierCost(at),
        sales.settledRevenue(at), sales.settledSupplierCost(at), sales.withdrawable(at),
      ]);
      const escrow = reportEscrow(escrowAddress, provider);
      const verifier: string = await escrow.trustedVerifier(at);
      let selected: Order | undefined;
      if (id) {
        const [row, job, result] = await Promise.all([sales.orders(id, at), escrow.jobs(id, at), escrow.results(id, at)]);
        if (same(row.customer, ZeroAddress)) throw Error("Order does not exist on this report contract.");
        const criteria = criteriaFor(row.account, row.start, row.end);
        if (!same(job.buyer, address) || termsDigest(criteria) !== job.criteriaHash) throw Error("Order criteria do not match the escrow commitment.");
        if (job.deliveryHash !== ZeroHash && deliveryDigest(job.criteriaHash, result.transactions, result.netTinybar) !== job.deliveryHash)
          throw Error("Stored results do not match the escrow commitment.");
        selected = {
          id: BigInt(id), customer: row.customer, criteria, settled: row.settled, refund: row.refund,
          bond: job.bond, deadline: job.deadline, state: Number(job.state), deliveryHash: job.deliveryHash,
          result: job.deliveryHash === ZeroHash ? null : { transactions: result.transactions, netTinybar: result.netTinybar },
        };
      }
      setMarketAddress(getAddress(address));
      setMarket({ escrow: escrowAddress, owner, worker, verifier, price, cost, revenue, expense, withdrawable });
      setHeadTime(BigInt(head.timestamp));
      setOrder(selected);
      const url = new URL(location.href);
      url.searchParams.set("sales", getAddress(address));
      if (id) url.searchParams.set("order", id);
      else url.searchParams.delete("order");
      history.replaceState(null, "", url);
    } finally {
      provider.destroy();
    }
  }

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try { await action(); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(""); }
  }

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const local = location.hostname === "127.0.0.1" || location.hostname === "localhost";
    const selectedChain = local && query.get("chain") === String(rehearsalChain) ? rehearsalChain : hederaTestnet;
    const address = query.get("sales") ?? configuredMarket;
    const id = query.get("order") ?? "";
    setChain(selectedChain);
    setMarketInput(address);
    setOrderInput(id);
    if (address) void run("Loading reports", () => load(address, id, selectedChain));
    // The initial URL is read after hydration. Further navigation uses the order form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function wallet() {
    const provider = injected();
    if ((await provider.getNetwork()).chainId !== chain) {
      provider.destroy();
      throw Error(`Select ${chain === hederaTestnet ? "Hedera Testnet (296)" : "the local rehearsal (31337)"} in your wallet.`);
    }
    try { return { provider, signer: await provider.getSigner() }; }
    catch (failure) { provider.destroy(); throw failure; }
  }

  function connect() {
    return run("Connecting wallet", async () => {
      const { provider, signer } = await wallet();
      try { setActor(await signer.getAddress()); }
      finally { provider.destroy(); }
    });
  }

  async function confirm(response: TransactionResponse) {
    setTxHash(response.hash);
    const receipt = await response.wait(1, 90_000);
    if (!receipt || receipt.status !== 1) throw Error("Transaction was not confirmed. Check its hash before trying again.");
    return receipt;
  }

  function purchase(data: FormData) {
    if (!market) return;
    return run("Buying report", async () => {
      const account = String(data.get("account")).trim();
      if (!/^0\.0\.[1-9]\d*$/.test(account)) throw Error("Enter a Hedera account ID in the form 0.0.123.");
      const terms = orderTerms(criteriaFor(BigInt(account.slice(4)), termsTimestamp(String(data.get("start"))), termsTimestamp(String(data.get("end")))));
      if (terms[2] + 300_000_000_000n > BigInt(Date.now()) * 1_000_000n) throw Error("Choose an end time at least five minutes in the past.");
      const { provider, signer } = await wallet();
      try {
        const buyer = await signer.getAddress();
        setActor(buyer);
        if ([market.owner, market.worker, market.verifier].some((role) => same(role, buyer))) throw Error("Use a separate customer wallet to purchase a report.");
        const sales = reportSales(marketAddress, signer);
        const receipt = await confirm(await sales.purchase(...terms, { value: relayValue(market.price, chain), chainId: chain }));
        const purchaseLog = receipt.logs.filter((log) => same(log.address, marketAddress)).map((log) => sales.interface.parseLog(log)).find((log) => log?.name === "Purchased");
        if (!purchaseLog) throw Error("Payment confirmed but the order event is missing. Check the transaction before trying again.");
        const id = String(purchaseLog.args.id);
        setOrderInput(id);
        setNotice(`Order ${id} paid. Share this page with the report operator.`);
        await load(marketAddress, id);
      } finally { provider.destroy(); }
    });
  }

  function orderAction(action: "accept" | "deliver" | "verify" | "settle" | "refund") {
    if (!market || !order) return;
    return run({ accept: "Posting worker bond", deliver: "Computing report", verify: "Checking report", settle: "Settling order", refund: "Claiming refund" }[action], async () => {
      const { provider, signer } = await wallet();
      try {
        const address = await signer.getAddress();
        if (!same(address, actor)) throw Error("Wallet account changed. Connect again before signing.");
        const sales = reportSales(marketAddress, signer);
        const escrow = reportEscrow(market.escrow, signer);
        const { id, criteria } = order;
        const options = { chainId: chain };
        let response: TransactionResponse;
        if (action === "accept") {
          response = await escrow.accept(id, { ...options, value: relayValue(order.bond, chain) });
        } else if (action === "deliver") {
          const report = await computeReport(criteria, publicMirror);
          response = await escrow.submitReport(id, report.transactions, report.netTinybar, options);
        } else if (action === "verify") {
          const report = await computeReport(criteria, publicMirror);
          const passed = matchesDelivery(criteria, report, order.deliveryHash);
          response = await escrow.resolve(id, passed, options);
          setNotice(passed ? "Result matches Mirror Node data." : "Result differs from Mirror Node data. Submitting a rejection.");
        } else if (action === "settle") {
          response = await sales.settle(id, options);
        } else {
          response = await sales.claimRefund(id, address, options);
        }
        await confirm(response);
        await load(marketAddress, String(id));
        if (action !== "verify") setNotice("Transaction confirmed.");
      } finally { provider.destroy(); }
    });
  }

  const expired = order && headTime >= order.deadline;
  const settledResult = order?.state === 4 ? order.result : null;
  const hashscan = chain === hederaTestnet ? "https://hashscan.io/testnet" : "";

  function download() {
    if (!order || !settledResult || !market) return;
    const payload = JSON.stringify({ network: String(chain), sales: marketAddress, escrow: market.escrow, order: String(order.id), criteria: order.criteria, criteriaHash: termsDigest(order.criteria), deliveryHash: order.deliveryHash, transactions: String(settledResult.transactions), netTinybar: String(settledResult.netTinybar) }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `aegis-report-${order.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <main className="paid-reports">
      <header className="reports-header">
        <Link href="/">Aegis</Link>
        <span>{chain === hederaTestnet ? "Hedera testnet" : "Local rehearsal"}</span>
        <button type="button" onClick={() => void connect()} disabled={!!busy} title={actor || undefined}>{actor ? `${actor.slice(0, 6)}…${actor.slice(-4)}` : "Connect wallet"}</button>
      </header>
      <div className="reports-intro">
        <h1>Account reports</h1>
        <p>Buy a verified report on how much HBAR entered or left an account during a specific period.</p>
      </div>
      <form className="reports-panel reports-lookup" onSubmit={(event) => {
        event.preventDefault();
        void run("Loading reports", async () => { await load(marketInput.trim(), orderInput.trim()); setTxHash(""); });
      }}>
        <label>Report contract<input value={marketInput} onChange={(event) => setMarketInput(event.target.value)} placeholder="0x…" required /></label>
        <label>Order ID<input inputMode="numeric" value={orderInput} onChange={(event) => setOrderInput(event.target.value)} placeholder="Optional" /></label>
        <button type="submit" disabled={!!busy}>Open</button>
      </form>
      <div className="reports-status" aria-live="polite">
        {busy && <p role="status">{busy}…</p>}
        {error && <p role="alert">{error}</p>}
        {!busy && notice && <p>{notice}</p>}
        {txHash && (hashscan ? <a href={`${hashscan}/transaction/${txHash}`} target="_blank" rel="noreferrer">View transaction on HashScan</a> : <p className="mono">Transaction {txHash}</p>)}
      </div>
      {market && (
        <div className="reports-grid">
          {order ? (
            <section className="reports-panel">
              <h2>Order #{String(order.id)}</h2>
              <p className="reports-state">{labels[order.state]}{order.settled && order.state !== 4 ? (order.refund > 0n ? " · Refund ready" : " · Refunded") : ""}</p>
              <dl className="reports-facts">
                <dt>Account</dt><dd>{order.criteria.account}</dd>
                <dt>Start</dt><dd>{order.criteria.start}</dd>
                <dt>End</dt><dd>{order.criteria.end}</dd>
                <dt>Buyer</dt><dd>{order.customer}</dd>
                <dt>Deadline</dt><dd>{new Date(Number(order.deadline) * 1000).toLocaleString()}</dd>
                {order.refund > 0n && <><dt>Refund</dt><dd>{amount(order.refund)}</dd></>}
              </dl>
              <div className="reports-actions">
                <button type="button" disabled={!!busy} onClick={() => void run("Refreshing order", () => load(marketAddress, String(order.id)))}>Refresh</button>
                {actor && same(actor, market.worker) && !expired && order.state === 1 && <button type="button" disabled={!!busy} onClick={() => void orderAction("accept")}>Accept and bond {amount(order.bond)}</button>}
                {actor && same(actor, market.worker) && !expired && order.state === 2 && <button type="button" disabled={!!busy} onClick={() => void orderAction("deliver")}>Compute and submit</button>}
                {actor && same(actor, market.verifier) && !expired && order.state === 3 && <button type="button" disabled={!!busy} onClick={() => void orderAction("verify")}>Verify and resolve</button>}
                {actor && !order.settled && (order.state >= 4 || expired) && <button type="button" disabled={!!busy} onClick={() => void orderAction("settle")}>Settle order</button>}
                {actor && same(actor, order.customer) && order.refund > 0n && <button type="button" disabled={!!busy} onClick={() => void orderAction("refund")}>Claim refund</button>}
              </div>
              {settledResult && (
                <div className="reports-result">
                  <h3>Verified result</h3>
                  <dl className="reports-facts">
                    <dt>Transactions</dt><dd>{String(settledResult.transactions)}</dd>
                    <dt>Net change</dt><dd>{String(settledResult.netTinybar)} tinybar</dd>
                    <dt>Delivery hash</dt><dd>{order.deliveryHash}</dd>
                  </dl>
                  <div className="reports-actions">
                    <button type="button" onClick={download}>Download proof</button>
                    <button type="button" disabled={!!busy} onClick={() => void run("Checking source data", async () => {
                      if (!matchesDelivery(order.criteria, await computeReport(order.criteria, publicMirror), order.deliveryHash)) throw Error("Current Mirror Node data differs from the result on chain.");
                      setNotice("Result matches current Mirror Node data.");
                    })}>Check source data</button>
                  </div>
                </div>
              )}
              <button className="reports-text-button" type="button" disabled={!!busy} onClick={() => void run("Opening checkout", async () => { await load(marketAddress, ""); setOrderInput(""); setTxHash(""); })}>Buy another report</button>
            </section>
          ) : (
            <form className="reports-panel reports-checkout" onSubmit={(event) => { event.preventDefault(); void purchase(new FormData(event.currentTarget)); }}>
              <h2>Buy a report</h2>
              <label>Hedera account ID<input name="account" placeholder="0.0.123" required /></label>
              <div className="reports-dates">
                <label>Start (local time)<input name="start" type="datetime-local" step="1" required /></label>
                <label>End (local time)<input name="end" type="datetime-local" step="1" required /></label>
              </div>
              <p>Choose up to one hour. End at least five minutes ago. The account and time window will be public.</p>
              <button type="submit" disabled={!!busy}>Pay {amount(market.price)}</button>
            </form>
          )}
          <aside className="reports-panel">
            <h2>Merchant ledger</h2>
            <dl className="reports-facts">
              <dt>Price per report</dt><dd>{amount(market.price)}</dd>
              <dt>Supplier cost</dt><dd>{amount(market.cost)}</dd>
              <dt>Settled revenue</dt><dd>{amount(market.revenue)}</dd>
              <dt>Settled supplier expense</dt><dd>{amount(market.expense)}</dd>
              <dt>Gross margin before fees</dt><dd>{amount(market.revenue - market.expense)}</dd>
              <dt>Available to withdraw</dt><dd>{amount(market.withdrawable)}</dd>
            </dl>
            {hashscan && <a href={`${hashscan}/contract/${marketAddress}`} target="_blank" rel="noreferrer">View merchant on HashScan</a>}
            {actor && same(actor, market.owner) && market.withdrawable > 0n && (
              <button type="button" disabled={!!busy} onClick={() => void run("Withdrawing margin", async () => {
                const { provider, signer } = await wallet();
                try {
                  const address = await signer.getAddress();
                  if (!same(address, market.owner)) throw Error("Connect the merchant owner wallet.");
                  await confirm(await reportSales(marketAddress, signer).withdraw(address, market.withdrawable, { chainId: chain }));
                  await load(marketAddress, order ? String(order.id) : "");
                  setNotice("Withdrawal confirmed.");
                } finally { provider.destroy(); }
              })}>Withdraw margin</button>
            )}
            <p>Gross margin excludes network fees.</p>
            {hashscan && <a href={`${hashscan}/contract/${marketAddress}`} target="_blank" rel="noreferrer">View merchant on HashScan</a>}
          </aside>
        </div>
      )}
    </main>
  );
}
