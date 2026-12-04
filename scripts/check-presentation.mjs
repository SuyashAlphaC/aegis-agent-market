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
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await stage.waitFor();
  await stage
    .locator("img")
    .evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())));
  const progress = () => stage.getAttribute("data-progress");
  await page.waitForFunction(() => document.querySelector("[data-progress]"));
  const first = await progress();
  await page.waitForTimeout(260);
  assert.equal(await progress(), first);
  await page.mouse.wheel(0, 460);
  await page.waitForFunction(
    () => +document.querySelector("[data-progress]").dataset.progress > 0.04,
  );
  await page.waitForTimeout(160);
  const middle = await progress();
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
  assert.equal(await stage.getAttribute("data-chapter"), "5");
  await page.waitForTimeout(200);
  assert.equal(+(await progress()), 1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [i, title] of [
    "Overview",
    "Wallet",
    "Verification",
    "Agents",
    "Record",
    "Calibration",
  ].entries()) {
    await menu.click();
    await page.locator(".chapter-choice").filter({ hasText: title }).click();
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
  await page.getByRole("button", { name: "Open console", exact: true }).click();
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
  await page.goto(new URL("?mode=replay#console", base).href);
  await page.getByText(/Network feed unavailable/).waitFor();
  assert.equal(await page.locator(".network-ledger details").count(), 0);
  assert.equal(
    await page.locator(".outcome-list dd").first().textContent(),
    "—",
  );
  assert.equal(await page.getByText("Recorded replay").count(), 0);
  assert.ok(requests.every((url) => !/(replay|proof)\.json(?:\?|$)/.test(url)));
  assert.deepEqual(errors, []);
  console.log(
    "Verified scroll-driven scenes, idle and end states, reduced motion, mobile navigation, live receipts and unavailable states.",
  );
} finally {
  await browser.close();
}
