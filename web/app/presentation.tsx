"use client";

import { useEffect, useRef, useState } from "react";
import { chapters, duration, useFilmClock } from "./film-clock";
import type { ConsoleData } from "./console";
import "./presentation.css";

export type WorkspaceView = "Overview" | "Activity" | "Agents" | "Policy";
const mediaRoot = (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/visuals/";
function Art({ name, className = "" }: { name: string; className?: string }) {
  return <img alt="" draggable={false} className={className} src={mediaRoot + name + ".webp"} />;
}
export function Brand({ onClick }: { onClick: () => void }) {
  return (
    <button className="ae-brand" onClick={onClick} aria-label="Aegis presentation">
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
      <text x="0" y="140" fontSize="198" textLength="974" lengthAdjust="spacingAndGlyphs">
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
function Phone({ data }: { data: ConsoleData }) {
  const entries = [...data.events].sort((a, b) => a.sequence - b.sequence);
  const verified = entries.filter((e) => e.verdict === true).length;
  let deliveries = 0;
  const peak = Math.max(1, entries.filter((e) => e.type === "DELIVERED").length);
  const points = entries
    .map((e, i) => {
      if (e.type === "DELIVERED") deliveries++;
      return (
        "H" +
        (8 + (184 * (i + 1)) / Math.max(entries.length, 1)) +
        "V" +
        (82 - (64 * deliveries) / peak)
      );
    })
    .join(" ");
  return (
    <div className="device-shell">
      <div className="device-status">
        <b>9:41</b>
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
              {data.policy?.balance ?? "—"} <small>{data.policy?.symbol ?? "Balance"}</small>
            </div>
          </div>
          <div className="phone-caption">Highlights</div>
          <div className="phone-pill">
            {verified} verified {verified === 1 ? "job" : "jobs"}
          </div>
        </div>
        <div className="device-page">
          <small>Metrics</small>
          <strong>Activity</strong>
          <div className="phone-card chart-card">
            <div className="phone-row">
              Report deliveries <span>••</span>
            </div>
            <svg viewBox="0 0 200 92" aria-hidden="true">
              <path d="M8 24H192M8 53H192M8 82H192" fill="none" stroke="#d0ccca" strokeWidth=".7" />
              <path d={"M8 82 " + points + " V84H8Z"} fill="#f6a376" opacity=".2" />
              <path d={"M8 82 " + points} stroke="#d74a1d" fill="none" strokeWidth="2" />
            </svg>
            <div className="chart-axis">
              <span>First record</span>
              <span>Latest</span>
            </div>
          </div>
          <div className="phone-caption">Consensus records</div>
          <div className="phone-metric">{entries.length}</div>
          <ul className="phone-ledger">
            <li>
              Verified jobs<b>{verified}</b>
            </li>
            <li>
              Blocked spends<b>{entries.filter((e) => e.type === "SPEND_BLOCKED").length}</b>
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
        const x = (r: number) => 250 + Math.cos(angle) * r;
        const y = (r: number) => 250 + Math.sin(angle) * r;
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
  source,
  open,
  profile,
}: {
  data: ConsoleData;
  source: "live" | "replay";
  open: (view: WorkspaceView) => void;
  profile: (name: string) => void;
}) {
  const stage = useRef<HTMLDivElement>(null),
    scrub = useRef<HTMLInputElement>(null),
    counter = useRef<HTMLOutputElement>(null);
  const { chapter, running, toggle, seek, play } = useFilmClock(stage, scrub, counter);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null),
    menuBox = useRef<HTMLElement>(null),
    wasPlaying = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  function closeMenu() {
    setMenu(false);
    play(wasPlaying.current);
    menuButton.current?.focus();
  }
  function toggleMenu() {
    if (menu) {
      closeMenu();
      return;
    }
    wasPlaying.current = running;
    play(false);
    setMenu(true);
  }
  function chapterTo(i: number) {
    setMenu(false);
    seek(chapters[(i + chapters.length) % chapters.length].time);
  }
  useEffect(() => {
    if (menu) menuBox.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [menu]);
  const auditSource = source === "replay" ? "Recorded replay" : "Live feed";
  const policy = data.policy;
  const stories = [
    [
      "01",
      "Policy wallet",
      "Daily and per-transaction limits are enforced before the agent moves funds.",
      policy ? policy.dailyCap + " " + policy.symbol + " daily cap" : "Policy unavailable",
    ],
    [
      "02",
      "Independent verification",
      "The verifier repeats the committed query and compares the result with the delivered report.",
      data.events.filter((e) => e.type === "VERDICT").length + " recorded verdicts",
    ],
    [
      "03",
      "Bonded settlement",
      "Verified work releases escrow. A failed report returns payment and bond to the buyer.",
      data.events.filter((e) => e.type === "VERDICT" && e.verdict === false).length +
        " slashed bonds",
    ],
  ];
  return (
    <main
      ref={stage}
      className="film-stage"
      aria-label="Aegis animated presentation"
      data-chapter={chapter}
      onKeyDown={(e) => {
        if (menu && e.key === "Escape") {
          e.preventDefault();
          closeMenu();
          return;
        }
        if (menu || e.target instanceof HTMLInputElement) return;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          chapterTo(chapter + (e.key === "ArrowRight" ? 1 : -1));
        }
      }}
      onTouchStart={(e) => {
        const p = e.touches[0];
        touch.current = { x: p.clientX, y: p.clientY };
      }}
      onTouchEnd={(e) => {
        if (menu || !touch.current || e.target instanceof HTMLInputElement) return;
        const p = e.changedTouches[0],
          dx = p.clientX - touch.current.x,
          dy = p.clientY - touch.current.y;
        touch.current = null;
        if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6)
          chapterTo(chapter + (dx < 0 ? 1 : -1));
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
        <button
          className="spec-note note-a"
          onClick={() => open("Policy")}
          onFocus={() => play(false)}
        >
          <Ruler n="01" />
          <strong>/A wallet that limits what an agent can spend.</strong>
          <span className="spec-extra">
            The owner sets the cap, expiry, and approved counterparties.
          </span>
        </button>
        <button
          className="spec-note note-b"
          onClick={() => open("Activity")}
          onFocus={() => play(false)}
        >
          <Ruler n="02" />
          <strong>We verify agent work against its source before payment clears.</strong>
          <span className="spec-extra">Every outcome leaves a receipt.</span>
        </button>
      </div>
      <div className="device-anchor" inert={chapter !== 1 || menu}>
        <div className="device-motion">
          <div aria-hidden="true" style={{ height: "100%" }}>
            <Phone data={data} />
          </div>
          <button
            className="device-open"
            aria-label="Inspect the policy wallet"
            onFocus={() => play(false)}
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

      <section className="agent-scene" aria-label="Agents" inert={chapter !== 3 || menu}>
        <h2>
          How agents use
          <br />
          Aegis
        </h2>
        <div className="film-profiles">
          {data.profiles.slice(0, 3).map((a, i) => (
            <button
              key={a.name}
              className="film-profile"
              onClick={() => profile(a.name)}
              onFocus={() => play(false)}
            >
              <Art name={["buyer", "honest", "rogue"][i]} />
              <strong>{a.name.split(".")[0]}</strong>
              <small>{a.role ?? "Agent"}</small>
              <p>{a.records?.description ?? a.name}</p>
              <span>
                Score {a.score ?? "—"} · {a.jobs ?? 0} jobs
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
          {data.events.length} audit entries.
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
        <output ref={counter}>000%</output>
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
            onClick={toggleMenu}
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
              {(["Overview", "Activity", "Agents", "Policy"] as const).map((v) => (
                <button key={v} onClick={() => open(v)}>
                  {v}
                </button>
              ))}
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
                <time>00:{Math.floor(c.time).toString().padStart(2, "0")}</time>
              </button>
            ))}
          </nav>
        </>
      )}
      <button
        className="film-evidence"
        hidden={chapter === 0 || chapter === 5 || menu}
        onClick={() => open(chapter === 1 ? "Policy" : chapter === 3 ? "Agents" : "Activity")}
        onFocus={() => play(false)}
      >
        <i aria-hidden="true" />
        <span>
          <small>{auditSource}</small>
          {chapter === 1 ? "Inspect wallet" : chapter === 3 ? "Agent directory" : "Inspect audit"}
        </span>
      </button>
      <div className="film-transport" aria-label="Presentation playback">
        <button
          className="film-play"
          onClick={toggle}
          aria-label={running ? "Pause presentation" : "Play presentation"}
          disabled={menu}
        >
          <i className={running ? "pause-symbol" : "play-symbol"} />
        </button>
        <input
          ref={scrub}
          type="range"
          min="0"
          max={duration - 0.02}
          step=".01"
          defaultValue="0"
          disabled={menu}
          aria-label="Presentation timeline"
          onChange={(e) => seek(Number(e.currentTarget.value))}
        />
        <span>{String(chapter + 1).padStart(2, "0")} / 06</span>
      </div>
    </main>
  );
}
