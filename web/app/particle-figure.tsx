"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Renders an image as horizontal scan lines. Lines slide in from alternating
 * sides on load, bend around the pointer like a lens (breaking their
 * parallelness) and slide apart as the presentation scrolls.
 *
 * Performance model: every opaque run of each row becomes one thin ribbon
 * (a triangle strip), uploaded to the GPU once. Each frame the CPU only sets a
 * few uniforms and issues a single draw call; the vertex shader bends, tilts
 * and moves the ribbons. Only the pixels the lines cover are shaded. The loop
 * sleeps whenever the figure is off-screen, fully scattered or the tab is
 * hidden. Without WebGL, or with reduced motion, the plain image is shown.
 */

// The canvas bleeds past the figure's box so lines can slide out of it.
// Keep in sync with `.particle-canvas` in workspace.css.
const BLEED_X = 0.6,
  BLEED_Y = 0.35;
const INTRO_MS = 1800;
/** Target number of scan lines across the figure's height. */
const ROWS = 130;

const vertexShader = `
attribute vec2 aHome;
attribute vec2 aDir;
attribute float aSlide;
attribute float aSeed;
attribute float aSide;
attribute vec4 aColor;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uPointerStrength;
uniform float uRadius;
uniform float uIntro;
uniform float uScatter;
uniform float uTime;
uniform float uHalfWidth;
uniform float uDpr;
varying vec4 vColor;
varying float vEdge;

// Vertical displacement: a lens that pushes lines apart around the pointer,
// plus a faint travelling wave so the lines never look frozen.
float field(vec2 p) {
  vec2 d = p - uPointer;
  float g = exp(-dot(d, d) / (uRadius * uRadius));
  float lens = d.y * g * 1.25 * uPointerStrength;
  float wave = sin(p.x * 0.03 + uTime * 1.3 + p.y * 0.045) * 0.55;
  return lens + wave;
}

void main() {
  // Lines slide sideways into place, staggered per run.
  float intro = clamp((uIntro - aSeed * 0.45) / 0.55, 0.0, 1.0);
  intro = 1.0 - pow(1.0 - intro, 3.0);
  vec2 p = aHome + vec2(aSlide * (1.0 - intro), 0.0);

  // Lines slide apart as the visitor scrolls.
  float s = clamp(uScatter * 1.3 - aSeed * 0.3, 0.0, 1.0);
  s = s * s * (3.0 - 2.0 * s);
  p += aDir * s;

  // Bend the line, then offset this vertex along the bent line's normal.
  float slope = (field(p + vec2(1.0, 0.0)) - field(p - vec2(1.0, 0.0))) * 0.5;
  p.y += field(p);
  vec2 normal = normalize(vec2(-slope, 1.0));
  // Grow the ribbon by one device pixel so the fragment shader can antialias.
  p += normal * aSide * (uHalfWidth + 1.0 / uDpr);

  vec2 clip = p / uResolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vEdge = aSide;
  vColor = vec4(aColor.rgb, aColor.a * (1.0 - s * 0.5));
}`;

