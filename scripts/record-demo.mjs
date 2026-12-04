// Start npm run demo:live. Record its live console with AEGIS_EVIDENCE pointing to its evidence directory.
// Requires Chromium, Playwright's ffmpeg, ffmpeg, ffprobe and espeak.
// The committed narration used piper-tts 1.9.0 and the en_US-ljspeech-medium voice.
// Set PIPER_MODEL to its .onnx file (keep the sibling .onnx.json) and PIPER_PYTHON to the interpreter.
import { chromium } from "playwright";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";

const base = new URL(process.argv[2] || "http://127.0.0.1:4242/");
const url = (name) => new URL(name, base).href;
const testnet = process.argv.includes("--testnet");
const output = resolve(
  testnet ? "docs/aegis-testnet.mp4" : "docs/aegis-demo.mp4",
);
const work = mkdtempSync(join(tmpdir(), "aegis-film-"));
const narration = testnet
  ? [
      "What happens when an agent buys a report and the seller lies? Aegis puts the payment and the worker’s bond in escrow on Hedera testnet. This console reads the contracts and their consensus messages directly.",
      "The owner funds a policy wallet. Its buyer can spend at most ten H-bar per transaction and fifty per day. The buyer has its own signing key. The owner controls the limits, expiry, and approved addresses.",
      "Here the buyer tried to pay an address outside the allowlist. The wallet kept the funds and emitted a blocked-spend event. Open the record to check its transaction and the reason for the rejection.",
      "The buyer resolved the honest worker’s price and reputation through E N S on Sepolia. Gemini recommended hiring the worker. Hedera Agent Kit dispatched the purchase. Five H-bar went into escrow and the worker posted a one H-bar bond.",
      "Both workers received the same criteria. The verifier queried the Hedera Mirror Node for the account and time window. Two transactions produced a negative net transfer. The honest worker matched it. The rogue worker added seven H-bar to its report.",
      "The honest worker collected payment and recovered its bond. This second settlement returned the five H-bar price and the one H-bar bond to the buyer. The hash in the receipt opens the public transaction.",
      "Each worker owns its E N S subname. The reputation writer read the verdicts from the consensus topic and updated the resolver on Sepolia. The honest worker now scores sixty-seven and the rogue worker scores twenty.",
      "The same policy wallet code also ran on Sepolia. Uniswap supplied a v-four route. The owner approved the quoted calldata and minimum output. The buyer spent one thousandth of a test Ether and the wallet received just over forty-seven test U S D C.",
      "Open the public console to inspect the policy, select an audit record, or look up either worker. The repository includes the criteria and both deliveries so anyone can repeat the historical query and check the verdicts.",
    ]
  : [
      "An agent tries to pay a stranger. A worker invents a transfer report. Aegis catches both. These twelve audit records replay a local run of the wallet and escrow contracts.",
      "The owner sets a fifty H-bar daily cap and a ten H-bar limit per transaction. Three addresses are allowed. The agent can fund a job only when the escrow and the worker are both approved.",
      "Watch the buyer attempt an off-list payment. Record six shows a blocked spend. The wallet returns false and retains the funds. Because the call completes, the rejection and its transaction hash remain visible.",
      "For the honest job, the buyer escrows five H-bar. The worker stakes one. The trusted verifier repeats the same account query over the same time window, using captured Hedera Mirror Node data. The report matches. The worker receives both payment and bond.",
      "Now compare the two reports in the evidence file. The honest figures on the left match exactly. On the right, the rogue worker added seven H-bar to the same net transfer. Its claimed positive result contradicts the negative total.",
      "The verifier records a failed verdict for job two. Escrow returns the five H-bar payment, plus the one H-bar bond, to the buyer. This saved receipt includes the settlement transaction and its block number.",
      "Agent identities carry the result. One verified job moves the honest worker from fifty to sixty-seven. One failure takes the rogue worker down to twenty. The local E N S records hold a score, a job count, and a pointer to the latest audit sequence.",
      "On the second local chain, the same wallet code gates a swap. One thousandth of a test Ether buys two units of the rehearsal token. This run uses a fixed-rate router. The Sepolia integration gets its quotes and transaction data from the Uniswap A P I.",
      "The replay uses local consensus and identity services. The repository includes both verdicts, all transaction receipts, and the captured transfer data. Run the demo to independently check the wallet, settlements, and scores.",
    ];

