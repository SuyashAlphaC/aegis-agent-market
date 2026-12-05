"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

const duration = 39.6;
// Hold the closing mark at the bottom of the landing page.
const end = 37.2;
/**
 * The timeline is split across two stages on the page. The opening stage plays
 * the hero through the record scene, then the console sections scroll past,
 * and the closing stage plays the calibration scene at the very end.
 */
export const OPENING_END = 23;
export const CLOSING_START = 27.6;
export const TIMELINE_END = end;
export type SceneRange = { start: number; stop: number };
const fullRange: SceneRange = { start: 0, stop: end };
export const chapters = [
  { name: "Overview", time: 0 },
  { name: "Wallet", time: 3.6 },
  { name: "Verification", time: 17.6 },
  { name: "Agents", time: 20.2 },
  { name: "Record", time: 24 },
  { name: "Calibration", time: 33.4 },
] as const;

type Cue = readonly [seconds: number, frame: Keyframe];
type Track = readonly [selector: string, cues: readonly Cue[]];
const opacity = (value: number): Keyframe => ({ opacity: value });
const pose = (alpha: number, transform: string): Keyframe => ({
  opacity: alpha,
  transform,
});

// Seconds follow the presentation inside the supplied recording. Keep stage
// centering on the parents so the same trajectories work in portrait and landscape.
const tracks: Track[] = [
  [
    ".hero-copy",
    [
      // Hidden on the opening hero; the notes belong to the wallet (phone) scene.
      [0, opacity(0)],
      [2.8, opacity(0)],
      [3.5, opacity(1)],
      [8.55, opacity(1)],
      [9.6, opacity(0)],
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
    // The two words beside the head leave with the wordmark.
    ".hero-flank",
    [
      [0, pose(1, "translateY(0)")],
      [0.55, pose(1, "translateY(0)")],
      [1.5, pose(0, "translateY(-12%)")],
      [38.1, pose(0, "translateY(-12%)")],
      [39.4, pose(1, "translateY(0)")],
    ],
  ],
  [
    ".hero-word",
    [
      // Leaves completely before the phone starts rising at 1.82s.
      [0, pose(1, "translateY(0)")],
      [0.55, pose(1, "translateY(0)")],
      [1.75, pose(0, "translateY(105%)")],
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
      // A circle grows from the centre to cover the screen, and shrinks
      // back to nothing when the scene ends.
      [9.9, { transform: "scale(.08)" }],
      [11.05, { transform: "scale(1.65)" }],
      [19.3, { transform: "scale(1.65)" }],
      [20.02, { transform: "scale(0)" }],
    ],
  ],
  // The dark scene: wordmark, then copy, then three boxes in turn; all stay
  // until the scene ends and leave together.
  [
    ".record-scene",
    [
      [0, pose(0, "translateY(3%)")],
      [10.8, pose(0, "translateY(3%)")],
      [11.4, pose(1, "translateY(0)")],
      [18.5, pose(1, "translateY(0)")],
      [19.25, pose(0, "translateY(-4%)")],
    ],
  ],
  [
    ".record-word",
    [
      // Negative insets leave room for the blue glow around the letters.
      [0, { clipPath: "inset(-150% 100% -150% -8%)" }],
      [11.1, { clipPath: "inset(-150% 100% -150% -8%)" }],
      [12.5, { clipPath: "inset(-150% -8% -150% -8%)" }],
    ],
  ],
  [
    ".record-copy",
    [
      [0, pose(0, "translateY(10px)")],
      [12.3, pose(0, "translateY(10px)")],
      [13, pose(1, "translateY(0)")],
    ],
  ],
  [
    ".orbit-note-0",
    [
      [0, pose(0, "translateY(18px)")],
      [13.4, pose(0, "translateY(18px)")],
      [14.2, pose(1, "translateY(0)")],
      [18.5, pose(1, "translateY(0)")],
      [19.25, pose(0, "translateY(-12px)")],
    ],
  ],
  [
    ".orbit-note-1",
    [
      [0, pose(0, "translateY(18px)")],
      [14.8, pose(0, "translateY(18px)")],
      [15.6, pose(1, "translateY(0)")],
      [18.5, pose(1, "translateY(0)")],
      [19.25, pose(0, "translateY(-12px)")],
    ],
  ],
  [
    ".orbit-note-2",
    [
      [0, pose(0, "translateY(18px)")],
      [16.2, pose(0, "translateY(18px)")],
      [17, pose(1, "translateY(0)")],
      [18.5, pose(1, "translateY(0)")],
      [19.25, pose(0, "translateY(-12px)")],
    ],
  ],
  [
    ".agent-scene",
    [
      // Holds until the opening stage ends, then the console scrolls in.
      [0, opacity(0)],
      [19.45, pose(0, "translateY(6%)")],
      [20.18, pose(1, "translateY(0)")],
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
  // Loading ring: draws one lap from 12 o'clock around the mark, then pulses
  // out before the mark moves aside.
  [
    ".loading-rings",
    [
      [0, pose(0, "scale(.92)")],
      [30.2, pose(0, "scale(.92)")],
      [30.7, pose(1, "scale(1)")],
      [34.9, pose(1, "scale(1)")],
      [35.15, pose(1, "scale(1.04)")],
      [35.6, pose(0, "scale(1.08)")],
    ],
  ],
  [
    ".ring-arc-0",
    [
      // One lap from 12 o'clock, then it holds closed. Hidden until it starts
      // drawing so the round end-cap never shows as a dot.
      [0, { strokeDashoffset: "100", opacity: 0 }],
      [30.5, { strokeDashoffset: "100", opacity: 0 }],
      [30.6, { strokeDashoffset: "99", opacity: 1 }],
      [34.4, { strokeDashoffset: "0", opacity: 1 }],
    ],
  ],
  [
    ".radial-core",
    [
      [
        28,
        {
          filter:
            "grayscale(1) contrast(.3) brightness(2.2) drop-shadow(0 0 0px rgba(4, 89, 208, 0))",
          transform: "scale(.75)",
        },
      ],
      [
        31.25,
        {
          filter:
            "grayscale(1) contrast(.3) brightness(2.2) drop-shadow(0 0 0px rgba(4, 89, 208, 0))",
          transform: "scale(.9)",
        },
      ],
      [
        33.46,
        {
          filter:
            "grayscale(0) contrast(1) brightness(1) drop-shadow(0 0 22px rgba(4, 89, 208, 0.85))",
          transform: "scale(1)",
        },
      ],
      // Glows while the rings load, then settles to plain black, no glow,
      // as it moves beside the menu.
      [
        35.2,
        {
          filter:
            "grayscale(0) contrast(1) brightness(1) drop-shadow(0 0 22px rgba(4, 89, 208, 0.85))",
          transform: "scale(1)",
        },
      ],
      [
        36.4,
        {
          filter:
            "grayscale(1) contrast(1) brightness(0.12) drop-shadow(0 0 0px rgba(4, 89, 208, 0))",
          transform: "scale(1)",
        },
      ],
    ],
  ],
  // Closing: once the rings close, the mark moves aside and the menu appears.
  [
    ".radial-hub",
    [
      [0, { transform: "translate(0, 0) scale(1)" }],
      [35.2, { transform: "translate(0, 0) scale(1)" }],
      [
        36.4,
        {
          transform:
            "translate(var(--hub-x), var(--hub-y)) scale(var(--hub-scale))",
        },
      ],
    ],
  ],
  [
    ".closing-menu",
    [
      [0, pose(0, "translateX(28px)")],
      [35.8, pose(0, "translateX(28px)")],
      [36.9, pose(1, "translateX(0)")],
    ],
  ],
  [
    // Fades in with the menu.
    ".closing-copyright",
    [
      [0, opacity(0)],
      [35.8, opacity(0)],
      [36.9, opacity(1)],
    ],
  ],
];

function chapterAt(t: number) {
  if (t < 2.17) return 0;
  if (t < 9.56) return 1;
  if (t < 19.67) return 2;
  // Agents is the last chapter of the opening stage.
  if (t <= OPENING_END) return 3;
  if (t < 27.77) return 4;
  return 5;
}

// Time of the last Back/Forward navigation inside the app.
let lastHistoryMove = -Infinity;
if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    lastHistoryMove = performance.now();
  });

export function useScrollScenes(
  stage: RefObject<HTMLElement | null>,
  range: SceneRange = fullRange,
) {
  const { start, stop } = range;
  const [chapter, setChapter] = useState(0);
  const snap = useRef(false);
  const seek = useCallback(
    (time: number) => {
      const el = stage.current;
      if (!el || !el.parentElement) return;
      const rect = el.parentElement.getBoundingClientRect();
      snap.current = true;
      window.scrollTo({
        top:
          window.scrollY +
          rect.top +
          Math.min(1, Math.max(0, (time - start) / (stop - start))) *
            (rect.height - el.offsetHeight),
        behavior: "instant",
      });
    },
    [stage, start, stop],
  );
  useEffect(() => {
    const el = stage.current,
      track = el?.parentElement;
    if (!el || !track) return;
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
    let rendered: number | null = null;
    let previousTime = 0;
    // Arriving with Back/Forward, the browser restores the old position a
    // moment after the page mounts. Land on it instead of replaying the film.
    const restoring =
      performance.now() - lastHistoryMove < 1500 ||
      (performance.getEntriesByType("navigation")[0] as
        | PerformanceNavigationTiming
        | undefined)?.type === "back_forward";
    const snapUntil = restoring ? performance.now() + 1200 : 0;
    let pending = 0;
    function draw(timestamp: number) {
      pending = 0;
      if (!el || !track) return;
      const rect = track.getBoundingClientRect();
      const distance = Math.max(1, rect.height - el.offsetHeight);
      // Fractional svh heights can leave the page's maximum scroll a sub-pixel
      // short of the track's end; snap within a pixel so both ends are reached.
      const travelled = -rect.top;
      const target =
        travelled >= distance - 1
          ? 1
          : travelled <= 1
            ? 0
            : Math.min(1, travelled / distance);
      const restored = timestamp < snapUntil;
      if (rendered === null || media.matches || snap.current || restored) {
        rendered = target;
        snap.current = false;
      } else {
        // Frame-rate-independent easing absorbs discrete wheel steps without hijacking scroll.
        const elapsed = Math.min(64, timestamp - previousTime);
        rendered += (target - rendered) * (1 - Math.exp(-elapsed / 85));
        if (Math.abs(target - rendered) < 0.00005) rendered = target;
      }
      previousTime = timestamp;
      const progress = rendered;
      const time = start + progress * (stop - start);
      const next = chapterAt(time);
      const frame = media.matches && progress < 1 ? chapters[next].time : time;
      for (const animation of items) animation.currentTime = frame * 1000;
      el.dataset.progress = progress.toFixed(4);
      setChapter(next);
      if (progress !== target) schedule();
    }
    function schedule() {
      if (!pending)
        pending = requestAnimationFrame(draw);
    }
    draw(performance.now());
    const size = new ResizeObserver(schedule);
    size.observe(track);
    size.observe(el);
    window.addEventListener("scroll", schedule, { passive: true });
    media.addEventListener("change", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      media.removeEventListener("change", schedule);
      size.disconnect();
      cancelAnimationFrame(pending);
      items.forEach((a) => a.cancel());
    };
  }, [stage, start, stop]);
  return { chapter, seek };
}