const fragmentShader = `
precision mediump float;
// Separate names from the vertex uniforms: precisions differ between stages.
uniform float uLineHalf;
uniform float uPixelRatio;
varying vec4 vColor;
varying float vEdge;
void main() {
  // Distance from the line centre in device pixels; smooth one-pixel edge.
  float outer = (uLineHalf + 1.0 / uPixelRatio) * uPixelRatio;
  float d = abs(vEdge) * outer;
  float coverage = clamp(uLineHalf * uPixelRatio - d + 0.5, 0.0, 1.0);
  float a = vColor.a * coverage;
  gl_FragColor = vec4(vColor.rgb * a, a);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    if (process.env.NODE_ENV !== "production")
      console.warn("ParticleFigure shader:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/** Fewer, thicker lines on weaker devices or with Data Saver on. */
function rowCount() {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  let rows = ROWS;
  if ((nav.hardwareConcurrency ?? 8) <= 4) rows *= 0.8;
  if (nav.connection?.saveData) rows *= 0.75;
  return rows;
}

export default function ParticleFigure({
  src,
  scatterFrom = 0.25,
  scatterTo = 2.6,
  timeline = 37.2,
}: {
  src: string;
  /** Presentation seconds where scattering starts and completes. */
  scatterFrom?: number;
  scatterTo?: number;
  /** Seconds the stage's data-progress (0–1) maps onto. */
  timeline?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  // The plain image only appears when the lines can't be drawn (no WebGL,
  // reduced motion, a lost context or a very slow load), never as a preview.
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setFallback(true);
      return;
    }
    const giveUp = window.setTimeout(() => setFallback(true), 2500);
    const unsupported = () => {
      window.clearTimeout(giveUp);
      setFallback(true);
    };
    const gl = el.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    if (!gl) return unsupported();

    const vs = compile(gl, gl.VERTEX_SHADER, vertexShader);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentShader);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return unsupported();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (process.env.NODE_ENV !== "production")
        console.warn("ParticleFigure link:", gl.getProgramInfoLog(program));
      return unsupported();
    }
    gl.useProgram(program);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    const u = (name: string) => gl.getUniformLocation(program, name);
    const uniforms = {
      resolution: u("uResolution"),
      pointer: u("uPointer"),
      strength: u("uPointerStrength"),
      radius: u("uRadius"),
      intro: u("uIntro"),
      scatter: u("uScatter"),
      time: u("uTime"),
      halfWidth: u("uHalfWidth"),
      dpr: u("uDpr"),
      lineHalf: u("uLineHalf"),
      pixelRatio: u("uPixelRatio"),
    };
    const geometry = gl.createBuffer();
    const colors = gl.createBuffer();
    const attr = (name: string) => gl.getAttribLocation(program, name);
    const aHome = attr("aHome"),
      aDir = attr("aDir"),
      aSlide = attr("aSlide"),
      aSeed = attr("aSeed"),
      aSide = attr("aSide"),
      aColor = attr("aColor");

    const stage = el.closest<HTMLElement>(".film-stage");
    const image = new Image();
    image.decoding = "async";
    // Build the lines once the page has hydrated and gone idle, so the
    // image sampling and shader setup don't compete with first load.
    const idle = typeof window.requestIdleCallback === "function";
    const startLines = () => {
      image.src = src;
    };
    const startId = idle
      ? window.requestIdleCallback(startLines, { timeout: 1200 })
      : window.setTimeout(startLines, 300);

    let width = 1,
      height = 1,
      mx = 0,
      my = 0,
      bw = 1,
      bh = 1,
      count = 0,
      dpr = 1;
    let introStart = 0;
    let scatter = 0;
    const pointer = { x: -1e4, y: -1e4, tx: -1e4, ty: -1e4, strength: 0, inside: false };
    let frame = 0,
      running = false,
      visible = true,
      last = 0,
      built = false;

    function build() {
      bw = Math.max(1, box!.clientWidth);
      bh = Math.max(1, box!.clientHeight);
      mx = bw * BLEED_X;
      my = bh * BLEED_Y;
      width = bw + mx * 2;
      height = bh + my * 2;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      el!.width = Math.round(width * dpr);
      el!.height = Math.round(height * dpr);
      gl!.viewport(0, 0, el!.width, el!.height);

      // object-fit: contain inside the un-bled box.
      const scale = Math.min(bw / image.naturalWidth, bh / image.naturalHeight);
      const fw = image.naturalWidth * scale,
        fh = image.naturalHeight * scale;
      const ox = mx + (bw - fw) / 2,
        oy = my + (bh - fh) / 2;
      const sample = document.createElement("canvas");
      sample.width = Math.max(1, Math.round(fw));
      sample.height = Math.max(1, Math.round(fh));
      const sctx = sample.getContext("2d", { willReadFrequently: true });
      if (!sctx) return;
      sctx.drawImage(image, 0, 0, sample.width, sample.height);
      const data = sctx.getImageData(0, 0, sample.width, sample.height).data;

      const rowGap = Math.max(2.6, fh / rowCount());
      // Vertices along each line; the lens is smooth so this can be sparse.
      const step = Math.max(2, rowGap * 0.75);
      const spread = Math.max(bw, bh);

      // Interleaved: home.xy, dir.xy, slide, seed, side (7 floats) + RGBA bytes.
      const geo: number[] = [];
      const col: number[] = [];
      let previous: number[] | null = null;
      let previousColor: number[] | null = null;
      const push = (v: number[], c: number[]) => {
        for (const value of v) geo.push(value);
        for (const value of c) col.push(value);
      };

      let row = 0;
      for (let y = rowGap / 2; y < sample.height; y += rowGap, row++) {
        // Same bottom fade as the static image's mask.
        const fade = Math.min(1, Math.max(0, (0.99 - y / sample.height) / 0.21));
        const iy = Math.floor(y);
        const side = row % 2 ? 1 : -1;
        let run: { x: number; c: number[] }[] = [];
        const flush = () => {
          if (run.length < 2) {
            run = [];
            return;
          }
          // One direction per run keeps each line intact as it moves.
          const slide = side * (0.4 + Math.random() * 0.5) * spread;
          const seed = Math.random();
          const dx = side * (0.45 + Math.random() * 0.6) * spread,
            dy = (Math.random() - 0.5) * bh * 0.35;
          const first = run[0];
          // Degenerate join from the previous run: repeat its last vertex and
          // this run's first, so a single strip needs no restart.
          if (previous && previousColor) {
            push(previous, previousColor);
            push([first.x + ox, y + oy, dx, dy, slide, seed, -1], first.c);
          }
          for (const point of run) {
            push([point.x + ox, y + oy, dx, dy, slide, seed, -1], point.c);
            push([point.x + ox, y + oy, dx, dy, slide, seed, 1], point.c);
          }
          const end = run[run.length - 1];
          previous = [end.x + ox, y + oy, dx, dy, slide, seed, 1];
          previousColor = end.c;
          run = [];
        };
        for (let x = 0; x <= sample.width; x += step) {
          const ix = Math.min(sample.width - 1, Math.floor(x));
          const i = (iy * sample.width + ix) * 4;
          const alpha = data[i + 3] * fade;
          if (alpha < 40) {
            flush();
            continue;
          }
          run.push({ x, c: [data[i], data[i + 1], data[i + 2], Math.round(alpha)] });
        }
        flush();
      }

      count = col.length / 4;
      const stride = 7 * 4;
      gl!.bindBuffer(gl!.ARRAY_BUFFER, geometry);
      gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array(geo), gl!.STATIC_DRAW);
      gl!.enableVertexAttribArray(aHome);
      gl!.vertexAttribPointer(aHome, 2, gl!.FLOAT, false, stride, 0);
      gl!.enableVertexAttribArray(aDir);
      gl!.vertexAttribPointer(aDir, 2, gl!.FLOAT, false, stride, 8);
      gl!.enableVertexAttribArray(aSlide);
      gl!.vertexAttribPointer(aSlide, 1, gl!.FLOAT, false, stride, 16);
      gl!.enableVertexAttribArray(aSeed);
      gl!.vertexAttribPointer(aSeed, 1, gl!.FLOAT, false, stride, 20);
      gl!.enableVertexAttribArray(aSide);
      gl!.vertexAttribPointer(aSide, 1, gl!.FLOAT, false, stride, 24);
      gl!.bindBuffer(gl!.ARRAY_BUFFER, colors);
      gl!.bufferData(gl!.ARRAY_BUFFER, new Uint8Array(col), gl!.STATIC_DRAW);
      gl!.enableVertexAttribArray(aColor);
      gl!.vertexAttribPointer(aColor, 4, gl!.UNSIGNED_BYTE, true, 0, 0);

      gl!.uniform2f(uniforms.resolution, width, height);
      // Gaussian lens radius; the visible bend reaches roughly twice this.
      gl!.uniform1f(uniforms.radius, Math.max(26, bw * 0.06));
      const half = Math.max(0.5, rowGap * 0.17);
      gl!.uniform1f(uniforms.halfWidth, half);
      gl!.uniform1f(uniforms.lineHalf, half);
      gl!.uniform1f(uniforms.dpr, dpr);
      gl!.uniform1f(uniforms.pixelRatio, dpr);
      built = true;
    }

    // Read the true scroll position (not the stage's eased progress) so the
    // sleep/wake decision never lags behind the visitor; we smooth it ourselves.
    // Track geometry is measured once (and on resize), so each frame only
    // reads scrollY and never forces a layout.
    const track = stage?.parentElement ?? null;
    let trackTop = 0,
      travel = 1;
    function measureTrack() {
      if (!stage || !track) return;
      trackTop = track.getBoundingClientRect().top + window.scrollY;
      travel = Math.max(1, track.offsetHeight - stage.offsetHeight);
    }
    measureTrack();
    const trackSize = new ResizeObserver(measureTrack);
    if (track) trackSize.observe(track);
    function targetScatter() {
      let ratio = Number(stage?.dataset.progress ?? 0);
      if (stage && track)
        ratio = Math.min(1, Math.max(0, (window.scrollY - trackTop) / travel));
      const progress = ratio * timeline;
      const s = Math.min(1, Math.max(0, (progress - scatterFrom) / (scatterTo - scatterFrom)));
      return s * s * (3 - 2 * s);
    }

    function tick(now: number) {
      frame = 0;
      if (!built) return;
      const dt = last ? Math.min(64, now - last) : 16;
      last = now;
      const intro = Math.min(1, (now - introStart) / INTRO_MS);
      // Light, frame-rate independent smoothing on top of the stage's own easing.
      const goal = targetScatter();
      scatter += (goal - scatter) * (1 - Math.exp(-dt / 70));
      if (Math.abs(goal - scatter) < 0.0005) scatter = goal;
      const follow = 1 - Math.exp(-dt / 55);
      pointer.x += (pointer.tx - pointer.x) * follow;
      pointer.y += (pointer.ty - pointer.y) * follow;
      pointer.strength += ((pointer.inside ? 1 : 0) - pointer.strength) * (1 - Math.exp(-dt / 160));

      gl!.clear(gl!.COLOR_BUFFER_BIT);
      gl!.uniform1f(uniforms.time, now / 1000);
      gl!.uniform1f(uniforms.intro, intro);
      gl!.uniform1f(uniforms.scatter, scatter);
      gl!.uniform2f(uniforms.pointer, pointer.x, pointer.y);
      gl!.uniform1f(uniforms.strength, pointer.strength);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, count);

      // Sleep once nothing is visible; scroll, pointer and visibility wake us.
      const gone = scatter >= 0.999 && goal >= 1;
      if (visible && !document.hidden && !gone) frame = requestAnimationFrame(tick);
      else {
        running = false;
        last = 0;
      }
    }

    function wake() {
      if (running || !built || !visible || document.hidden) return;
      if (scatter >= 0.999 && targetScatter() >= 1) return;
      running = true;
      frame = requestAnimationFrame(tick);
    }

    function move(e: PointerEvent) {
      const rect = el!.getBoundingClientRect();
      if (!rect.width) return;
      // Map through the parent's animated scale back to layout pixels.
      const x = ((e.clientX - rect.left) / rect.width) * width;
      const y = ((e.clientY - rect.top) / rect.height) * height;
      pointer.inside = x > mx - 80 && y > my - 80 && x < mx + bw + 80 && y < my + bh + 80;
      if (pointer.inside && pointer.strength < 0.01) {
        pointer.x = x;
        pointer.y = y;
      }
      pointer.tx = x;
      pointer.ty = y;
      wake();
    }
    const leave = () => {
      pointer.inside = false;
      wake();
    };
    // Touch: a tap bends the lines where the finger lands; lifting the finger
    // (or the browser taking over to scroll) lets them settle back.
    const touchEnd = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") leave();
    };
    const onVisibility = () => wake();

    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      wake();
    });
    let resizeTimer = 0;
    const resize = new ResizeObserver(() => {
      if (!built) return;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        build();
        wake();
      }, 150);
    });
    const lost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(frame);
      running = false;
      built = false;
      setReady(false);
      setFallback(true);
    };

    image.onload = () => {
      build();
      if (!built) return;
      window.clearTimeout(giveUp);
      introStart = performance.now();
      setReady(true);
      seen.observe(el);
      resize.observe(box);
      wake();
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", move, { passive: true });
    window.addEventListener("pointerup", touchEnd, { passive: true });
    window.addEventListener("pointercancel", touchEnd, { passive: true });
    window.addEventListener("scroll", wake, { passive: true });
    document.addEventListener("pointerleave", leave);
    document.addEventListener("visibilitychange", onVisibility);
    el.addEventListener("webglcontextlost", lost);
    return () => {
      if (idle) window.cancelIdleCallback(startId);
      else window.clearTimeout(startId);
      window.clearTimeout(giveUp);
      cancelAnimationFrame(frame);
      window.clearTimeout(resizeTimer);
      seen.disconnect();
      resize.disconnect();
      trackSize.disconnect();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", move);
      window.removeEventListener("pointerup", touchEnd);
      window.removeEventListener("pointercancel", touchEnd);
      window.removeEventListener("scroll", wake);
      document.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", onVisibility);
      el.removeEventListener("webglcontextlost", lost);
      image.onload = null;
      gl.deleteBuffer(geometry);
      gl.deleteBuffer(colors);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [src, scatterFrom, scatterTo, timeline]);

  return (
    <>
      <img
        alt=""
        draggable={false}
        src={src}
        className={
          "particle-fallback" +
          (ready ? " hidden" : fallback ? " shown" : "")
        }
      />
      <noscript>
        <style>{".hero-figure .particle-fallback{visibility:visible;opacity:1}"}</style>
      </noscript>
      <canvas
        ref={canvas}
        className={"particle-canvas" + (ready ? " ready" : "")}
        aria-hidden="true"
      />
    </>
  );
}
