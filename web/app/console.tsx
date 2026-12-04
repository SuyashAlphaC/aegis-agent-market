"use client";

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import Presentation, { Brand, type WorkspaceView } from "./presentation";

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
  profiles: AgentProfile[];
};
export type ConsoleProps = {
  data: ConsoleData;
  source: "live" | "replay";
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
const anchors: Record<View | "Presentation", string> = {
  Overview: "console",
  Activity: "activity",
  Agents: "agents",
  Policy: "policy",
  Presentation: "presentation",
};
function locationView(): View | "Presentation" {
  if (typeof window === "undefined") return "Presentation";
  const url = new URL(window.location.href);
  const view = Object.entries(anchors).find(
    ([, v]) => "#" + v === url.hash,
  )?.[0] as View | "Presentation" | undefined;
  return (
    view ??
    (url.searchParams.has("agent")
      ? "Agents"
      : url.searchParams.has("mode")
        ? "Overview"
        : "Presentation")
  );
}
const views: View[] = ["Overview", "Activity", "Agents", "Policy"];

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
  VERDICT: "Verdict issued",
  SPEND_EXECUTED: "Spend executed",
  SPEND_BLOCKED: "Spend blocked",
};

function eventStyle(event: AuditEvent) {
  if (event.type === "SPEND_BLOCKED")
    return { title: "Spend blocked", tone: "negative", sign: "×" };
  if (event.type === "VERDICT" && event.verdict !== undefined) {
    return event.verdict
      ? { title: "Job verified", tone: "positive", sign: "✓" }
      : { title: "Bond slashed", tone: "negative", sign: "×" };
  }
  return {
    title: eventNames[event.type] ?? event.type,
    tone: "neutral",
    sign: "·",
  };
}

