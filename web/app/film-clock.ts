"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export const duration = 39.6;
export const chapters = [
  { name: "Overview", time: 0 },
  { name: "Wallet", time: 3.6 },
  { name: "Verification", time: 12.1 },
  { name: "Agents", time: 20.2 },
  { name: "Record", time: 24 },
  { name: "Calibration", time: 31.5 },
] as const;

type Cue = readonly [seconds: number, frame: Keyframe];
type Track = readonly [selector: string, cues: readonly Cue[]];
const opacity = (value: number): Keyframe => ({ opacity: value });
const pose = (alpha: number, transform: string): Keyframe => ({ opacity: alpha, transform });

// Seconds follow the presentation inside the supplied recording. Keep stage
// centering on the parents so the same trajectories work in portrait and landscape.
const tracks: Track[] = [
  [
    ".paper-grid",
    [
      [0, opacity(1)],
      [9.4, opacity(1)],
      [10.7, opacity(0)],
      [19.45, opacity(0)],
      [19.95, opacity(0.22)],
      [22.3, opacity(0.22)],
      [23.2, opacity(0.72)],
      [27.3, opacity(0.72)],
      [28.4, opacity(0)],
      [37.9, opacity(0)],
      [39, opacity(1)],
    ],
  ],
  [
    ".hero-copy",
    [
      [0, opacity(1)],
      [8.55, opacity(1)],
      [9.6, opacity(0)],
      [38.1, opacity(0)],
      [39.4, opacity(1)],
    ],
  ],
  [
    ".red-track",
    [
      [0, opacity(1)],
      [8.55, opacity(1)],
      [9.55, opacity(0)],
      [38.15, opacity(0)],
      [39.4, opacity(1)],
    ],
  ],
  [
    ".signal-l",
    [
      [0, { transform: "translateY(0) scaleX(1)" }],
      [1.75, { transform: "translateY(0) scaleX(1)" }],
      [4.3, { transform: "translateY(var(--left-travel)) scaleX(.55)" }],
      [37.9, { transform: "translateY(var(--left-travel)) scaleX(.55)" }],
      [39.4, { transform: "translateY(0) scaleX(1)" }],
    ],
  ],
  [
    ".signal-r",
    [
      [0, { transform: "translateY(0) scaleX(1)" }],
      [1.75, { transform: "translateY(0) scaleX(1)" }],
      [4.3, { transform: "translateY(var(--right-travel)) scaleX(.55)" }],
      [37.9, { transform: "translateY(var(--right-travel)) scaleX(.55)" }],
      [39.4, { transform: "translateY(0) scaleX(1)" }],
    ],
  ],
  [
    ".track-circle",
    [
      [0, { marginTop: "0cqh" }],
      [1.8, { marginTop: "0cqh" }],
      [4.4, { marginTop: "19cqh" }],
      [37.9, { marginTop: "19cqh" }],
      [39.4, { marginTop: "0cqh" }],
    ],
  ],
  [
    ".hero-figure",
    [
      [0, pose(1, "translateY(0) scale(1)")],
      [1.6, pose(1, "translateY(0) scale(1)")],
      [2.85, pose(0, "translateY(4%) scale(.36)")],
      [38.1, pose(0, "translateY(3%) scale(.86)")],
      [39.35, pose(1, "translateY(0) scale(1)")],
    ],
  ],
  [
    ".hero-word",
    [
      [0, pose(1, "translateY(0)")],
      [2.75, pose(1, "translateY(0)")],
      [4.05, pose(0, "translateY(105%)")],
      [38.1, pose(0, "translateY(105%)")],
      [39.4, pose(1, "translateY(0)")],
    ],
  ],
  [
    ".device-motion",
    [
      [0, pose(0, "translateY(36%) scale(1.32)")],
      [1.82, pose(0, "translateY(36%) scale(1.32)")],
      [2.82, pose(1, "translateY(10%) scale(1.19)")],
      [4.65, pose(1, "translateY(0) scale(.79)")],
      [8.4, pose(1, "translateY(0) scale(.79)")],
      [9.65, pose(0, "translateY(-23%) scale(.65)")],
      [duration, opacity(0)],
    ],
  ],
  [
    ".device-pages",
    [
      [0, { transform: "translateX(0)" }],
      [5.28, { transform: "translateX(0)" }],
      [6.22, { transform: "translateX(-50%)" }],
    ],
  ],
  [
    ".night-wipe",
    [
      [0, { transform: "scale(0)" }],
      [9.1, { transform: "scale(0)" }],
      [9.9, { transform: "scale(.16,.055)" }],
      [11.05, { transform: "scale(1.65)" }],
      [19.3, { transform: "scale(1.65)" }],
      [20.02, { transform: "scale(0)" }],
    ],
  ],
  [
    ".night-scene",
    [
      [0, opacity(0)],
      [9.4, opacity(0)],
      [10.65, opacity(1)],
      [19.25, opacity(1)],
      [19.87, opacity(0)],
    ],
  ],
  [
    ".sphere-motion",
    [
      [0, pose(0, "scale(.42)")],
      [9.4, pose(0, "scale(.42)")],
      [11.45, pose(1, "scale(1.08)")],
      [13.35, pose(1, "scale(.85)")],
      [18.9, pose(1, "scale(.85)")],
      [19.68, pose(0, "scale(.66)")],
    ],
  ],
  [
    ".sphere-brain",
    [
      [9.4, { filter: "hue-rotate(0deg)" }],
      [10.8, { filter: "hue-rotate(200deg) saturate(.86)" }],
      [14.55, { filter: "hue-rotate(200deg) saturate(.86)" }],
      [15.4, { filter: "hue-rotate(326deg) saturate(1.1)" }],
      [16.9, { filter: "hue-rotate(326deg) saturate(1.1)" }],
      [17.65, { filter: "hue-rotate(41deg) saturate(.83)" }],
    ],
  ],
  [
    ".night-axis",
    [
      [10, { rotate: "28deg" }],
      [14.7, { rotate: "28deg" }],
      [15.7, { rotate: "-26deg" }],
      [17, { rotate: "-26deg" }],
      [18.15, { rotate: "90deg" }],
    ],
  ],
  [
    ".orbit-chip",
    [
      [0, opacity(0)],
      [12.65, pose(0, "translateY(-8%) scale(.7)")],
      [13.45, pose(1, "translateY(0) scale(1)")],
      [18.95, opacity(1)],
      [19.55, opacity(0)],
    ],
  ],
  [
    ".scan-hand",
    [
      [0, pose(0, "translateY(-110%)")],
      [29.05, pose(0, "translateY(-110%)")],
      [30.1, pose(1, "translateY(-12%)")],
      [30.55, pose(1, "translateY(0)")],
      [32.0, pose(0, "translateY(-108%)")],
    ],
  ],
  [
    ".orbit-note-0",
    [
      [0, opacity(0)],
      [12.8, pose(0, "translateX(-12%)")],
      [13.5, pose(1, "translateX(0)")],
      [14.65, opacity(1)],
      [15.2, opacity(0)],
    ],
  ],
  [
    ".orbit-note-1",
    [
      [0, opacity(0)],
      [14.9, pose(0, "translateX(12%)")],
      [15.55, pose(1, "translateX(0)")],
      [16.95, opacity(1)],
      [17.42, opacity(0)],
    ],
  ],
  [
    ".orbit-note-2",
    [
      [0, opacity(0)],
      [17.12, pose(0, "translateY(14%)")],
      [17.87, pose(1, "translateY(0)")],
      [18.97, opacity(1)],
      [19.46, opacity(0)],
    ],
  ],
  [
    ".agent-scene",
    [
      [0, opacity(0)],
      [19.45, pose(0, "translateY(6%)")],
      [20.18, pose(1, "translateY(0)")],
      [21.6, pose(1, "translateY(0)")],
      [22.5, pose(0, "translateY(-9%)")],
    ],
  ],
  [
    ".record-scene",
    [
      [0, opacity(0)],
      [21.88, pose(0, "translateY(5%)")],
      [22.87, pose(1, "translateY(0)")],
      [27.17, pose(1, "translateY(0)")],
      [28.05, pose(0, "translateY(-8%)")],
    ],
  ],
  [
    ".record-word",
    [
      [0, { clipPath: "inset(0 100% 0 0)" }],
      [22, { clipPath: "inset(0 100% 0 0)" }],
      [23.55, { clipPath: "inset(0 0% 0 0)" }],
    ],
  ],
  [
    ".radial-scene",
    [
      [0, opacity(0)],
      [27.55, opacity(0)],
      [28.38, opacity(1)],
      [37.93, opacity(1)],
      [38.79, opacity(0)],
    ],
  ],
  [
    ".radial-rays",
    [
      [27.65, pose(0, "scale(.27) rotate(-18deg)")],
      [29.5, pose(1, "scale(.68) rotate(-7deg)")],
      [32.9, pose(1, "scale(1) rotate(0deg)")],
      [34.2, opacity(1)],
      [35.68, pose(0, "scale(.75) rotate(8deg)")],
    ],
  ],
  [
    ".radial-core",
    [
      [28, { filter: "grayscale(1) contrast(.3) brightness(2.2)", transform: "scale(.75)" }],
      [31.25, { filter: "grayscale(1) contrast(.3) brightness(2.2)", transform: "scale(.9)" }],
      [33.46, { filter: "grayscale(0) contrast(1) brightness(1)", transform: "scale(1)" }],
    ],
  ],
  [
    ".end-monogram",
    [
      [0, opacity(0)],
      [35.2, pose(0, "scale(.85)")],
      [36.27, pose(1, "scale(1)")],
      [37.85, opacity(1)],
      [38.6, opacity(0)],
    ],
  ],
];

