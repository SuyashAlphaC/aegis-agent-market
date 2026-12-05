"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

// One shared clock for every relative-time label. Only the small components
// that display a time re-render when it ticks, never whole pages.
const listeners = new Set<() => void>();
let clock = Date.now();
let clockTimer = 0;
function subscribeClock(listener: () => void) {
  listeners.add(listener);
  if (!clockTimer)
    clockTimer = window.setInterval(() => {
      if (document.hidden) return;
      clock = Date.now();
      listeners.forEach((l) => l());
    }, 10000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearInterval(clockTimer);
      clockTimer = 0;
    }
  };
}
/** Current time, refreshed every 10 seconds from a single shared timer. */
export function useNow() {
  return useSyncExternalStore(
    subscribeClock,
    () => clock,
    () => 0,
  );
}

/** "5 minutes ago" label that keeps itself current. */
export function Ago({
  at,
  prefix = "",
  fallback = "—",
}: {
  at: Date | number | null;
  prefix?: string;
  fallback?: string;
}) {
  const now = useNow();
  if (at === null || !now) return <>{fallback}</>;
  return <>{prefix + relativeTime(at, Date.now())}</>;
}

export function relativeTime(date: Date | number | null, now = Date.now()) {
  if (date === null) return "—";
  const then = typeof date === "number" ? date : date.getTime();
  if (!Number.isFinite(then)) return "—";
  const diff = Math.round((then - now) / 1000);
  const abs = Math.abs(diff);
  const units: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [3600, "minute"],
    [86400, "hour"],
    [86400 * 30, "day"],
    [86400 * 365, "month"],
    [Infinity, "year"],
  ];
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 5) return "just now";
  let divisor = 1;
  for (const [limit, unit] of units) {
    if (abs < limit) return format.format(Math.round(diff / divisor), unit);
    divisor = limit;
  }
  return "—";
}

/** Small icon button that copies a value and confirms with a tick. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!value) return null;
  return (
    <button
      type="button"
      className={"copy-btn" + (copied ? " copied" : "")}
      aria-label={copied ? "Copied" : "Copy " + label}
      title={copied ? "Copied" : "Copy " + label}
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => setCopied(true));
      }}
    >
      {copied ? (
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 8.5l3 3 7-7" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" />
          <path d="M10.5 3H4a1.5 1.5 0 0 0-1.5 1.5V11" />
        </svg>
      )}
    </button>
  );
}

/** A monospace value with a copy affordance, for addresses and hashes. */
export function Copyable({
  value,
  label,
  children,
}: {
  value: string;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <span className="copyable">
      <span className="copyable-value">{children ?? value}</span>
      <CopyButton value={value} label={label} />
    </span>
  );
}

export function RefreshIcon({ spinning }: { spinning?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={"refresh-icon" + (spinning ? " spinning" : "")}
    >
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M12.5 1.8v2.8H9.7" />
    </svg>
  );
}

/** Self-contained brand link used outside the presentation stage. */
export function BrandLink({ href = "/" }: { href?: string }) {
  return (
    <Link className="ws-brand" href={href} aria-label="Aegis home">
      <span aria-hidden="true" className="ws-symbol" />
      <span>
        Aegis<sup aria-hidden="true">™</sup>
      </span>
    </Link>
  );
}
