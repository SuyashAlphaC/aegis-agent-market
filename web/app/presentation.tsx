"use client";

import { useEffect, useRef, useState } from "react";
import { chapters, useScrollScenes } from "./scroll-scenes";
import type { Ledger } from "./ledger";
import type { ConsoleData } from "./console";
import "./presentation.css";

export type WorkspaceView = "Overview" | "Activity" | "Agents" | "Policy";
const mediaRoot = (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/visuals/";
function Art({ name, className = "" }: { name: string; className?: string }) {
  return (
    <img
      alt=""
      draggable={false}
      className={className}
      src={mediaRoot + name + ".webp"}
    />
  );
}
export function Brand({ onClick }: { onClick: () => void }) {
  return (
    <button
      className="ae-brand"
      onClick={onClick}
      aria-label="Aegis presentation"
    >
      <span aria-hidden="true" className="ae-symbol" />
      <span>
        Aegis<sup>™</sup>
      </span>
    </button>
  );
}
function Word({ className = "" }: { className?: string }) {
  return (
    <svg
      className={"ae-word " + className}
      viewBox="0 0 1000 145"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <text
        x="0"
        y="140"
        fontSize="198"
        textLength="974"
        lengthAdjust="spacingAndGlyphs"
      >
        AEGIS
      </text>
    </svg>
  );
}
function Ruler({ n }: { n: string }) {
  return (
    <span className="spec-index" aria-hidden="true">
      {n}
    </span>
  );
}
function Phone({ data, ledger }: { data: ConsoleData; ledger: Ledger }) {
  const entries = [...data.events].sort((a, b) => a.sequence - b.sequence);
  const verified = entries.filter((e) => e.verdict === true).length;
  const rows = ledger.rows;
  const useNetwork = !data.topic;
  let delivered = 0;
  const samples = useNetwork
    ? (rows ?? [])
        .slice()
        .reverse()
        .map((t) => Number(t.fee))
    : entries.map((e) => {
        if (e.type === "DELIVERED") delivered++;
        return delivered;
      });
  const peak = samples.reduce((max, v) => Math.max(max, v), 0);
  const points = samples
    .map(
      (v, i) =>
        (i ? "L" : "M") +
        (8 + (184 * i) / Math.max(1, samples.length - 1)) +
        " " +
        (80 - (peak > 0 ? (58 * v) / peak : 0)),
    )
    .join(" ");
  const count = data.auditReady ? verified : "—";
  return (
    <div className="device-shell">
      <div className="device-status">
        <b>{useNetwork ? "HEDERA" : "AEGIS"}</b>
        <i />
        <span className="phone-radio">▴ ▰</span>
      </div>
      <div className="device-pages">
        <div className="device-page">
          <small>Home</small>
          <strong>Wallet History</strong>
          <div className="phone-card">
            <div className="phone-row">
              Assessment <span>••</span>
            </div>
            <div className="mini-scan">
              <Art name="sentinel" />
            </div>
            <div className="phone-metric">
              {data.policy?.balance ?? "—"}{" "}
              <small>{data.policy?.symbol ?? "Balance"}</small>
            </div>
          </div>
          <div className="phone-caption">Highlights</div>
          <div className="phone-pill">
            {count} verified {verified === 1 ? "job" : "jobs"}
          </div>
        </div>
        <div className="device-page">
          <small>Metrics</small>
          <strong>Activity</strong>
          <div className="phone-card chart-card">
            <div className="phone-row">
              {useNetwork ? "Network fees · HBAR" : "Report deliveries"}{" "}
              <span>••</span>
            </div>
            <svg viewBox="0 0 200 92" aria-hidden="true">
              <path
                d="M8 24H192M8 53H192M8 82H192"
                fill="none"
                stroke="#d0ccca"
                strokeWidth=".7"
              />
              {samples.length > 0 && (
                <path d={points + " V84H8Z"} fill="#f6a376" opacity=".2" />
              )}
              {samples.length > 0 && (
                <path d={points} stroke="#d74a1d" fill="none" strokeWidth="2" />
              )}
            </svg>
            <div className="chart-axis">
              <span>First record</span>
              <span>Latest</span>
            </div>
          </div>
          <div className="phone-caption">
            {useNetwork ? "Network transactions in view" : "Consensus records"}
          </div>
          <div className="phone-metric">
            {useNetwork
              ? (rows?.length ?? "—")
              : data.auditReady
                ? entries.length
                : "—"}
          </div>
          <ul className="phone-ledger">
            <li>
              Verified jobs<b>{count}</b>
            </li>
            <li>
              Blocked spends
              <b>
                {data.auditReady
                  ? entries.filter((e) => e.type === "SPEND_BLOCKED").length
                  : "—"}
              </b>
            </li>
          </ul>
        </div>
      </div>
      <div className="phone-bar">
        <span>⌂</span>
        <span>▤</span>
        <span>◎</span>
        <b>+</b>
      </div>
      <i className="home-indicator" />
    </div>
  );
}
function Rays() {
  return (
    <svg className="radial-rays" viewBox="0 0 500 500" aria-hidden="true">
      {Array.from({ length: 72 }, (_, i) => {
        const angle = (i * Math.PI) / 36;
        const radius = 119 + ((i * 29) % 17) * 5 + (i % 9 === 0 ? 45 : 0);
        const x = (r: number) => (250 + Math.cos(angle) * r).toFixed(3);
        const y = (r: number) => (250 + Math.sin(angle) * r).toFixed(3);
        return (
          <g key={i}>
            <line x1={x(73)} y1={y(73)} x2={x(radius)} y2={y(radius)} />
            <circle cx={x(radius)} cy={y(radius)} r={i % 6 === 0 ? 1.8 : 0.8} />
          </g>
        );
      })}
      <circle cx="250" cy="250" r="73" fill="none" />
    </svg>
  );
}
export default function Presentation({
  data,
  ledger,
  open,
  profile,
}: {
  data: ConsoleData;
  ledger: Ledger;
  open: (view: WorkspaceView) => void;
  profile: (name: string) => void;
}) {
  const stage = useRef<HTMLElement>(null),
    counter = useRef<HTMLOutputElement>(null);
  const { chapter, seek } = useScrollScenes(stage, counter);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null),
    menuBox = useRef<HTMLElement>(null);
  function closeMenu() {
    setMenu(false);
    menuButton.current?.focus({ preventScroll: true });
  }
  function chapterTo(i: number) {
    setMenu(false);
    seek(chapters[Math.max(0, Math.min(i, chapters.length - 1))].time);
  }
  useEffect(() => {
    if (menu)
      menuBox.current
        ?.querySelector<HTMLButtonElement>("button")
        ?.focus({ preventScroll: true });
  }, [menu]);
  const auditSource = data.topic ? data.network : "Hedera testnet";
  const policy = data.policy;
  const stories = [
    [
      "01",
      "Policy wallet",
      "Daily and per-transaction limits are enforced before the agent moves funds.",
      policy
        ? policy.dailyCap + " " + policy.symbol + " daily cap"
        : "Policy unavailable",
    ],
    [
      "02",
      "Independent verification",
      "One trusted verifier decides each verdict. It can reject a correct report and award the bond to the buyer.",
      data.auditReady
        ? data.events.filter((e) => e.type === "VERDICT").length + " verdicts"
        : "Awaiting Aegis audit topic",
    ],
    [
      "03",
      "Bonded settlement",
      "Verified work releases escrow. A failed report returns payment and bond to the buyer.",
      data.auditReady
        ? data.events.filter((e) => e.type === "VERDICT" && e.verdict === false)
            .length + " slashed bonds"
        : "Awaiting Aegis audit topic",
    ],
  ];
  return (
    <div className="landing-scroll">
      <main
        ref={stage}
        className="film-stage"
        aria-label="Aegis landing page"
        data-chapter={chapter}
        onKeyDown={(e) => {
          if (menu && e.key === "Escape") {
            e.preventDefault();
            closeMenu();
            return;
          }
          if (menu) return;
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            chapterTo(chapter + (e.key === "ArrowRight" ? 1 : -1));
          }
        }}
      >
        <h1 className="film-sr">Aegis agent market</h1>
        <button className="film-skip" onClick={() => open("Overview")}>
          Skip to console
        </button>
        <div className="paper-grid" aria-hidden="true">
          <i className="draft-ring ring-outer" />
          <i className="draft-ring ring-left" />
          <i className="draft-ring ring-small" />
          <i className="draft-ring ring-right" />
        </div>
        <div className="red-track" aria-hidden="true">
          <div className="track-circle" />
          <i className="signal-line signal-l">
            <b />
          </i>
          <i className="signal-line signal-r">
            <b />
          </i>
        </div>
        <div className="hero-figure" aria-hidden="true">
          <Art name="sentinel" />
        </div>
        <div className="hero-copy" inert={chapter > 1 || menu}>
          <button className="spec-note note-a" onClick={() => open("Policy")}>
            <Ruler n="01" />
            <strong>/A wallet that limits what an agent can spend.</strong>
            <span className="spec-extra">
              The owner sets the cap, expiry, and approved counterparties.
            </span>
          </button>
          <button className="spec-note note-b" onClick={() => open("Activity")}>
            <Ruler n="02" />
            <strong>
              We verify agent work against its source before payment clears.
            </strong>
            <span className="spec-extra">Every outcome leaves a receipt.</span>
          </button>
        </div>
        <div className="device-anchor" inert={chapter !== 1 || menu}>
          <div className="device-motion">
            <div aria-hidden="true" style={{ height: "100%" }}>
              <Phone data={data} ledger={ledger} />
            </div>
            <button
              className="device-open"
              aria-label="Inspect the policy wallet"
              onClick={() => open("Policy")}
            />
          </div>
        </div>
        <div className="hero-word">
          <Word />
        </div>

        <div className="night-wipe" aria-hidden="true" />
        <div className="night-scene" aria-hidden="true">
          <div className="night-grid" />
          <div className="night-orbit" />
          <div className="night-axis" />
        </div>
        <div className="sphere-anchor" aria-hidden="true">
          <div className="sphere-motion">
            <div className="glass-sphere">
              <i className="glass-glint" />
              <i className="glass-glint glint-small" />
              <i className="orbital-band" />
              <i className="orbital-disk" />
              <Art name="cortex" className="sphere-brain" />
              <i className="orbital-pin" />
              <i className="orbit-chip">
                <span />
              </i>
            </div>
          </div>
        </div>
        <div className="orbit-notes" aria-hidden="true">
          {stories.map(([num, title, description, metric], i) => (
            <div key={num} className={"orbit-note orbit-note-" + i}>
              <div className="orbit-index">{["◉", "◧", "▦"][i]}</div>
              <h2>{title}</h2>
              <p>{description}</p>
              <small>{metric}</small>
            </div>
          ))}
        </div>

        <section
          className="agent-scene"
          aria-label="Agents"
          inert={chapter !== 3 || menu}
        >
          <h2>
            How agents use
            <br />
            Aegis
          </h2>
          <div className="film-profiles">
            {!data.profiles.length &&
              [
                ["Buyer", "Sets the terms and funds a job.", "buyer"],
                ["Worker", "Posts a bond and delivers a report.", "honest"],
                ["Verifier", "Checks the report before settlement.", "rogue"],
              ].map(([role, description, art]) => (
                <article className="film-profile" key={role}>
                  <Art name={art} />
                  <strong>{role}</strong>
                  <small>Protocol role</small>
                  <p>{description}</p>
                </article>
              ))}
            {data.profiles.slice(0, 3).map((a, i) => (
              <button
                key={a.name}
                className="film-profile"
                onClick={() => profile(a.name)}
              >
                <Art name={["buyer", "honest", "rogue"][i]} />
                <strong>{a.name.split(".")[0]}</strong>
                <small>{a.role ?? "Agent"}</small>
                <p>{a.records?.description ?? a.name}</p>
                <span>
                  Score {a.score ?? "—"} · {a.jobs ?? "—"} jobs
                </span>
              </button>
            ))}
          </div>
        </section>
        <div className="record-scene" aria-hidden="true">
          <div className="record-orbit" />
          <Word className="record-word" />
          <p>
            A portable record of agent work,
            <br />
            from spending policy to settlement.
            <br />
            {data.auditReady
              ? data.events.length + " audit entries."
              : "Inspect the live network ledger."}
          </p>
          <div className="record-cross" />
          <Art name="cortex" />
        </div>
        <div className="radial-scene" aria-hidden="true">
          <Rays />
          <Art name="hand" className="scan-hand" />
          <div className="end-monogram">
            A<small>g</small>
          </div>
          <div className="radial-hub">
            <Art name="cortex" className="radial-core" />
          </div>
          <span className="radial-label rad-l">POLICY</span>
          <span className="radial-label rad-r">ESCROW</span>
          <span className="radial-label rad-b">VERDICT</span>
          <output ref={counter} aria-label="Page scroll progress">
            000%
          </output>
        </div>

        <header className="film-header">
          <Brand
            onClick={() => {
              setMenu(false);
              seek(0);
            }}
          />
          <div className="film-header-actions">
            <button
              ref={menuButton}
              className="film-menu-btn"
              aria-expanded={menu}
              aria-controls="film-menu"
              onClick={() => (menu ? closeMenu() : setMenu(true))}
            >
              <i />
              {menu ? "Close" : "Menu"}
            </button>
            <button className="console-cta" onClick={() => open("Overview")}>
              Open console
            </button>
          </div>
        </header>
        {menu && (
          <>
            <button
              className="menu-scrim"
              aria-label="Close navigation"
              tabIndex={-1}
              onClick={closeMenu}
            />
            <nav
              id="film-menu"
              ref={menuBox}
              className="film-menu"
              aria-label="Presentation navigation"
            >
              <small>Workspace</small>
              <div className="workspace-menu">
                {(["Overview", "Activity", "Agents", "Policy"] as const).map(
                  (v) => (
                    <button key={v} onClick={() => open(v)}>
                      {v}
                    </button>
                  ),
                )}
              </div>
              <small>Chapters</small>
              {chapters.map((c, i) => (
                <button
                  key={c.name}
                  className="chapter-choice"
                  onClick={() => {
                    chapterTo(i);
                    menuButton.current?.focus();
                  }}
                  aria-current={chapter === i ? "step" : undefined}
                >
                  <span>{c.name}</span>
                  <span aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </button>
              ))}
            </nav>
          </>
        )}
        <button
          className="film-evidence"
          hidden={chapter === 0 || chapter === 5 || menu}
          onClick={() =>
            open(
              chapter === 1 ? "Policy" : chapter === 3 ? "Agents" : "Activity",
            )
          }
        >
          <i aria-hidden="true" />
          <span>
            <small>{auditSource}</small>
            {chapter === 1
              ? "Inspect wallet"
              : chapter === 3
                ? "Agent directory"
                : "Inspect audit"}
          </span>
        </button>
        <div className="scroll-guide">
          <span aria-hidden="true">↕</span>
          <span>Scroll to explore</span>
          <i aria-hidden="true" />
          <span>{String(chapter + 1).padStart(2, "0")} / 06</span>
        </div>
      </main>
    </div>
  );
}