function chapterAt(t: number) {
  if (t < 2.17 || t >= 38.55) return 0;
  if (t < 9.56) return 1;
  if (t < 19.67) return 2;
  if (t < 22.13) return 3;
  if (t < 27.77) return 4;
  return 5;
}

export function useFilmClock(
  stage: RefObject<HTMLDivElement | null>,
  scrub: RefObject<HTMLInputElement | null>,
  counter: RefObject<HTMLOutputElement | null>,
) {
  const cursor = useRef(0),
    playing = useRef(false);
  const animations = useRef<Animation[]>([]);
  const [running, setRunning] = useState(false),
    [chapter, setChapter] = useState(0);
  const currentChapter = useRef(0);
  const draw = useCallback(
    (time: number) => {
      const t = (time + duration) % duration;
      cursor.current = t;
      for (const a of animations.current) a.currentTime = t * 1000;
      if (scrub.current) scrub.current.value = String(t);
      if (counter.current)
        counter.current.value =
          Math.max(0, Math.min(100, Math.floor((t - 28) * 12.1)))
            .toString()
            .padStart(3, "0") + "%";
      const next = chapterAt(t);
      if (next !== currentChapter.current) {
        currentChapter.current = next;
        setChapter(next);
      }
    },
    [scrub, counter],
  );
  const play = useCallback((on: boolean) => {
    playing.current = on;
    setRunning(on);
  }, []);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const items: Animation[] = [];
    for (const [selector, cues] of tracks) {
      const node = el.querySelector<HTMLElement>(selector);
      if (!node) continue;
      const keys = cues.map(([sec, style]) => ({
        ...style,
        offset: sec / duration,
        easing: "cubic-bezier(.4,0,.2,1)",
      }));
      if (cues[0][0] > 0) keys.unshift({ ...keys[0], offset: 0 });
      if (cues.at(-1)![0] < duration) keys.push({ ...keys.at(-1)!, offset: 1 });
      const a = node.animate(keys, { duration: duration * 1000, fill: "both" });
      a.pause();
      items.push(a);
    }
    animations.current = items;
    draw(0);
    play(!media.matches);
    const preference = () => {
      if (media.matches) play(false);
    };
    media.addEventListener("change", preference);
    return () => {
      items.forEach((a) => a.cancel());
      animations.current = [];
      media.removeEventListener("change", preference);
    };
  }, [stage, draw, play]);
  useEffect(() => {
    if (!running) return;
    let frame = 0,
      last = performance.now();
    function tick(time: number) {
      if (!playing.current || document.hidden) return;
      draw(cursor.current + (time - last) / 1000);
      last = time;
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      cancelAnimationFrame(frame);
      last = performance.now();
      if (!document.hidden) frame = requestAnimationFrame(tick);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [running, draw]);
  const seek = useCallback(
    (t: number) => {
      play(false);
      draw(t);
    },
    [draw, play],
  );
  const toggle = useCallback(() => play(!playing.current), [play]);
  return { chapter, running, seek, toggle, play };
}
