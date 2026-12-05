"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { LedgerPanel, type Ledger } from "./ledger";
import { useRouter } from "next/navigation";
import { RoleIcon, iconFor, roleIcons } from "./role-icons";
import { useLive } from "./live";
import Presentation, { Closing, SiteHeader, type WorkspaceView } from "./presentation";
import { Ago, Copyable, RefreshIcon, relativeTime, useNow } from "./ui";
import Reports from "./reports/reports";
import "./workspace.css";

export type PolicyDraft = {
  dailyCap: string;
  perTxMax: string;
  expiry: number;
  allowlist: string[];
};
export type WalletPolicy = PolicyDraft & {
  address: string;
  owner: string;
  spent: string;
  balance: string;
  revoked: boolean;
  symbol: string;
  agentKey?: string;
};
export type AgentProfile = {
  name: string;
  role?: string;
  address?: string;
  score?: number;
  jobs?: number;
  records?: Record<string, string>;
};
export type AuditEvent = {
  sequence: number;
  type: string;
  agent: string;
  jobId: string;
  txId: string;
  payloadHash: string;
  timestamp: string;
  detail?: string;
  verdict?: boolean;
  explorerUrl?: string;
};
export type ConsoleData = {
  network: string;
  topic: string;
  policy: WalletPolicy | null;
  events: AuditEvent[];
  auditReady: boolean;
  profiles: AgentProfile[];
};
export type ConsoleProps = {
  data: ConsoleData;
  ledger: Ledger;
  showLedger: boolean;
  deploymentStatus: string;
  onPolicy: (action: PolicyDraft | "revoke") => Promise<void>;
  onSelectProfile: (
    name: string,
  ) => Promise<AgentProfile | void> | AgentProfile | void;
  onRefresh: () => void;
  error?: string | null;
  busy?: boolean;
  initialAgent?: string;
};

type View = WorkspaceView;
/** Every console area is its own page. */
export const routes: Record<View, string> = {
  Overview: "/overview/",
  Activity: "/activity/",
  Agents: "/agents/",
  Policy: "/policy/",
  Reports: "/reports/",
};

function short(value: string) {
  return value.length > 20 ? value.slice(0, 8) + "…" + value.slice(-6) : value;
}

function eventDate(timestamp: string) {
  if (!timestamp) return null;
  const date = /^\d+(\.\d+)?$/.test(timestamp)
    ? new Date(Number(timestamp) * 1000)
    : new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function utcDate(date: Date | null, full = false) {
  if (!date) return "Unavailable";
  const iso = date.toISOString();
  return full ? iso.slice(0, 19).replace("T", " ") + " UTC" : iso.slice(11, 19);
}

function asDecimal(value: string) {
  if (!/^\d+(\.\d{1,18})?$/.test(value) || value.length > 100) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(18, "0"));
}

function percent(spent: string, cap: string) {
  const used = asDecimal(spent);
  const limit = asDecimal(cap);
  return used !== null && limit ? Number((used * BigInt(100)) / limit) : 0;
}