function WalletInstrument() {
  return (
    <div className="seal-art" aria-hidden="true">
      <div className="seal-grid" />
      <div className="instrument-orbit">
        <i />
        <img
          src={
            (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/visuals/cortex.webp"
          }
          alt=""
        />
      </div>
    </div>
  );
}

function WalletSummary({
  policy,
  open,
  source,
}: {
  policy: WalletPolicy | null;
  open: () => void;
  source: ConsoleProps["source"];
}) {
  const used = policy ? percent(policy.spent, policy.dailyCap) : 0;
  return (
    <section className="wallet-summary" aria-labelledby="wallet-heading">
      <WalletInstrument />
      <div className="wallet-copy">
        <div className="panel-kicker">
          <span className="wallet-icon" aria-hidden="true">
            ▱
          </span>{" "}
          Policy wallet
        </div>
        <h2 id="wallet-heading">Daily spending cap</h2>
        <div className="cap-amount">
          {policy?.dailyCap ?? "—"} <span>{policy?.symbol}</span>
        </div>
        {policy && (
          <div className="meter-group">
            <div
              className="meter"
              aria-label={used + "% of daily cap used"}
              role="img"
            >
              <i style={{ width: Math.min(100, used) + "%" }} />
            </div>
            <p>
              {policy.spent} {policy.symbol} spent in this window
            </p>
          </div>
        )}
        <button className="dark-btn" onClick={open}>
          {source === "replay" ? "View recorded policy" : "Manage policy"}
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
          <label>
            Search records
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Agent, job, or transaction"
            />
          </label>
          <label>
            Event type
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">All events</option>
              {Array.from(new Set(events.map((e) => e.type)))
                .sort()
                .map((type) => (
                  <option key={type} value={type}>
                    {eventNames[type] || type}
                  </option>
                ))}
            </select>
          </label>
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
                  <span className="row-time mono">
                    {utcDate(eventDate(e.timestamp))}
                  </span>
                  <span className="expand-marker" aria-hidden="true">
                    {expanded ? "−" : "+"}
                  </span>
                </button>
                {expanded && (
                  <div className="event-evidence" id={"evidence-" + e.sequence}>
                    {e.detail && <p>{e.detail}</p>}
                    <dl className="facts">
                      <dt>Event type</dt>
                      <dd>{e.type}</dd>
                      <dt>Consensus time</dt>
                      <dd>{utcDate(eventDate(e.timestamp), true)}</dd>
                      <dt>Job ID</dt>
                      <dd>{e.jobId || "—"}</dd>
                      <dt>Transaction</dt>
                      <dd>
                        {link ? (
                          <a href={link} target="_blank" rel="noreferrer">
                            {e.txId}
                          </a>
                        ) : (
                          e.txId || "—"
                        )}
                      </dd>
                      <dt>Payload hash</dt>
                      <dd>{e.payloadHash || "—"}</dd>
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

function Profiles({
  profiles,
  open,
  full,
  selected,
  requesting,
  failure,
  source,
}: {
  profiles: AgentProfile[];
  open: (name: string) => void;
  full: boolean;
  selected: AgentProfile | null;
  requesting: boolean;
  failure: string;
  source: ConsoleProps["source"];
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
      {full && source === "live" && (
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
              <span className={"avatar avatar-" + (i % 3)} aria-hidden="true">
                {["buyer", "honest", "rogue"].includes(
                  agent.name.split(".")[0],
                ) ? (
                  <img
                    alt=""
                    src={
                      (process.env.NEXT_PUBLIC_BASE_PATH ?? "") +
                      "/visuals/" +
                      agent.name.split(".")[0] +
                      ".webp"
                    }
                  />
                ) : (
                  agent.name.slice(0, 1).toUpperCase()
                )}
              </span>
              <span className="profile-name">
                <strong>{agent.name}</strong>
                <small>{agent.role || "Agent"}</small>
              </span>
              <span className="score">
                {agent.score ?? "—"}
                <small>Score</small>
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
              <p className="eyebrow">
                {source === "replay" ? "Recorded profile" : "Resolved profile"}
              </p>
              <h3>{selected.name}</h3>
              <dl className="facts">
                <dt>Address</dt>
                <dd>{selected.address || "Unavailable"}</dd>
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
  source,
  submit,
  busy,
}: {
  policy: WalletPolicy;
  source: ConsoleProps["source"];
  submit: ConsoleProps["onPolicy"];
  busy?: boolean;
}) {
  const [cap, setCap] = useState(policy.dailyCap),
    [max, setMax] = useState(policy.perTxMax);
  const [expiry, setExpiry] = useState(localDateInput(policy.expiry)),
    [allow, setAllow] = useState(policy.allowlist.join("\n"));
  const [sending, setSending] = useState(false),
    [confirm, setConfirm] = useState(false),
    [feedback, setFeedback] = useState("");
  const locked = source === "replay" || sending || busy || policy.revoked;
  async function send(action: PolicyDraft | "revoke") {
    if (locked) return;
    setSending(true);
    setFeedback("");
    try {
      await submit(action);
      setFeedback(
        action === "revoke"
          ? "Agent authority revoked."
          : "Policy update confirmed.",
      );
      setConfirm(false);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : "The wallet action failed.",
      );
    } finally {
      setSending(false);
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    const daily = asDecimal(cap),
      single = asDecimal(max),
      end = Math.floor(new Date(expiry).getTime() / 1000);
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
    const list = Array.from(
      new Set(
        allow
          .split(/[,\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
    void send({ dailyCap: cap, perTxMax: max, expiry: end, allowlist: list });
  }
  return (
    <div className="policy-layout">
      <section className="surface policy-form">
        <div className="section-head">
          <div>
            <p className="eyebrow">Owner controls</p>
            <h2>Spending policy</h2>
          </div>
        </div>
        <form onSubmit={save}>
          <fieldset disabled={locked}>
            <div className="field-pair">
              <label>
                Daily cap ({policy.symbol})
                <input
                  value={cap}
                  onChange={(e) => setCap(e.target.value)}
                  inputMode="decimal"
                  required
                />
              </label>
              <label>
                Per transaction ({policy.symbol})
                <input
                  value={max}
                  onChange={(e) => setMax(e.target.value)}
                  inputMode="decimal"
                  required
                />
              </label>
            </div>
            <label>
              Expiry (local time)
              <input
                type="datetime-local"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                required
              />
            </label>
            <label>
              Counterparty allowlist
              <textarea
                rows={5}
                value={allow}
                onChange={(e) => setAllow(e.target.value)}
                aria-describedby="allow-help"
              />
            </label>
            <p className="help" id="allow-help">
              Enter one address or ENS name per line. Names resolve when you
              save.
            </p>
            {source === "live" && !policy.revoked && (
              <button className="solid-btn">Save policy</button>
            )}
          </fieldset>
        </form>
        {source === "replay" && (
          <p className="notice">This recorded policy is read-only.</p>
        )}
        <p role="status" className="form-feedback">
          {feedback || (sending ? "Waiting for confirmation…" : "")}
        </p>
      </section>
      <section className="surface wallet-details">
        <p className="eyebrow">Wallet details</p>
        <h2>Agent authority</h2>
        <dl className="facts">
          <dt>Wallet</dt>
          <dd>{policy.address}</dd>
          <dt>Owner</dt>
          <dd>{policy.owner}</dd>
          {policy.agentKey && (
            <>
              <dt>Agent key</dt>
              <dd>{policy.agentKey}</dd>
            </>
          )}
          <dt>Balance</dt>
          <dd>
            {policy.balance} {policy.symbol}
          </dd>
          <dt>Revoked</dt>
          <dd>{policy.revoked ? "Yes" : "No"}</dd>
        </dl>
        {source === "live" && !policy.revoked && (
          <div className="revoke">
            {confirm ? (
              <>
                <p>Revocation permanently disables this wallet’s agent key.</p>
                <button
                  className="danger-btn"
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
              <button
                className="danger-btn"
                disabled={locked}
                onClick={() => setConfirm(true)}
              >
                Revoke agent
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

const viewTitles: Record<View, string> = {
  Overview: "Operations overview",
  Activity: "Audit activity",
  Agents: "Agent identities",
  Policy: "Wallet policy",
};

export default function Console({
  data,
  onPolicy,
  onSelectProfile,
  onRefresh,
  source,
  error,
  busy,
  initialAgent,
}: ConsoleProps) {
  const [view, setView] = useState<View | "Presentation">(locationView),
    [profile, setProfile] = useState<AgentProfile | null>(null);
  const [requesting, setRequesting] = useState(false),
    [failure, setFailure] = useState("");
  const request = useRef(0);
  const deepLink = useRef("");
  const events = useMemo(
    () => [...data.events].sort((a, b) => b.sequence - a.sequence),
    [data.events],
  );
  const blocked = events.filter((e) => e.type === "SPEND_BLOCKED").length;
  const verified = events.filter(
    (e) => e.type === "VERDICT" && e.verdict === true,
  ).length;
  const slashed = events.filter(
    (e) => e.type === "VERDICT" && e.verdict === false,
  ).length;
  const latest = events[0];
  async function select(name: string) {
    navigate("Agents");
    const lookup = ++request.current;
    const existing =
      data.profiles.find((p) => p.name.toLowerCase() === name.toLowerCase()) ??
      null;
    setProfile(existing);
    setFailure("");
    setRequesting(source === "live");
    if (source === "replay") {
      if (!existing) setFailure("No recorded profile for " + name + ".");
      return;
    }
    try {
      const result = await onSelectProfile(name);
      if (lookup === request.current && result) setProfile(result);
    } catch (err) {
      if (lookup === request.current)
        setFailure(
          err instanceof Error ? err.message : "Profile lookup failed.",
        );
    } finally {
      if (lookup === request.current) setRequesting(false);
    }
  }
  useEffect(() => {
    if (
      initialAgent &&
      deepLink.current !== initialAgent &&
      (!window.location.hash || window.location.hash === "#agents")
    ) {
      deepLink.current = initialAgent;
      void select(initialAgent);
    }
  }, [initialAgent, data.profiles, onSelectProfile, source]);
  useEffect(() => {
    const readRoute = () => setView(locationView());
    window.addEventListener("popstate", readRoute);
    window.addEventListener("hashchange", readRoute);
    return () => {
      window.removeEventListener("popstate", readRoute);
      window.removeEventListener("hashchange", readRoute);
    };
  }, []);
  function navigate(next: View | "Presentation") {
    setView(next);
    const url = new URL(window.location.href);
    if (url.hash !== "#" + anchors[next]) {
      url.hash = anchors[next];
      window.history.pushState(null, "", url);
    }
    window.scrollTo({ top: 0 });
  }
  if (view === "Presentation")
    return (
      <Presentation
        data={data}
        source={source}
        open={navigate}
        profile={select}
      />
    );

  return (
    <div className="aegis">
      <a className="skip" href="#main">
        Skip to workspace
      </a>
      <header className="topbar">
        <div className="bar-inner">
          <Brand onClick={() => navigate("Presentation")} />
          <nav aria-label="Workspace">
            {views.map((item) => (
              <button
                key={item}
                onClick={() => navigate(item)}
                aria-current={view === item ? "page" : undefined}
              >
                {item}
              </button>
            ))}
          </nav>
          <div className="network-tag">
            <span className="network-glyph" aria-hidden="true">
              ◎
            </span>
            {data.network}
          </div>
        </div>
      </header>
      <main id="main" className="workspace">
        <div className="titlebar">
          <div>
            <p className="eyebrow title-kicker">Agent commerce console</p>
            <h1>{viewTitles[view]}</h1>
          </div>
          <div className="source-actions">
            <span className={"source-tag " + source}>
              {source === "replay" ? "Recorded replay" : "Live feed"}
            </span>
            <button
              className="refresh-btn"
              onClick={onRefresh}
              disabled={busy}
              aria-label="Refresh workspace"
            >
              {busy ? "Updating…" : "Refresh"}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        {view === "Overview" && (
          <>
            <div className="overview-grid">
              <WalletSummary
                policy={data.policy}
                open={() => navigate("Policy")}
                source={source}
              />
              <section className="surface outcomes">
                <div className="section-head">
                  <div>
                    <p className="eyebrow">Audit summary</p>
                    <h2>Recorded outcomes</h2>
                  </div>
                </div>
                <dl className="outcome-list">
                  <div>
                    <dt>
                      <i className="out-dot ok" />
                      Verified jobs
                    </dt>
                    <dd>{verified}</dd>
                  </div>
                  <div>
                    <dt>
                      <i className="out-dot blocked" />
                      Blocked spends
                    </dt>
                    <dd>{blocked}</dd>
                  </div>
                  <div>
                    <dt>
                      <i className="out-dot slashed" />
                      Slashed bonds
                    </dt>
                    <dd>{slashed}</dd>
                  </div>
                </dl>
              </section>
            </div>
            <div className="evidence-grid">
              <EventFeed
                events={events}
                full={false}
                all={() => navigate("Activity")}
              />
              <Profiles
                profiles={data.profiles}
                full={false}
                selected={null}
                open={select}
                requesting={false}
                failure=""
                source={source}
              />
            </div>
          </>
        )}
        {view === "Activity" && (
          <EventFeed
            key="all-events"
            events={events}
            full
            all={() => undefined}
          />
        )}
        {view === "Agents" && (
          <Profiles
            profiles={data.profiles}
            full
            selected={profile}
            open={select}
            requesting={requesting}
            failure={failure}
            source={source}
          />
        )}
        {view === "Policy" &&
          (data.policy ? (
            <PolicyEditor
              key={[
                source,
                data.policy.address,
                data.policy.dailyCap,
                data.policy.perTxMax,
                data.policy.expiry,
                data.policy.allowlist.join(","),
                data.policy.revoked,
              ].join("|")}
              policy={data.policy}
              source={source}
              submit={onPolicy}
              busy={busy}
            />
          ) : (
            <p className="notice">No wallet policy is available.</p>
          ))}
        <footer className="context-footer">
          <span>
            Audit topic <strong>{data.topic || "Unavailable"}</strong>
          </span>
          {source === "replay" && (
            <a
              href={(process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/proof.json"}
              target="_blank"
              rel="noreferrer"
            >
              Open receipt bundle
            </a>
          )}
          {source === "live" && data.network === "Hedera testnet" && (
            <a
              href={
                "https://hashscan.io/testnet/topic/" +
                encodeURIComponent(data.topic)
              }
              target="_blank"
              rel="noreferrer"
            >
              Open HCS topic
            </a>
          )}
          <span>
            Latest sequence{" "}
            <strong>{latest ? "#" + latest.sequence : "—"}</strong>
          </span>
        </footer>
      </main>
    </div>
  );
}