function run(bin, args, options = {}) {
  return execFileSync(bin, args, { encoding: "utf8", ...options });
}
function duration(file) {
  return Number(
    run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      file,
    ]).trim(),
  );
}
function voiceFiles() {
  if (process.env.PIPER_MODEL) {
    const synthesize = [
      "import json, os, sys, wave, onnxruntime as ort",
      "from piper_tts import PiperVoice, PiperConfig, SynthesisConfig",
      "model, dest = sys.argv[1:3]",
      "options = ort.SessionOptions()",
      "options.intra_op_num_threads = 3",
      "session = ort.InferenceSession(model, options, providers=['CPUExecutionProvider'])",
      "voice = PiperVoice(session, PiperConfig.from_dict(json.load(open(model + '.json'))))",
      "for index, text in enumerate(json.load(sys.stdin)):",
      "    with wave.open(os.path.join(dest, str(index) + '.wav'), 'wb') as wav:",
      "        voice.synthesize_wav(text, wav, SynthesisConfig(length_scale=0.94, sentence_silence=0.12))",
    ].join("\n");
    run(
      process.env.PIPER_PYTHON || "python3",
      ["-c", synthesize, process.env.PIPER_MODEL, work],
      { input: JSON.stringify(narration) },
    );
  } else {
    narration.forEach((text, i) =>
      run("espeak", [
        "-v",
        "en-us",
        "-s",
        "165",
        "-w",
        join(work, i + ".wav"),
        text,
      ]),
    );
  }
  return narration.map((_, i) => duration(join(work, i + ".wav")));
}
function escape(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function excerpt(title, sections) {
  const sectionsHtml = sections
    .map(
      ([name, obj]) =>
        "<section><h2>" +
        escape(name) +
        "</h2><pre>" +
        escape(JSON.stringify(obj, null, 2)) +
        "</pre></section>",
    )
    .join("");
  return (
    '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#cfcdcb;color:#1c3529;font:20px Arial,sans-serif}header{background:#122d23;color:#f7fae9;padding:22px 48px;font-size:22px}main{padding:48px}label{font:16px monospace;letter-spacing:1px;color:#496048}h1{font:52px Georgia;margin:8px 0 28px}article{display:flex;gap:22px}section{min-width:0;flex:1;background:#efedeb;border:1px solid #bbc7b8;padding:24px;border-radius:6px}h2{font:26px Georgia;margin:0 0 16px}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:17px/1.58 monospace}footer{margin-top:16px;font:15px monospace;color:#4e6552}</style><header>Aegis · ' +
    (testnet
      ? "Public testnet evidence</header><main><label>PUBLIC TRANSACTION EVIDENCE"
      : "Local rehearsal evidence</header><main><label>LOCAL REHEARSAL / PROOF.JSON") +
    "</label><h1>" +
    escape(title) +
    "</h1><article>" +
    sectionsHtml +
    "</article><footer>Selected fields from the saved contract run</footer></main>"
  );
}
function stamp(seconds) {
  const ms = Math.round(seconds * 1000);
  return new Date(ms).toISOString().slice(11, 23).replace(".", ",");
}

let browser;
try {
  const dir = process.env.AEGIS_EVIDENCE;
  if (!testnet && (!dir || !["localhost", "127.0.0.1"].includes(base.hostname)))
    throw Error(
      "Use the running local rehearsal URL and set AEGIS_EVIDENCE to its evidence directory.",
    );
  const proof = JSON.parse(
    readFileSync(
      testnet ? "docs/testnet-run.json" : join(dir, "proof.json"),
      "utf8",
    ),
  );
  const deployment = await (
    await fetch(url(testnet ? "live.json" : "local.json"))
  ).json();
  assert.equal(deployment.mode, testnet ? "testnet" : "local");
  assert.equal(deployment.market.wallet, proof.contracts.market.wallet);
  assert.equal(proof.mode, testnet ? "public-testnet" : "local-rehearsal");
  if (testnet) {
    assert.ok(
      proof.entries.filter((e) => e.chain === deployment.market.chain).length >=
        11,
    );
    assert.equal(proof.swap.ethSpent, "0.001");
    assert.equal(proof.swap.testUsdcReceived, "47.103512");
  } else assert.equal(proof.entries.length, 12);
  const [honest, rogue] = proof.verdicts;
  assert.equal(honest.passed, true);
  assert.equal(rogue.passed, false);
  assert.equal(
    BigInt(rogue.actual.netTinybar) - BigInt(rogue.expected.netTinybar),
    700000000n,
  );
  const settlement = proof.receipts.find(
    (r) => r.id === rogue.transaction,
  ).receipt;
  const descriptions = [
    excerpt(
      "Verifier recomputation",
      proof.verdicts.map((v) => [
        "Job " + v.id + (v.passed ? " · Verified" : " · Failed"),
        {
          expected: v.expected.netTinybar,
          reported: v.actual.netTinybar,
          unit: "tinybar",
          transactions: v.actual.transactions,
          passed: v.passed,
          criteriaHash: v.actual.criteriaHash,
        },
      ]),
    ),
    excerpt("Settlement receipt", [
      [
        "Job 2 · Failed verdict",
        {
          id: rogue.id,
          passed: rogue.passed,
          transaction: rogue.transaction,
        },
      ],
      [
        testnet ? "Hedera testnet receipt" : "Local EVM receipt",
        {
          hash: settlement.hash,
          blockNumber: settlement.blockNumber,
          status: settlement.status,
          gasUsed: settlement.gasUsed,
          contract: settlement.to,
        },
      ],
    ]),
  ];
  if (testnet) {
    const swap = proof.receipts.find(
      (r) => r.id === proof.swap.transaction,
    )?.receipt;
    assert.equal(swap?.status, 1);
    descriptions.push(
      excerpt("Uniswap v4 settlement", [
        [
          "Policy wallet balance changes",
          {
            spentSepoliaEth: proof.swap.ethSpent,
            receivedTestUsdc: proof.swap.testUsdcReceived,
            minimumTestUsdc: proof.swap.minimumTestUsdc,
          },
        ],
        [
          "Sepolia receipt",
          {
            transaction: swap.hash,
            block: swap.blockNumber,
            wallet: swap.to,
            router: deployment.swaps.router,
          },
        ],
      ]),
    );
  }
  await fetch(base).then((r) => {
    if (!r.ok) throw Error("Could not warm the local console.");
  });
  const times = voiceFiles();
  console.log(
    "Narration:",
    times.map((n) => n.toFixed(1)).join(", "),
    "seconds",
  );
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH || existsSync("/usr/bin/google-chrome-stable")
      ? {
          executablePath:
            process.env.CHROME_PATH || "/usr/bin/google-chrome-stable",
        }
      : {}),
  });
  const viewport = { width: 1366, height: 768 };
  const context = await browser.newContext({
    viewport,
    recordVideo: { dir: work, size: viewport },
    timezoneId: "UTC",
  });
  const start = performance.now();
  const page = await context.newPage();
  if (testnet) page.setDefaultTimeout(75000);
  const issues = [];
  page.on("pageerror", (e) => issues.push(String(e)));
  await page.route("**/recording-excerpt-*", (route) => {
    const index = Number(
      new URL(route.request().url()).pathname.split("-").at(-1),
    );
    return route.fulfill({
      contentType: "text/html",
      body: descriptions[index],
    });
  });
  const overview = async () => {
    if (testnet) {
      await page
        .locator("#film-evidence")
        .evaluateAll((frames) => frames.forEach((frame) => frame.remove()));
      await tab("Overview");
    } else await page.goto(url("?mode=live"));
    await page.getByRole("heading", { name: "Operations overview" }).waitFor();
  };
  async function showExcerpt(index) {
    const source = url("recording-excerpt-" + index);
    if (!testnet) return page.goto(source);
    await page.evaluate((src) => {
      const frame = document.createElement("iframe");
      frame.id = "film-evidence";
      frame.title = "Testnet transaction evidence";
      frame.style.cssText =
        "position:fixed;inset:0;width:100%;height:100%;z-index:10000;border:0;background:white";
      frame.src = src;
      document.body.append(frame);
    }, source);
    await page
      .frameLocator("#film-evidence")
      .getByRole("heading", { level: 1 })
      .waitFor();
  }
  async function showOutcomes() {
    if (!testnet) return;
    await page
      .locator(".outcome-list dd")
      .filter({ hasText: /^1$/ })
      .first()
      .waitFor();
    await page.locator(".overview-grid").scrollIntoViewIfNeeded();
  }
  const tab = (title) =>
    page
      .getByRole("navigation")
      .getByRole("button", { name: title, exact: true })
      .click();
  const search = () => page.getByRole("searchbox", { name: "Search records" });
  async function row(title, query) {
    if (query) await search().fill(query);
    const target = page
      .locator(".event-row")
      .filter({ hasText: title })
      .first();
    await target.click();
    await page.locator(".event-evidence").scrollIntoViewIfNeeded();
  }
  await page.goto(url("#presentation"));
  await page
    .getByRole("button", { name: "Open console", exact: true })
    .waitFor();
  const marks = [];
  async function scene(i, action) {
    console.log("Recording scene", i + 1);
    const begin = performance.now();
    marks[i] = (begin - start) / 1000;
    await action();
    await pause(
      Math.max(0, times[i] * 1000 + 350 - (performance.now() - begin)),
    );
  }
  await scene(0, async () => {
    await pause(1400);
    await page.mouse.wheel(0, 650);
    await pause(2800);
    await page
      .getByRole("button", { name: "Open console", exact: true })
      .click();
    await page.locator(".outcome-list").waitFor();
    await showOutcomes();
  });
  await scene(1, async () => {
    await tab("Policy");
    await page.getByLabel(/^Daily cap/).waitFor();
  });
  await scene(2, async () => {
    await tab("Activity");
    await row("Spend blocked", "blocked");
  });
  await scene(3, async () => {
    await row("Job verified", "honest");
  });
  await scene(4, async () => {
    await showExcerpt(0);
  });
  await scene(5, async () => {
    await overview();
    await tab("Activity");
    await row("Bond slashed", "rogue");
    await pause(times[5] * 480);
    await showExcerpt(1);
  });
  await scene(6, async () => {
    await overview();
    await tab("Agents");
    await page
      .locator(".profile-row")
      .filter({ hasText: "honest." + deployment.parent })
      .click();
    await pause(times[6] * 400);
    await page
      .locator(".profile-row")
      .filter({ hasText: "rogue." + deployment.parent })
      .click();
    await page.locator(".profile-detail").scrollIntoViewIfNeeded();
  });
  await scene(7, async () => {
    if (testnet) {
      await showExcerpt(2);
      return;
    }
    await tab("Activity");
    await search().fill(deployment.swaps.router);
    await row("Spend executed");
    await page.locator(".event-evidence").waitFor();
  });
  await scene(8, async () => {
    await overview();
    await showOutcomes();
  });
  await pause(350);
  const video = page.video();
  await context.close();
  assert.deepEqual(issues, []);
  const raw = await video.path();
  const subtitles = join(work, "narration.srt");
  writeFileSync(
    subtitles,
    narration
      .map(
        (s, i) =>
          i +
          1 +
          "\n" +
          stamp(marks[i]) +
          " --> " +
          stamp(marks[i] + times[i]) +
          "\n" +
          s +
          "\n",
      )
      .join("\n"),
  );
  const inputs = narration.flatMap((_, i) => ["-i", join(work, i + ".wav")]);
  const delay = marks.map(
    (m, i) =>
      "[" +
      (i + 1) +
      ":a]adelay=" +
      Math.round(m * 1000) +
      ":all=1[a" +
      i +
      "]",
  );
  const mix =
    marks.map((_, i) => "[a" + i + "]").join("") +
    "amix=inputs=" +
    marks.length +
    ":normalize=0[voice]";
  run("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    raw,
    ...inputs,
    "-i",
    subtitles,
    "-filter_complex",
    [...delay, mix].join(";"),
    "-map",
    "0:v",
    "-map",
    "[voice]",
    "-map",
    String(marks.length + 1) + ":s",
    "-ss",
    String(marks[0]),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-c:s",
    "mov_text",
    "-metadata:s:s:0",
    "language=eng",
    "-metadata",
    testnet
      ? "title=Aegis | Public testnet demo"
      : "title=Aegis | Agent commerce rehearsal",
    "-movflags",
    "+faststart",
    output,
  ]);
  console.log("Recorded", duration(output).toFixed(1), "seconds at", output);
} finally {
  await browser?.close();
  rmSync(work, { recursive: true, force: true });
}
