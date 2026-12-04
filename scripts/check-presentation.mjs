import assert from "node:assert/strict";
import { chromium } from "playwright";

// Read-only checks. Use either the static export or the published Pages URL.
const base = new URL(process.argv[2] || "http://127.0.0.1:4238/");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
});
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => errors.push(e.message));
  const film = page.getByRole("main", { name: "Aegis animated presentation" });
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await page.goto(base.href);
  await film.waitFor();
  await film.locator("img").evaluateAll(async (images) => {
    await Promise.all(images.map((img) => img.decode()));
  });
  await page.getByRole("button", { name: "Play presentation" }).waitFor();
  const position = () => page.getByLabel("Presentation timeline").inputValue();
  const start = await position();
  await page.waitForTimeout(160);
  assert.equal(await position(), start);
  await page.getByRole("button", { name: "Play presentation" }).click();
  await page.waitForFunction(
    () => Number(document.querySelector(".film-transport input").value) > 0.12,
  );
  await page.getByRole("button", { name: "Pause presentation" }).click();
  const paused = await position();
  await page.waitForTimeout(150);
  assert.equal(await position(), paused);
  await page.getByLabel("Presentation timeline").focus();
  await page.keyboard.press("End");
  assert.ok(Number(await position()) > 39.5);
  await page.getByRole("button", { name: "Play presentation" }).click();
  await page.waitForFunction(
    () => Number(document.querySelector(".film-transport input").value) < 1,
  );
  await page.getByRole("button", { name: "Pause presentation" }).click();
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
    assert.equal(await film.getAttribute("data-chapter"), String(i));
  }
  await menu.click();
  await page.keyboard.press("Escape");
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  await menu.click();
  await page.locator(".chapter-choice").filter({ hasText: "Wallet" }).click();
  await page
    .getByRole("button", { name: "Inspect the policy wallet", exact: true })
    .click();
  await page.getByRole("heading", { name: "Wallet policy" }).waitFor();
  await page.goBack();
  await film.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await menu.click();
  await page.locator(".chapter-choice").filter({ hasText: "Agents" }).click();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  const profiles = await (
    await page.request.get(new URL("replay.json", base).href)
  ).json();
  await page.locator(".film-profile").nth(1).click();
  await page
    .getByRole("heading", { name: profiles.profiles[1].name })
    .waitFor();
  await page
    .getByRole("button", { name: "Aegis presentation", exact: true })
    .click();
  await page.getByRole("button", { name: "Open console", exact: true }).click();
  await page.getByRole("heading", { name: "Operations overview" }).waitFor();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page.getByLabel("Event type").selectOption("SPEND_BLOCKED");
  await page.locator(".event-row").click();
  await page.locator(".event-evidence").waitFor();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(new URL("?mode=replay#presentation", base).href);
  await page.getByRole("button", { name: "Pause presentation" }).waitFor();
  await page.waitForFunction(
    () => Number(document.querySelector(".film-transport input").value) > 0.12,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Verified the public entry, artwork, six motion chapters, autoplay, looping, reduced motion, mobile layout, browser history, wallet navigation, ENS profile and blocked-spend evidence.",
  );
} finally {
  await browser.close();
}
