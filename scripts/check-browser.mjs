import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Contract, JsonRpcProvider, parseEther } from "ethers";

const site = new URL(process.env.AEGIS_LOCAL_SITE || "http://127.0.0.1:4242");
if (site.hostname !== "127.0.0.1")
  throw Error("Browser signing checks require the local rehearsal");
const d = await (await fetch(new URL("local.json", site))).json();
if (d.mode !== "local" || new URL(d.market.rpc).hostname !== "127.0.0.1")
  throw Error("Refusing non-local test");
const rpc = new JsonRpcProvider(d.market.rpc);
assert.equal((await rpc.getNetwork()).chainId, 31337n);
const wallet = new Contract(
  d.market.wallet,
  [
    "function dailyCap() view returns(uint256)",
    "function allowed(address) view returns(bool)",
    "function revoked() view returns(bool)",
  ],
  rpc,
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 900 },
  });
  await page.addInitScript((rpc) => {
    window.ethereum = {
      request: async ({ method, params = [] }) => {
        const res = await (
          await fetch(rpc, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method:
                method === "eth_requestAccounts" ? "eth_accounts" : method,
              params,
            }),
          })
        ).json();
        if (res.error) throw Error(res.error.message);
        return res.result;
      },
    };
  }, d.market.rpc);
  await page.goto(new URL("?mode=live", site).href);
  await page.getByRole("heading", { name: "Operations overview" }).waitFor();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByRole("heading", { name: "Audit activity" }).waitFor();
  await page.getByRole("group", { name: "Event type" })
    .getByRole("button", { name: /^Spend blocked/ }).click();
  await page.locator(".event-row").click();
  await page.getByText(/NOT_ALLOWLISTED/).waitFor();
  await page.getByRole("link", { name: "Policy", exact: true }).click();
  await page.getByRole("heading", { name: "Wallet policy" }).waitFor();
  const cap = page.getByLabel(/^Daily cap/);
  await cap.fill("45");
  await page
    .getByLabel("Counterparty allowlist")
    .fill(
      [d.market.escrow, "honest." + d.parent, "rogue." + d.parent].join("\n"),
    );
  await page.getByRole("button", { name: "Save policy" }).click();
  await page.waitForFunction(
    () =>
      !document.querySelector(".policy-form fieldset")?.disabled &&
      document.querySelector(".wallet-details") !== null,
  );
  for (let n = 0; n < 30 && (await wallet.dailyCap()) !== parseEther("45"); n++)
    await page.waitForTimeout(400);
  assert.equal(await wallet.dailyCap(), parseEther("45"));
  assert.equal(await wallet.allowed(d.honest), true);
  await page.getByRole("button", { name: "Revoke agent" }).click();
  await page.getByRole("button", { name: "Confirm revocation" }).click();
  for (let n = 0; n < 30 && !(await wallet.revoked()); n++)
    await page.waitForTimeout(400);
  assert.equal(await wallet.revoked(), true);
  await page.goto(new URL("?agent=honest." + d.parent, site).href);
  await page.getByRole("heading", { name: "honest." + d.parent }).waitFor();
  console.log(
    "Browser verified filtered evidence, ENS profile, owner-signed policy with ENS names, and revocation on the disposable wallet.",
  );
} finally {
  await browser.close();
  rpc.destroy();
}
