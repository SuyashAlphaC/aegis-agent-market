"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits } from "ethers";
import { isLosslessNumber, parse } from "lossless-json";
import { publicMirror } from "../../services/mirror";

export const transactionsUrl = publicMirror + "/api/v1/transactions";
export type LedgerTransaction = {
  id: string;
  timestamp: string;
  type: string;
  result: string;
  hash: string;
  fee: string;
};
export type Ledger = {
  rows: LedgerTransaction[] | null;
  error: string;
  updated: number | null;
};
export function useLedger(enabled: boolean) {
  const [ledger, setLedger] = useState<Ledger>({
    rows: null,
    error: "",
    updated: null,
  });
  const [busy, setBusy] = useState(false);
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let reading = false;
    async function update() {
      if (reading || controller.signal.aborted) return;
      reading = true;
      setBusy(true);
      try {
        const response = await fetch(transactionsUrl + "?limit=25&order=desc", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(12000),
          ]),
        });
        if (!response.ok) throw Error("Mirror Node HTTP " + response.status);
        const body = parse(await response.text()) as {
          transactions?: Record<string, unknown>[];
        };
        if (!Array.isArray(body.transactions))
          throw Error("Invalid transaction list");
        const rows = body.transactions.map((tx) => {
          const {
            transaction_id: id,
            consensus_timestamp: timestamp,
            name: type,
            result,
            transaction_hash: hash,
            charged_tx_fee,
          } = tx;
          if (
            typeof id !== "string" ||
            typeof timestamp !== "string" ||
            !/^\d+\.\d{9}$/.test(timestamp) ||
            typeof type !== "string" ||
            typeof result !== "string" ||
            typeof hash !== "string" ||
            !isLosslessNumber(charged_tx_fee) ||
            !/^\d+$/.test(charged_tx_fee.value)
          )
            throw Error("Invalid transaction from Mirror Node");
          return {
            id,
            timestamp,
            type,
            result,
            hash,
            fee: formatUnits(BigInt(charged_tx_fee.value), 8),
          };
        });
        if (!controller.signal.aborted)
          setLedger({ rows, updated: Date.now(), error: "" });
      } catch (err) {
        if (!controller.signal.aborted)
          setLedger((old) => ({
            ...old,
            error: err instanceof Error ? err.message : "Request failed",
          }));
      } finally {
        reading = false;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    const visible = () => {
      if (!document.hidden) void update();
    };
    refresh.current = update;
    void update();
    const poll = window.setInterval(visible, 15000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      clearInterval(poll);
      document.removeEventListener("visibilitychange", visible);
      refresh.current = () => {};
    };
  }, [enabled]);
  return { ledger, busy, refresh: useCallback(() => refresh.current(), []) };
}
const typeNames: Record<string, string> = {
  CONSENSUSSUBMITMESSAGE: "Consensus message",
  CONSENSUSCREATETOPIC: "Create topic",
  CONSENSUSUPDATETOPIC: "Update topic",
  CRYPTOTRANSFER: "Crypto transfer",
  CRYPTOCREATEACCOUNT: "Create account",
  CRYPTOUPDATEACCOUNT: "Update account",
  CRYPTOAPPROVEALLOWANCE: "Approve allowance",
  CONTRACTCALL: "Contract call",
  CONTRACTCREATEINSTANCE: "Create contract",
  ETHEREUMTRANSACTION: "Ethereum transaction",
  TOKENMINT: "Token mint",
  TOKENBURN: "Token burn",
  TOKENASSOCIATE: "Token associate",
  TOKENCREATION: "Token creation",
  FILEAPPEND: "File append",
  FILECREATE: "File create",
  FILEUPDATE: "File update",
  SCHEDULECREATE: "Schedule create",
  SCHEDULESIGN: "Schedule sign",
};
function typeName(type: string) {
  return (
    typeNames[type] ??
    type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ")
  );
}
function resultTone(result: string) {
  return result === "SUCCESS" ? "ok" : /FAIL|INVALID|REVERT|INSUFFICIENT/.test(result) ? "fail" : "";
}

export function LedgerPanel({
  ledger,
  full,
  open,
}: {
  ledger: Ledger;
  full: boolean;
  open: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const rows = ledger.rows
    ?.filter((t) =>
      [t.id, t.type, t.result, t.timestamp, t.hash].some((field) =>
        field.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    )
    .slice(0, full ? 25 : 5);
  return (
    <section
      className="surface network-ledger"
      aria-label="Hedera network transactions"
    >
      <div className="section-head">
        <div>
          <p className="eyebrow">Hedera testnet · Network-wide</p>
          <h2>Network transactions</h2>
        </div>
        {!full && (
          <button className="text-btn" onClick={open}>
            View network activity
          </button>
        )}
      </div>
      {ledger.updated && (
        <p className="ledger-stamp">
          Last read {new Date(ledger.updated).toISOString().slice(11, 19)} UTC ·
          Hedera Mirror Node
        </p>
      )}
      {ledger.error && (
        <p className="notice error" role="alert">
          Network feed unavailable. {ledger.error}.
          {ledger.rows && " Showing the last successful read."}
        </p>
      )}
      {full && (
        <label className="ledger-search">
          Find a transaction
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Transaction ID, type, hash, or result"
          />
        </label>
      )}
      {rows?.map((t) => (
        <details
          key={t.timestamp}
          open={selected === t.timestamp}
          onToggle={(e) => {
            if (e.currentTarget.open) setSelected(t.timestamp);
            else setSelected((old) => (old === t.timestamp ? null : old));
          }}
        >
          <summary>
            <span>
              <strong className="ledger-type" title={t.type}>
                {typeName(t.type)}
              </strong>
              <small>{t.id}</small>
            </span>
            <span className={"ledger-result " + resultTone(t.result)}>
              {t.result === "SUCCESS" ? "Success" : t.result}
            </span>
            <time>
              {new Date(Number(t.timestamp) * 1000).toISOString().slice(11, 19)}{" "}
              UTC
            </time>
          </summary>
          <dl className="facts">
            <dt>Type</dt>
            <dd>{t.type}</dd>
            <dt>Consensus timestamp</dt>
            <dd>{t.timestamp}</dd>
            <dt>Transaction fee</dt>
            <dd>{t.fee} HBAR</dd>
            <dt>Transaction hash (base64)</dt>
            <dd>{t.hash}</dd>
            <dt>Receipt</dt>
            <dd>
              <a
                target="_blank"
                rel="noreferrer"
                href={
                  "https://hashscan.io/testnet/transaction/" +
                  encodeURIComponent(t.timestamp)
                }
              >
                View on HashScan
              </a>{" "}
              ·{" "}
              <a
                target="_blank"
                rel="noreferrer"
                href={
                  transactionsUrl +
                  "?timestamp=" +
                  encodeURIComponent(t.timestamp)
                }
              >
                Mirror Node record
              </a>
            </dd>
          </dl>
        </details>
      ))}
      {!rows?.length && (
        <p className="empty">
          {ledger.rows
            ? query
              ? "No matching transactions in the latest batch."
              : "The network returned no transactions."
            : ledger.error
              ? "No transaction data available."
              : "Reading the network ledger…"}
        </p>
      )}
    </section>
  );
}
