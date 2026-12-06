import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.argv[2] || "http://127.0.0.1:4238/");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  });
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => requests.push(r.url()));
  await page.goto(base.href);
  const stage = page.getByRole("main", { name: "Aegis landing page" });
  await stage.waitFor();
  assert.equal(await page.getByRole("button", { name: "Menu", exact: true }).count(), 0);
  assert.equal(await stage.getByText("Scroll to explore").count(), 0);
  // The landing background is plain: no grid, golden-ratio guides or signal lines.
  assert.equal(
    await stage.locator(".paper-grid, .night-grid, .golden-construction, .signal-line").count(),
    0,
  );
  await stage
    .locator("img")
    .evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())));
  const progress = () => stage.getAttribute("data-progress");
  await page.waitForFunction(() => document.querySelector("[data-progress]"));
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY),
    "none",
  );
  const assertStageFillsViewport = async () => {
    const { top, bottom, height } = await stage.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: window.innerHeight };
    });
    assert.ok(Math.abs(top) < 1 && Math.abs(bottom - height) < 1);
  };
  await page.mouse.wheel(0, -2000);
  await page.waitForTimeout(160);
  await assertStageFillsViewport();
  for (const viewport of [
    { width: 1280, height: 850 },
    { width: 2560, height: 900 },
    { width: 390, height: 844 },
    { width: 320, height: 740 },
    { width: 768, height: 1024 },
    { width: 1365, height: 440 },
  ]) {
    await page.setViewportSize(viewport);
    const word = await stage.evaluate((el) => {
      const rect = el.querySelector(".hero-word").getBoundingClientRect();
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;width:var(--step)";
      el.append(probe);
      const step = probe.getBoundingClientRect().width;
      probe.remove();
      return { left: rect.left, width: rect.width, height: rect.height, step };
    });
    const expectedWidth = Math.min(word.step * 6, viewport.width * 0.958);
    assert.ok(Math.abs(word.width - expectedWidth) < 1);
    assert.ok(Math.abs(word.left + word.width / 2 - viewport.width / 2) < 1);
    assert.ok(Math.abs(word.width / word.height - 1000 / 145) < 0.02);
    const rail = await page.getByRole("navigation", { name: "Quick access" }).boundingBox();
    assert.ok(rail && rail.x >= 0 && rail.y >= 0 &&
      rail.x + rail.width <= viewport.width && rail.y + rail.height <= viewport.height);
    const navItems = await page.getByRole("navigation", { name: "Quick access" })
      .locator("button, a").evaluateAll((items) => items.map((item) => {
        const rect = item.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width };
      }));
    assert.ok(navItems.every((item) => Math.abs(item.y - navItems[0].y) < 1));
    assert.ok(navItems.every((item, i) => i === 0 ||
      item.x >= navItems[i - 1].x + navItems[i - 1].width - 1));
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  const first = await progress();
  await page.waitForTimeout(260);
  assert.equal(await progress(), first);
  await page.mouse.wheel(0, 460);
  // The opening track is 965svh for 23s of timeline: 460px ≈ 6.3% (≈1.45s)
  // at 850px tall.
  await page.waitForFunction(
    () => +document.querySelector("[data-progress]").dataset.progress > 0.05,
  );
  await page.waitForTimeout(800);
  const middle = await progress();
  assert.ok(+middle < 0.075, `A 460px scroll advanced too far: ${middle}`);
  await page.waitForTimeout(200);
  assert.equal(await progress(), middle);
  await page.mouse.wheel(0, -900);
  await page.waitForFunction(
    () => +document.querySelector("[data-progress]").dataset.progress === 0,
  );
  await page.keyboard.press("End");
  await page.waitForFunction(
    () => +document.querySelector("[data-progress]").dataset.progress === 1,
  );
  // The opening stage ends on the agents scene and the closing scene follows
  // straight after it. The console lives on separate pages, not on home.
  assert.equal(await stage.getAttribute("data-chapter"), "3");
  const closing = page.getByRole("region", { name: "Aegis closing scene" });
  await page.waitForFunction(
    () => +document.querySelector(".closing-stage").dataset.progress === 1,
  );
  assert.equal(await closing.getAttribute("data-chapter"), "5");
  assert.equal(await page.locator("#workspace, .ws-section").count(), 0);
  assert.equal(await page.locator(".radial-scene output").count(), 0);
  // The closing menu ends the page, one link per console page.
  const explore = closing.getByRole("navigation", { name: "Explore Aegis" });
  await page.waitForFunction(() => !document.querySelector(".closing-menu").inert);
  assert.equal(await explore.getByRole("link").count(), 5);
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(200);
  assert.equal(+(await progress()), 1);
  assert.ok(await explore.getByRole("link").first().isVisible());
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("Home");
  await page.waitForFunction(
    () => +document.querySelector("[data-progress]").dataset.progress === 0,
  );
  const sampled = await page.evaluate(async () => {
    const el = document.querySelector(".film-stage");
    const track = el.parentElement;
    const distance = track.offsetHeight - el.offsetHeight;
    window.scrollTo(0, distance / 2);
    const samples = [];
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame);
      samples.push(Number(el.dataset.progress));
    }
    return samples;
  });
  assert.ok(sampled.some((value) => value > 0 && value < 0.45));
  assert.ok(sampled.every((value, i) => i === 0 || value >= sampled[i - 1]));
  await page.waitForTimeout(800);
  // Scroll positions snap to whole pixels, so allow sub-pixel rounding.
  assert.ok(Math.abs(+(await progress()) - 0.5) < 0.0005);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Aegis presentation", exact: true }).click();
  for (let i = 0; i < 4; i++) {
    if (i > 0) await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      (i) =>
        document.querySelector(".film-stage")?.dataset.chapter === String(i),
      i,
    );
  }
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  // Every navbar entry opens its own page and is marked as current there.
  for (const [name, heading, path] of [
    ["Overview", "Operations overview", "/overview/"],
    ["Activity", "Audit activity", "/activity/"],
    ["Agents", "Agent identities", "/agents/"],
    ["Policy", "Wallet policy", "/policy/"],
    ["Reports", "Account reports", "/reports/"],
  ]) {
    await page.goto(base.href);
    await page.getByRole("navigation", { name: "Quick access" })
      .getByRole("link", { name, exact: true }).click();
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    assert.ok(new URL(page.url()).pathname.endsWith(path));
    assert.equal(
      await page.getByRole("navigation", { name: "Quick access" })
        .getByRole("link", { name, exact: true }).getAttribute("aria-current"),
      "page",
    );
  }
  await page.goto(base.href);
  await page.getByRole("link", { name: "Open console", exact: true }).click();
  await page.getByRole("heading", { name: "Operations overview" }).waitFor();
  await page.getByRole("button", { name: "View network activity" }).click();
  const panel = page.getByRole("region", {
    name: "Hedera network transactions",
  });
  // Live public endpoints may be unavailable in CI. The outage still must be visible.
  await panel
    .locator("details, [role=alert], .empty")
    .filter({ hasNotText: "Reading the network" })
    .first()
    .waitFor();
  if (await panel.locator("details").count()) {
    const row = panel.locator("details").first();
    await row.locator("summary").click();
    const receipt = await row
      .getByRole("link", { name: "Mirror Node record" })
      .getAttribute("href");
    const response = await page.request.get(receipt);
    assert.ok(response.ok());
    const { transactions } = await response.json();
    assert.ok(
      transactions.some((t) => receipt.endsWith(t.consensus_timestamp)),
    );
    const id = transactions[0].transaction_id;
    await page.getByRole("searchbox", { name: "Find a transaction" }).fill(id);
    await panel.locator("summary").filter({ hasText: id }).waitFor();
    console.log(
      "Verified displayed transaction against its Mirror Node receipt:",
      id,
    );
  } else {
    assert.ok(
      !process.env.REQUIRE_LIVE_LEDGER,
      "Public ledger required for release verification",
    );
    console.log("Network feed returned an empty result or reported an outage.");
  }
  // Simulate loss of connectivity and confirm legacy URLs cannot load a fixture.
  await page.route(
    "https://testnet.mirrornode.hedera.com/api/v1/transactions?**",
    (r) => r.abort(),
  );
  await page.route(/\/(?:local|live)\.json(?:\?|$)/, (r) =>
    r.fulfill({ status: 404, body: "" }),
  );
  // Old single-page links still land on the right page.
  await page.goto(new URL("?mode=replay#console", base).href);
  await page.waitForURL(/\/overview\/\?mode=replay/);
  assert.equal(
    await page.locator(".outcome-list dd").first().textContent(),
    "—",
  );
  await page.goto(new URL("activity/?mode=replay", base).href);
  await page.getByText(/Network feed unavailable/).waitFor();
  assert.equal(await page.locator(".network-ledger details").count(), 0);
  assert.equal(await page.getByText("Recorded replay").count(), 0);
  assert.ok(requests.every((url) => !/(replay|proof)\.json(?:\?|$)/.test(url)));
  assert.deepEqual(errors, []);
  console.log(
    "Verified scroll-driven scenes, idle and end states, reduced motion, mobile navigation, live receipts and unavailable states.",
  );
} finally {
  await browser.close();
}
