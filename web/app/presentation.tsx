"use client";

import { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CLOSING_START,
  OPENING_END,
  TIMELINE_END,
  chapters,
  useScrollScenes,
} from "./scroll-scenes";
import ParticleFigure from "./particle-figure";
import { RoleIcon, iconFor } from "./role-icons";
import { PROFILES_EVENT } from "./live";
import type { Ledger } from "./ledger";
import type { ConsoleData } from "./console";
import "./presentation.css";

export type WorkspaceView =
  | "Overview"
  | "Activity"
  | "Agents"
  | "Policy"
  | "Reports";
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
/** Home link; on the home page it rewinds the presentation instead. */
export function Brand() {
  const pathname = usePathname();
  return (
    <Link
      href="/"
      className="ae-brand"
      aria-label="Aegis presentation"
      onClick={(e) => {
        if (pathname === "/") {
          e.preventDefault();
          window.scrollTo({ top: 0, behavior: "instant" });
        }
      }}
    >
      <span aria-hidden="true" className="ae-symbol" />
      <span>
        Aegis<sup aria-hidden="true">™</sup>
      </span>
    </Link>
  );
}
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
/** Stops for a soft band: many small steps along a cosine bell, so there are
 *  no visible seams where the colour changes direction. */
function bandStops(base: string, peak: string) {
  const a = hex(base),
    b = hex(peak);
  const stops = [];
  for (let k = 0; k <= 32; k++) {
    const x = 0.3 + (0.4 * k) / 32;
    const t = 0.5 * (1 + Math.cos((Math.PI * (x - 0.5)) / 0.2));
    const color =
      "#" +
      a
        .map((v, i) =>
          Math.round(v + (b[i] - v) * t)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
    stops.push(<stop key={k} offset={x.toFixed(4)} stopColor={color} />);
  }
  return stops;
}
/**
 * A blue band moving across a wordmark.
 *  - "sweep": crosses once, then rests (the hero, black word).
 *  - "flow": repeats seamlessly, so a new band enters as one leaves.
 */
function Shine({
  id,
  base,
  mode,
}: {
  id: string;
  base: string;
  mode: "sweep" | "flow";
}) {
  const [still, setStill] = useState(true);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setStill(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const flow = mode === "flow";
  // The brain's blue as it renders on the page. A repeating gradient always
  // shows a band, so with reduced motion it stays plain.
  const peak = flow && still ? base : "#598ed1";
  return (
    <defs>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1="0"
        y1="0"
        x2="1000"
        y2="0"
        spreadMethod={flow ? "repeat" : "pad"}
        // A sweep starts parked off the left edge, so the word is plain.
        gradientTransform={flow ? undefined : "translate(-1000 0)"}
      >
        <stop offset="0" stopColor={base} />
        {bandStops(base, peak)}
        <stop offset="1" stopColor={base} />
        {!still &&
          (flow ? (
            // One word-width every 5s, looping without a gap.
            <animateTransform
              attributeName="gradientTransform"
              type="translate"
              from="0 0"
              to="1000 0"
              dur="5s"
              repeatCount="indefinite"
            />
          ) : (
            // Sweep left to right over 1.8s, then rest for 2.2s.
            <animateTransform
              attributeName="gradientTransform"
              type="translate"
              values="-700 0; 700 0; 700 0"
              keyTimes="0; 0.45; 1"
              keySplines="0.45 0 0.25 1; 0 0 1 1"
              calcMode="spline"
              dur="4s"
              begin="0.8s"
              repeatCount="indefinite"
            />
          ))}
      </linearGradient>
    </defs>
  );
}
function Word({
  className = "",
  shine,
}: {
  className?: string;
  shine?: { id: string; base: string; mode: "sweep" | "flow" };
}) {
  return (
    <svg
      className={"ae-word " + className}
      viewBox="0 0 1000 145"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {shine && <Shine {...shine} />}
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
/** Ornamental rule beside the hero wordmark: a line that tapers away from
 *  the word. */
function WordRule({ side }: { side: "left" | "right" }) {
  return (
    <span className={"word-rule " + side} aria-hidden="true">
      <span className="word-rule-line" />
    </span>
  );
}
function Ruler({ n }: { n: string }) {
  return (
    <span className="spec-index" aria-hidden="true">
      {n}
    </span>
  );
}
const Phone = memo(function Phone({ data, ledger }: { data: ConsoleData; ledger: Ledger }) {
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
        <span className="phone-radio" aria-hidden="true">
          <svg className="status-wifi" viewBox="0 0 16 12">
            <path d="M8 11.2 5.6 8.6a3.4 3.4 0 0 1 4.8 0Z" />
            <path d="M3.4 6.4a6.5 6.5 0 0 1 9.2 0" />
            <path d="M1.2 4.1a9.6 9.6 0 0 1 13.6 0" />
          </svg>
          <svg className="status-battery" viewBox="0 0 26 12">
            <rect x="0.75" y="0.75" width="21.5" height="10.5" rx="3" />
            <rect className="level" x="2.6" y="2.6" width="14" height="6.8" rx="1.4" />
            <path className="cap" d="M24 4.2v3.6a1.9 1.9 0 0 0 0-3.6Z" />
          </svg>
        </span>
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
              <Art name="helo" />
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
              {samples.length === 0 && (
                // Placeholder trace while the records load.
                <path
                  className="chart-loading"
                  d="M8 72H48V60H92V48H138V36H192"
                  fill="none"
                  strokeWidth="2"
                />
              )}
              {samples.length > 0 && (
                <path d={points + " V84H8Z"} fill="#8fb8f5" opacity=".2" />
              )}
              {samples.length > 0 && (
                <path d={points} stroke="#0459d0" fill="none" strokeWidth="2" />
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
      {/* Standard three-button navigation: back, home, recents. */}
      <div className="phone-bar" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M16 5.5v13L6 12Z" />
        </svg>
        <svg viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="6.5" />
        </svg>
        <svg viewBox="0 0 24 24">
          <rect x="6" y="6" width="12" height="12" rx="1.8" />
        </svg>
      </div>
    </div>
  );
});
const openingRange = { start: 0, stop: OPENING_END };
const closingRange = { start: CLOSING_START, stop: TIMELINE_END };
/** Chapters that belong to the opening stage (the last one plays at the end). */
const openingChapters = chapters.filter((c) => c.time < OPENING_END).length;

/** Where each menu entry leads, with a one-line description. */
const destinations: { name: WorkspaceView; href: string; note: string }[] = [
  { name: "Overview", href: "/overview/", note: "Spending limits and audit outcomes" },
  { name: "Activity", href: "/activity/", note: "Every job, verdict and spend" },
  { name: "Agents", href: "/agents/", note: "Portable agent reputations" },
  { name: "Policy", href: "/policy/", note: "What the agent may spend" },
  { name: "Reports", href: "/reports/", note: "Buy a verified account report" },
];

/**
 * The closing scene, straight after the agents scene: a ring loads around
 * the Aegis mark, then the mark moves aside and the menu appears.
 */
export const Closing = memo(function Closing() {
  const stage = useRef<HTMLElement>(null);
  const { chapter } = useScrollScenes(stage, closingRange);
  // The menu is only focusable once it has faded in.
  const [menuReady, setMenuReady] = useState(false);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => setMenuReady(Number(el.dataset.progress ?? 0) >= 0.93);
    read();
    const watch = new MutationObserver(read);
    watch.observe(el, { attributes: true, attributeFilter: ["data-progress"] });
    return () => watch.disconnect();
  }, []);
  return (
    <div className="landing-scroll closing-scroll">
      <section
        ref={stage}
        className="film-stage closing-stage"
        aria-label="Aegis closing scene"
        data-chapter={chapter}
      >
        <div className="radial-scene" aria-hidden="true">
          <LoadingRings />
          <div className="radial-hub">
            {/* The Aegis mark lights up blue as the ring loads. */}
            <div className="radial-core aegis-mark">
              <span className="mark-symbol" />
              <b className="mark-word">
                Aegis<sup aria-hidden="true">™</sup>
              </b>
            </div>
          </div>
        </div>
        <nav className="closing-menu" aria-label="Explore Aegis" inert={!menuReady}>
          {destinations.map((d) => (
            <Link key={d.name} href={d.href} className="closing-link">
              <span className="closing-name">{d.name}</span>
              <span className="closing-note">{d.note}</span>
              <span className="closing-arrow" aria-hidden="true">
                →
              </span>
            </Link>
          ))}
        </nav>
        <p className="closing-copyright">© {new Date().getFullYear()} Aegis</p>
      </section>
    </div>
  );
});

/** Site navigation: every entry is its own page. */
function SiteNav() {
  const pathname = usePathname().replace(/\/?$/, "/");
  return (
    <nav className="site-nav" aria-label="Quick access">
      {destinations.map((d) => (
        <Link
          key={d.name}
          href={d.href}
          aria-current={pathname === d.href ? "page" : undefined}
        >
          {d.name}
        </Link>
      ))}
    </nav>
  );
}

/** The fixed header shared by the presentation and every console page. */
export function SiteHeader({ chapter }: { chapter?: number }) {
  return (
    <header className="site-header" data-chapter={chapter}>
      <Brand />
      <SiteNav />
      <Link href="/overview/" className="site-cta">
        Open console
      </Link>
    </header>
  );
}

/** Icons for the dark-scene boxes: wallet, verification, settlement. */
const noteIcons = [
  <svg key="wallet" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="5.6" fill="none" strokeWidth="1.6" />
    <circle cx="8" cy="8" r="2.6" />
  </svg>,
  <svg key="verify" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2.6" y="2.6" width="10.8" height="10.8" fill="none" strokeWidth="1.6" />
    <rect x="2.6" y="2.6" width="5.4" height="10.8" />
  </svg>,
  <svg key="settle" viewBox="0 0 16 16" aria-hidden="true">
    {[3, 6.75, 10.5].flatMap((y) =>
      [3, 6.75, 10.5].map((x) => <rect key={x + "-" + y} x={x} y={y} width="2.5" height="2.5" />),
    )}
  </svg>,
];

/**
 * A loading ring around the Aegis mark: it draws one lap from 12 o'clock,
 * driven by the scroll timeline.
 */
const LoadingRings = memo(function LoadingRings() {
  return (
    <svg className="loading-rings" viewBox="-140 -140 280 280" aria-hidden="true">
      <g transform="rotate(-90)">
        <circle className="ring-arc ring-arc-0" r={80} pathLength={100} />
      </g>
    </svg>
  );
});
export default memo(function Presentation({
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
  const stage = useRef<HTMLElement>(null);
  const { chapter, seek } = useScrollScenes(stage, openingRange);
  const chapterRef = useRef(chapter);
  chapterRef.current = chapter;
  // Agent profiles are costly to resolve; ask for them as the agents scene
  // approaches rather than on page load.
  useEffect(() => {
    if (chapter >= 2) window.dispatchEvent(new Event(PROFILES_EVENT));
  }, [chapter]);
  useEffect(() => {
    // Arrow keys step through chapters while the presentation is on screen,
    // including when focus sits in the fixed site header.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      const track = stage.current?.parentElement;
      if (!track || track.getBoundingClientRect().bottom <= window.innerHeight)
        return;
      e.preventDefault();
      seek(
        chapters[
          Math.max(
            0,
            Math.min(
              chapterRef.current + (e.key === "ArrowRight" ? 1 : -1),
              openingChapters - 1,
            ),
          )
        ].time,
      );
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seek]);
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
      <SiteHeader chapter={chapter} />
      {/* Fixed corner shortcut; appears once the film is past the opening. */}
      <button
        type="button"
        className={"to-top" + (chapter >= 1 ? " shown" : "")}
        aria-label="Back to top"
        title="Back to top"
        tabIndex={chapter >= 1 ? 0 : -1}
        aria-hidden={chapter < 1}
        onClick={() => seek(0)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 14.5l6-6 6 6" />
        </svg>
      </button>
      <main
        ref={stage}
        className="film-stage"
        aria-label="Aegis landing page"
        data-chapter={chapter}
      >
        <h1 className="film-sr">Aegis agent market</h1>
        <button className="film-skip" onClick={() => open("Overview")}>
          Skip to console
        </button>
        <div className="hero-figure" aria-hidden="true">
          <ParticleFigure
            src={mediaRoot + "sentinel-blue.webp"}
            timeline={OPENING_END}
          />
        </div>
        <div className="hero-flank" aria-hidden="true">
          <span className="left">Autonomous</span>
          <span className="right">Accountable</span>
        </div>
        <div className="hero-copy" inert={chapter !== 1}>
          <button className="spec-note note-a" onClick={() => open("Policy")}>
            <Ruler n="01" />
            <strong>A wallet that limits what an agent can spend.</strong>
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
        <div className="device-anchor" inert={chapter !== 1}>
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
          <WordRule side="left" />
          <Word shine={{ id: "hero-shine", base: "#100f10", mode: "sweep" }} />
          <WordRule side="right" />
        </div>

        <div className="night-wipe" aria-hidden="true" />

        <section
          className="agent-scene"
          aria-label="Agents"
          inert={chapter !== 3}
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
                ["Verifier", "Checks the report before settlement.", "verifier"],
              ].map(([role, description, art]) => (
                <article className="film-profile" key={role}>
                  <RoleIcon name={art} />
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
                <RoleIcon name={iconFor(a.name, ["buyer", "honest", "verifier"][i])} />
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
          <Word
            className="record-word"
            shine={{ id: "record-shine", base: "#efedea", mode: "flow" }}
          />
          <p className="record-copy">
            A portable record of agent work,
            <br />
            from spending policy to settlement.
            <br />
            {data.auditReady
              ? data.events.length + " audit entries."
              : "Inspect the live network ledger."}
          </p>
          <div className="orbit-notes">
            {stories.map(([num, title, description, metric], i) => (
              <div key={num} className={"orbit-note orbit-note-" + i}>
                <div className="orbit-index">{noteIcons[i]}</div>
                <h2>{title}</h2>
                <p>{description}</p>
                <small>{metric}</small>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
});