function safeLink(input?: string) {
  if (!input) return undefined;
  try {
    const url = new URL(input);
    return ["https:", "http:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const eventNames: Record<string, string> = {
  JOB_CREATED: "Job created",
  JOB_ACCEPTED: "Bond posted",
  DELIVERED: "Report delivered",
  REVIEW_EXPIRED: "Review expired · bond returned",
  VERDICT: "Verdict issued",
  SPEND_EXECUTED: "Spend executed",
  SPEND_BLOCKED: "Spend blocked",
};

const eventSigns: Record<string, { tone: string; sign: string }> = {
  JOB_CREATED: { tone: "info", sign: "+" },
  JOB_ACCEPTED: { tone: "info", sign: "◆" },
  DELIVERED: { tone: "info", sign: "↑" },
  REVIEW_EXPIRED: { tone: "warning", sign: "↺" },
  SPEND_EXECUTED: { tone: "neutral", sign: "→" },
};

function eventStyle(event: AuditEvent) {
  if (event.type === "SPEND_BLOCKED")
    return { title: "Spend blocked", tone: "warning", sign: "⊘" };
  if (event.type === "VERDICT" && event.verdict !== undefined) {
    return event.verdict
      ? { title: "Job verified", tone: "positive", sign: "✓" }
      : { title: "Bond slashed", tone: "negative", sign: "×" };
  }
  return {
    title: eventNames[event.type] ?? event.type,
    ...(eventSigns[event.type] ?? { tone: "neutral", sign: "·" }),
  };
}

function expiryText(seconds: number, now: number) {
  if (!seconds) return "No expiry";
  const ms = seconds * 1000;
  return ms <= now ? "Expired " + relativeTime(ms, now) : "Expires " + relativeTime(ms, now);
}

function WalletInstrument() {
  return (
    <div className="seal-art" aria-hidden="true">
      <div className="seal-grid" />
      <div className="instrument-orbit">
        {/* The Aegis mark; the outer span carries the glow so the shape's
            clip-path doesn't cut it off. */}
        <span className="orbit-mark">
          <span />
        </span>
      </div>
    </div>
  );
}

function WalletSummary({
  policy,
  open,
}: {
  policy: WalletPolicy | null;
  open: () => void;
}) {
  const used = policy ? percent(policy.spent, policy.dailyCap) : 0;
  const now = useNow() || Date.now();
  const expired = !!policy?.expiry && policy.expiry * 1000 <= now;
  const state = !policy
    ? null
    : policy.revoked
      ? { label: "Revoked", tone: "negative" }
      : expired
        ? { label: "Expired", tone: "warning" }
        : { label: "Active", tone: "positive" };
  return (
    <section className="wallet-summary" aria-labelledby="wallet-heading">
      <WalletInstrument />
      <div className="wallet-copy">
        <div className="panel-kicker">
          <span className="wallet-icon" aria-hidden="true">
            ▱
          </span>{" "}
          Policy wallet
          {state && (
            <span className={"state-chip " + state.tone}>{state.label}</span>
          )}
        </div>
        <h2 id="wallet-heading">Daily spending cap</h2>
        <div className="cap-amount">
          {policy?.dailyCap ?? "—"} <span>{policy?.symbol ?? "HBAR"}</span>
        </div>
        {/* Rendered with placeholders while loading, so the card keeps its
            height and nothing below it jumps when the data arrives. */}
        <div className="meter-group" aria-busy={!policy}>
          <div
            className={"meter" + (used >= 80 ? " hot" : "")}
            aria-label={policy ? used + "% of daily cap used" : "Usage loading"}
            role="img"
          >
            <i style={{ width: Math.min(100, used) + "%" }} />
          </div>
          <p>
            <strong>
              {policy ? policy.spent + " " + policy.symbol : "— HBAR"}
            </strong>{" "}
            spent in this window{policy && " · " + used + "% used"}
          </p>
        </div>
        <dl className="wallet-stats">
          <div>
            <dt>Per transaction</dt>
            <dd>
              {policy?.perTxMax ?? "—"} <small>{policy?.symbol ?? "HBAR"}</small>
            </dd>
          </div>
          <div>
            <dt>Balance</dt>
            <dd>
              {policy?.balance ?? "—"} <small>{policy?.symbol ?? "HBAR"}</small>
            </dd>
          </div>
          <div>
            <dt>Allowlist</dt>
            <dd>
              {policy?.allowlist.length ?? "—"}{" "}
              {policy && (
                <small>
                  {policy.allowlist.length === 1 ? "party" : "parties"}
                </small>
              )}
            </dd>
          </div>
          <div>
            <dt>Authority</dt>
            <dd
              className="wallet-expiry"
              title={
                policy?.expiry
                  ? utcDate(new Date(policy.expiry * 1000), true)
                  : undefined
              }
            >
              {policy ? expiryText(policy.expiry, now) : "—"}
            </dd>
          </div>
        </dl>
        <button className="dark-btn" onClick={open}>
          Manage policy <span aria-hidden="true">→</span>
        </button>
      </div>
    </section>
  );
}

function EventFeed({
  events,
  full,
  all,
}: {
  events: AuditEvent[];
  full: boolean;
  all: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<number | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of events) map.set(e.type, (map.get(e.type) ?? 0) + 1);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [events]);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !target?.closest("input, textarea, select, [contenteditable]")
      ) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);
  const needle = query.trim().toLowerCase();
  const matching = events.filter(
    (e) =>
      (filter === "all" || e.type === filter) &&
      (!needle ||
        [
          e.type,
          e.agent,
          e.jobId,
          e.txId,
          String(e.sequence),
          eventStyle(e).title,
          e.detail,
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle)),
  );
  const visible = full ? matching : matching.slice(0, 5);
  return (
    <section className="surface feed" aria-labelledby="feed-title">
      <div className="section-head">
        <div>
          <p className="eyebrow">Consensus log</p>
          <h2 id="feed-title">{full ? "All records" : "Recent activity"}</h2>
        </div>
        {!full && (
          <button onClick={all} className="text-btn">
            View all records
          </button>
        )}
      </div>
      {full && (
        <div className="filter-bar">
          <label className="search-field">
            Search records
            <span className="search-wrap">
              <input
                ref={search}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Agent, job, or transaction"
                aria-keyshortcuts="/"
              />
              {!query && (
                <kbd aria-hidden="true" className="kbd-hint">
                  /
                </kbd>
              )}
            </span>
          </label>
          <div className="chip-group" role="group" aria-label="Event type">
            <button
              type="button"
              className="chip"
              aria-pressed={filter === "all"}
              onClick={() => setFilter("all")}
            >
              All events <span className="chip-count">{events.length}</span>
            </button>
            {counts.map(([type, count]) => (
              <button
                type="button"
                key={type}
                className="chip"
                aria-pressed={filter === type}
                onClick={() => setFilter(filter === type ? "all" : type)}
              >
                {eventNames[type] || type}{" "}
                <span className="chip-count">{count}</span>
              </button>
            ))}
          </div>
          {(query || filter !== "all") && (
            <p className="result-count" role="status">
              {matching.length} of {events.length} records
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                Clear filters
              </button>
            </p>
          )}
        </div>
      )}
      {visible.length ? (
        <div className="event-list">
          {visible.map((e) => {
            const style = eventStyle(e),
              expanded = selected === e.sequence,
              link = safeLink(e.explorerUrl);
            return (
              <Fragment key={e.sequence}>
                <button
                  type="button"
                  className={"event-row " + (expanded ? "expanded" : "")}
                  onClick={() => setSelected(expanded ? null : e.sequence)}
                  aria-expanded={expanded}
                  aria-controls={"evidence-" + e.sequence}
                >
                  <span
                    className={"event-icon " + style.tone}
                    aria-hidden="true"
                  >
                    {style.sign}
                  </span>
                  <span className="event-primary">
                    <strong>{style.title}</strong>
                    <small>{e.agent || "Unassigned"}</small>
                  </span>
                  <span className="row-tx mono">{short(e.txId)}</span>
                  <span className="row-seq mono">#{e.sequence}</span>
                  <span
                    className="row-time"
                    title={utcDate(eventDate(e.timestamp), true)}
                  >
                    <Ago at={eventDate(e.timestamp)} />
                  </span>
                  <span className="expand-marker" aria-hidden="true">
                    {expanded ? "−" : "+"}
                  </span>
                </button>
                {expanded && (
                  <div className="event-evidence" id={"evidence-" + e.sequence}>
                    {e.detail && (
                      <ul className="payload-list" aria-label="Payload">
                        {e.detail.split(" · ").map((part, i) => {
                          const [key, ...rest] = part.split(" = ");
                          return (
                            <li key={i}>
                              <span>{key}</span>
                              <code>{rest.join(" = ")}</code>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <dl className="facts">
                      <dt>Event type</dt>
                      <dd>{e.type}</dd>
                      <dt>Consensus time</dt>
                      <dd>{utcDate(eventDate(e.timestamp), true)}</dd>
                      <dt>Job ID</dt>
                      <dd>{e.jobId || "—"}</dd>
                      <dt>Agent</dt>
                      <dd>{e.agent || "—"}</dd>
                      <dt>Transaction</dt>
                      <dd>
                        {e.txId ? (
                          <Copyable value={e.txId} label="transaction hash">
                            {link ? (
                              <a href={link} target="_blank" rel="noreferrer">
                                {e.txId}
                                <span className="ext" aria-hidden="true">
                                  ↗
                                </span>
                              </a>
                            ) : (
                              e.txId
                            )}
                          </Copyable>
                        ) : (
                          "—"
                        )}
                      </dd>
                      <dt>Payload hash</dt>
                      <dd>
                        {e.payloadHash ? (
                          <Copyable value={e.payloadHash} label="payload hash" />
                        ) : (
                          "—"
                        )}
                      </dd>
                    </dl>
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      ) : (
        <p className="empty">
          {events.length
            ? "No records match these filters."
            : "No consensus records are available."}
        </p>
      )}
    </section>
  );
}

function scoreLabel(score: number) {
  return score >= 70 ? "Trusted" : score >= 40 ? "Building trust" : "High risk";
}

function ScoreMeter({ score, wide }: { score?: number; wide?: boolean }) {
  if (score === undefined) return null;
  const tone = score >= 70 ? "positive" : score >= 40 ? "warning" : "negative";
  return (
    <span
      className={"score-meter " + tone + (wide ? " wide" : "")}
      role="img"
      aria-label={"Reputation " + score + " of 100"}
    >
      <i style={{ width: Math.max(0, Math.min(100, score)) + "%" }} />
    </span>
  );
}

function Profiles({
  profiles,
  open,
  full,
  selected,
  canResolve = true,
  requesting,
  failure,
}: {
  profiles: AgentProfile[];
  open: (name: string) => void;
  full: boolean;
  canResolve?: boolean;
  selected: AgentProfile | null;
  requesting: boolean;
  failure: string;
}) {
  const [search, setSearch] = useState("");
  const list = full ? profiles : profiles.slice(0, 4);
  return (
    <section className="surface identities" aria-labelledby="identity-title">
      <div className="section-head">
        <div>
          <p className="eyebrow">ENS identity</p>
          <h2 id="identity-title">
            {full ? "Agent directory" : "Agent profiles"}
          </h2>
        </div>
      </div>
      {full && canResolve && (
        <form
          className="lookup"
          onSubmit={(e) => {
            e.preventDefault();
            if (search.trim()) open(search.trim());
          }}
        >
          <label>
            Resolve a profile
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="agent.yourname.eth"
              required
            />
          </label>
          <button className="solid-btn" disabled={requesting}>
            Resolve
          </button>
        </form>
      )}
      {list.length ? (
        <div className="profile-list">
          {list.map((agent, i) => (
            <button
              key={agent.name}
              className="profile-row"
              onClick={() => open(agent.name)}
              aria-pressed={full && selected?.name === agent.name}
            >
              {agent.name.split(".")[0] in roleIcons ? (
                <RoleIcon name={iconFor(agent.name)} />
              ) : (
                <span className={"avatar avatar-" + (i % 3)} aria-hidden="true">
                  {agent.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="profile-name">
                <strong>{agent.name}</strong>
                <small>
                  {agent.role || "Agent"}
                  {agent.jobs !== undefined &&
                    " · " + agent.jobs + (agent.jobs === 1 ? " job" : " jobs")}
                </small>
              </span>
              <span className="score">
                {agent.score ?? "—"}
                <small>Score</small>
                <ScoreMeter score={agent.score} />
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="empty">No agent identities available.</p>
      )}
      {full && (
        <div aria-live="polite">
          {requesting && <p className="subtle">Resolving identity…</p>}
          {failure && (
            <p className="notice error" role="alert">
              {failure}
            </p>
          )}
          {selected && (
            <div className="profile-detail">
              <p className="eyebrow">Resolved profile</p>
              <h3>{selected.name}</h3>
              {selected.score !== undefined && (
                <div className="reputation">
                  <span className="reputation-score">
                    {selected.score}
                    <small>/100</small>
                  </span>
                  <ScoreMeter score={selected.score} wide />
                  <span className="reputation-label">
                    {scoreLabel(selected.score)}
                  </span>
                </div>
              )}
              <dl className="facts">
                <dt>Address</dt>
                <dd>
                  {selected.address ? (
                    <Copyable value={selected.address} label="address" />
                  ) : (
                    "Unavailable"
                  )}
                </dd>
                <dt>Reputation</dt>
                <dd>{selected.score ?? "Unavailable"}</dd>
                <dt>Jobs</dt>
                <dd>{selected.jobs ?? "Unavailable"}</dd>
                {Object.entries(selected.records ?? {}).map(([key, val]) => (
                  <Fragment key={key}>
                    <dt>{key}</dt>
                    <dd>{val || "—"}</dd>
                  </Fragment>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function localDateInput(seconds: number) {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function PolicyEditor({
  policy,
  submit,
  busy,
  profiles,
}: {
  policy: WalletPolicy;
  submit: ConsoleProps["onPolicy"];
  busy?: boolean;
  profiles: AgentProfile[];
}) {
  const initial = useMemo(
    () => ({
      cap: policy.dailyCap,
      max: policy.perTxMax,
      expiry: localDateInput(policy.expiry),
      allow: policy.allowlist.join("\n"),
    }),
    [policy],
  );
  const [cap, setCap] = useState(initial.cap),
    [max, setMax] = useState(initial.max);
  const [expiry, setExpiry] = useState(initial.expiry),
    [allow, setAllow] = useState(initial.allow);
  const [sending, setSending] = useState(false),
    [confirm, setConfirm] = useState(false),
    [feedback, setFeedback] = useState(""),
    [ok, setOk] = useState(false);
  const now = Date.now();
  const locked = sending || busy || policy.revoked;
  const dirty =
    cap !== initial.cap ||
    max !== initial.max ||
    expiry !== initial.expiry ||
    allow !== initial.allow;
  const entries = Array.from(
    new Set(
      allow
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
  const names = new Map(
    profiles
      .filter((p) => p.address)
      .map((p) => [p.address!.toLowerCase(), p.name] as const),
  );
  const daily = asDecimal(cap),
    single = asDecimal(max);
  const limitError =
    cap && daily === null
      ? "Daily cap must be a nonnegative number."
      : max && single === null
        ? "Per-transaction limit must be a nonnegative number."
        : daily !== null && single !== null && single > daily
          ? "Per-transaction limit cannot exceed the daily cap."
          : "";
  const expiryMs = new Date(expiry).getTime();
  const expiryHint = !expiry
    ? ""
    : !Number.isFinite(expiryMs)
      ? ""
      : expiryMs <= now
        ? "This time is in the past. Choose a future expiry."
        : "Agent authority " + relativeTime(expiryMs, now).replace(/^in /, "ends in ") + ".";
  function reset() {
    setCap(initial.cap);
    setMax(initial.max);
    setExpiry(initial.expiry);
    setAllow(initial.allow);
    setFeedback("");
  }
  async function send(action: PolicyDraft | "revoke") {
    if (locked) return;
    setSending(true);
    setFeedback("");
    try {
      await submit(action);
      setOk(true);
      setFeedback(
        action === "revoke"
          ? "Agent authority revoked."
          : "Policy update confirmed.",
      );
      setConfirm(false);
    } catch (err) {
      setOk(false);
      setFeedback(
        err instanceof Error ? err.message : "The wallet action failed.",
      );
    } finally {
      setSending(false);
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    const end = Math.floor(new Date(expiry).getTime() / 1000);
    setOk(false);
    if (daily === null || single === null || single > daily) {
      setFeedback(
        "Enter nonnegative limits with a per-transaction maximum at or below the daily cap.",
      );
      return;
    }
    if (!Number.isFinite(end) || end <= Date.now() / 1000) {
      setFeedback("Choose a future expiry time.");
      return;
    }
    void send({ dailyCap: cap, perTxMax: max, expiry: end, allowlist: entries });
  }
  return (
    <div className="policy-layout">
      <section className="surface policy-form">
        <div className="section-head">
          <div>
            <p className="eyebrow">Owner controls</p>
            <h2>Spending policy</h2>
          </div>
          {dirty && !policy.revoked && (
            <span className="state-chip warning">Unsaved changes</span>
          )}
        </div>
        {policy.revoked && (
          <p className="notice error">
            This wallet’s agent key has been revoked. Its policy can no longer
            be changed.
          </p>
        )}
        <form onSubmit={save} noValidate={false}>
          <fieldset disabled={locked}>
            <div className="field-pair">
              <label>
                Daily cap ({policy.symbol})
                <input
                  value={cap}
                  onChange={(e) => setCap(e.target.value)}
                  inputMode="decimal"
                  aria-invalid={!!limitError && daily === null}
                  required
                />
              </label>
              <label>
                Per transaction ({policy.symbol})
                <input
                  value={max}
                  onChange={(e) => setMax(e.target.value)}
                  inputMode="decimal"
                  aria-invalid={!!limitError && daily !== null}
                  aria-describedby="limit-help"
                  required
                />
              </label>
            </div>
            <p
              className={"help" + (limitError ? " invalid" : "")}
              id="limit-help"
            >
              {limitError ||
                (daily && single !== null
                  ? "A single payment can use up to " +
                    Number((single * 1000n) / daily) / 10 +
                    "% of the daily cap."
                  : "The agent can never spend more than the daily cap in 24 hours.")}
            </p>
            <label>
              Expiry (local time)
              <input
                type="datetime-local"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                aria-describedby="expiry-help"
                required
              />
            </label>
            <p
              className={
                "help" + (expiryHint.startsWith("This time") ? " invalid" : "")
              }
              id="expiry-help"
            >
              {expiryHint || "After this time the agent can no longer spend."}
            </p>
            <label>
              Counterparty allowlist
              <textarea
                rows={5}
                value={allow}
                onChange={(e) => setAllow(e.target.value)}
                aria-describedby="allow-help"
                spellCheck={false}
              />
            </label>
            <p className="help" id="allow-help">
              Enter one address or ENS name per line. Names resolve when you
              save.
            </p>
            {entries.length > 0 && (
              <ul className="allow-preview" aria-label="Allowlist preview">
                {entries.map((entry) => {
                  const known = names.get(entry.toLowerCase());
                  const ens = !entry.startsWith("0x");
                  return (
                    <li key={entry} title={entry}>
                      <span
                        className={"allow-dot" + (known || ens ? " named" : "")}
                        aria-hidden="true"
                      />
                      {known ? (
                        <>
                          <strong>{known}</strong>
                          <small>{short(entry)}</small>
                        </>
                      ) : ens ? (
                        <strong>{entry}</strong>
                      ) : (
                        <span className="mono">{short(entry)}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {!policy.revoked && (
              <div className="form-actions">
                <button className="solid-btn" disabled={!!limitError}>
                  Save policy
                </button>
                {dirty && (
                  <button type="button" className="text-btn" onClick={reset}>
                    Discard changes
                  </button>
                )}
              </div>
            )}
          </fieldset>
        </form>
        <p
          role="status"
          className={
            "form-feedback" + (feedback ? (ok ? " success" : " failure") : "")
          }
        >
          {feedback || (sending ? "Waiting for wallet confirmation…" : "")}
        </p>
      </section>
      <section className="surface wallet-details">
        <p className="eyebrow">Wallet details</p>
        <h2>Agent authority</h2>
        <dl className="facts">
          <dt>Wallet</dt>
          <dd>
            <Copyable value={policy.address} label="wallet address" />
          </dd>
          <dt>Owner</dt>
          <dd>
            <Copyable value={policy.owner} label="owner address" />
          </dd>
          {policy.agentKey && (
            <>
              <dt>Agent key</dt>
              <dd>
                <Copyable value={policy.agentKey} label="agent key" />
              </dd>
            </>
          )}
          <dt>Balance</dt>
          <dd>
            {policy.balance} {policy.symbol}
          </dd>
          <dt>Spent today</dt>
          <dd>
            {policy.spent} / {policy.dailyCap} {policy.symbol}
          </dd>
          <dt>Expiry</dt>
          <dd>{expiryText(policy.expiry, now)}</dd>
          <dt>Revoked</dt>
          <dd>{policy.revoked ? "Yes" : "No"}</dd>
        </dl>
        {!policy.revoked && (
          <div className="revoke">
            <p className="eyebrow danger-eyebrow">Danger zone</p>
            {confirm ? (
              <>
                <p>
                  Revocation <strong>permanently</strong> disables this
                  wallet’s agent key. This cannot be undone.
                </p>
                <button
                  className="danger-btn solid"
                  disabled={locked}
                  onClick={() => void send("revoke")}
                >
                  Confirm revocation
                </button>
                <button
                  className="text-btn"
                  onClick={() => setConfirm(false)}
                  disabled={locked}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <p>Stop this agent from spending, immediately and for good.</p>
                <button
                  className="danger-btn"
                  disabled={locked}
                  onClick={() => setConfirm(true)}
                >
                  Revoke agent
                </button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

const sectionInfo: Record<View, { kicker: string; title: string; text: string }> = {
  Overview: {
    kicker: "Agent commerce console",
    title: "Operations overview",
    text: "Live spending limits and audit outcomes for the Aegis policy wallet.",
  },
  Activity: {
    kicker: "Audit trail",
    title: "Audit activity",
    text: "Every job, bond, verdict and spend, confirmed against its on-chain receipt.",
  },
  Agents: {
    kicker: "Reputation",
    title: "Agent identities",
    text: "Portable agent reputations, resolved from ENS text records.",
  },
  Policy: {
    kicker: "Policy wallet",
    title: "Wallet policy",
    text: "Change what the agent may spend, until when, and with whom.",
  },
  Reports: {
    kicker: "Paid reports",
    title: "Account reports",
    text: "Buy a verified report on how much HBAR entered or left an account.",
  },
};

function PageHead({ view, children }: { view: View; children?: React.ReactNode }) {
  const info = sectionInfo[view];
  return (
    <div className="titlebar">
      <div>
        <p className="eyebrow title-kicker">{info.kicker}</p>
        <h1 className="section-title" id="page-title">
          {info.title}
        </h1>
        <p className="section-lede">{info.text}</p>
      </div>
      {children}
    </div>
  );
}

/** Live/synced indicator and manual refresh, shown on every data page. */
function LiveStatus({ live }: { live: ConsoleProps }) {
  const [synced, setSynced] = useState<number | null>(null);
  useEffect(() => {
    if (live.data.auditReady || live.data.policy) setSynced(Date.now());
  }, [live.data]);
  const ok = !live.error && !!synced;
  return (
    <div className="workspace-status source-actions">
      <span
        role="status"
        className={"live-pill" + (ok ? " live" : live.busy ? " loading" : " idle")}
      >
        <i aria-hidden="true" />
        {live.data.network === "Local rehearsal" ? "Local chain" : "Testnet"}
        <span className="live-sub">
          {live.busy ? (
            "Updating…"
          ) : synced ? (
            <Ago at={synced} prefix="Synced " />
          ) : (
            "Connecting…"
          )}
        </span>
      </span>
      <button
        type="button"
        className="refresh-btn"
        onClick={live.onRefresh}
        disabled={live.busy}
        aria-label="Refresh workspace"
      >
        <RefreshIcon spinning={live.busy} />
        {live.busy ? "Updating" : "Refresh"}
      </button>
    </div>
  );
}

function OverviewPage({ live, go }: { live: ConsoleProps; go: (v: View) => void }) {
  const { data, showLedger } = live;
  const events = useMemo(
    () => [...data.events].sort((a, b) => b.sequence - a.sequence),
    [data.events],
  );
  const blocked = events.filter((e) => e.type === "SPEND_BLOCKED").length;
  const verified = events.filter((e) => e.type === "VERDICT" && e.verdict === true).length;
  const slashed = events.filter((e) => e.type === "VERDICT" && e.verdict === false).length;
  const latest = events[0];
  const outcomeTotal = verified + blocked + slashed;
  return (
    <div className="overview-grid">
      <WalletSummary policy={data.policy} open={() => go("Policy")} />
      <section className="surface outcomes">
        <div className="section-head">
          <div>
            <p className="eyebrow">Audit summary</p>
            <h2 className="card-title">Aegis outcomes</h2>
          </div>
        </div>
        {data.auditReady && outcomeTotal > 0 ? (
          <div
            className="outcome-bar"
            role="img"
            aria-label={`${verified} verified, ${blocked} blocked, ${slashed} slashed`}
          >
            <i className="ok" style={{ flexGrow: verified }} />
            <i className="blocked" style={{ flexGrow: blocked }} />
            <i className="slashed" style={{ flexGrow: slashed }} />
          </div>
        ) : (
          // Empty track while loading keeps the card's height steady.
          !data.auditReady && <div className="outcome-bar" aria-hidden="true" />
        )}
        <dl className="outcome-list">
          <div>
            <dt>
              <i className="out-dot ok" />
              Verified jobs
            </dt>
            <dd>{data.auditReady ? verified : "—"}</dd>
          </div>
          <div>
            <dt>
              <i className="out-dot blocked" />
              Blocked spends
            </dt>
            <dd>{data.auditReady ? blocked : "—"}</dd>
          </div>
          <div>
            <dt>
              <i className="out-dot slashed" />
              Slashed bonds
            </dt>
            <dd>{data.auditReady ? slashed : "—"}</dd>
          </div>
        </dl>
        <div className="outcome-foot">
          <span>
            {latest ? (
              <Ago at={eventDate(latest.timestamp)} prefix="Last record " />
            ) : data.auditReady ? (
              "No records yet"
            ) : (
              "Last record loading…"
            )}
          </span>
          {showLedger && (
            <button type="button" className="text-btn" onClick={() => go("Activity")}>
              View network activity
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function ActivityPage({ live }: { live: ConsoleProps }) {
  const events = useMemo(
    () => [...live.data.events].sort((a, b) => b.sequence - a.sequence),
    [live.data.events],
  );
  return (
    <>
      <EventFeed events={events} full all={() => undefined} />
      {live.showLedger && <LedgerPanel ledger={live.ledger} full open={() => undefined} />}
    </>
  );
}

function AgentsPage({ live }: { live: ConsoleProps }) {
  const { data, onSelectProfile } = live;
  const [profile, setProfile] = useState<AgentProfile | null>(null);
  const [requesting, setRequesting] = useState(false),
    [failure, setFailure] = useState("");
  const request = useRef(0);
  const deepLink = useRef("");
  async function select(name: string) {
    const lookup = ++request.current;
    setProfile(
      data.profiles.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? null,
    );
    setFailure("");
    setRequesting(true);
    try {
      const result = await onSelectProfile(name);
      if (lookup === request.current && result) setProfile(result);
    } catch (err) {
      if (lookup === request.current)
        setFailure(err instanceof Error ? err.message : "Profile lookup failed.");
    } finally {
      if (lookup === request.current) setRequesting(false);
    }
  }
  // Deep link: /agents/?agent=name resolves that profile once the deployment is known.
  useEffect(() => {
    const agent = new URLSearchParams(window.location.search).get("agent")?.trim();
    if (agent && data.topic && deepLink.current !== agent) {
      deepLink.current = agent;
      void select(agent);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.topic, data.profiles]);
  return (
    <Profiles
      profiles={data.profiles}
      full
      canResolve={!!data.topic}
      selected={profile}
      open={select}
      requesting={requesting}
      failure={failure}
    />
  );
}

function PolicyPage({ live }: { live: ConsoleProps }) {
  const { data } = live;
  return data.policy ? (
    <PolicyEditor
      key={[
        data.policy.address,
        data.policy.dailyCap,
        data.policy.perTxMax,
        data.policy.expiry,
        data.policy.allowlist.join(","),
        data.policy.revoked,
      ].join("|")}
      policy={data.policy}
      submit={live.onPolicy}
      busy={live.busy}
      profiles={data.profiles}
    />
  ) : (
    <p className="notice">No wallet policy is available.</p>
  );
}

/** Old single-page links (#activity, ?agent=, ?mode=) now open their page. */
function legacyRoute(): string | null {
  const url = new URL(window.location.href);
  const hash = url.hash.slice(1);
  const byHash: Record<string, View> = {
    console: "Overview",
    activity: "Activity",
    agents: "Agents",
    policy: "Policy",
    reports: "Reports",
  };
  if (byHash[hash]) return routes[byHash[hash]] + url.search;
  if (url.searchParams.has("agent")) return routes.Agents + url.search;
  if (url.searchParams.has("mode")) return routes.Overview + url.search;
  return null;
}

export type PageView = View | "Home";

export default function Console({ view }: { view: PageView }) {
  const live = useLive();
  const router = useRouter();
  const go = useCallback((next: View, query = "") => router.push(routes[next] + query), [router]);
  const profile = useCallback(
    (name: string) => go("Agents", "?agent=" + encodeURIComponent(name)),
    [go],
  );
  useEffect(() => {
    if (view !== "Home") return;
    const target = legacyRoute();
    if (target) router.replace(target);
  }, [view, router]);

  if (view === "Home")
    return (
      <div className="aegis home">
        <Presentation data={live.data} ledger={live.ledger} open={go} profile={profile} />
        <Closing />
      </div>
    );

  return (
    <div className="aegis page-view">
      <SiteHeader />
      <main className="workspace" id="main">
        <section className="ws-section" aria-labelledby="page-title">
          <PageHead view={view}>{view !== "Reports" && <LiveStatus live={live} />}</PageHead>
          {view !== "Reports" && live.error && (
            <p role="alert" className="notice error">
              {live.error}
            </p>
          )}
          {view !== "Reports" && live.deploymentStatus && (
            <p className="notice">{live.deploymentStatus}</p>
          )}
          {view === "Overview" && <OverviewPage live={live} go={go} />}
          {view === "Activity" && <ActivityPage live={live} />}
          {view === "Agents" && <AgentsPage live={live} />}
          {view === "Policy" && <PolicyPage live={live} />}
          {view === "Reports" && <Reports embedded />}
        </section>
      </main>
    </div>
  );
}
