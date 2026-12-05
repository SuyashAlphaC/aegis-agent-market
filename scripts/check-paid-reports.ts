import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { ContractFactory, parseEther } from "ethers";
import { chromium, type Page } from "playwright";
import { publicMirror, sample } from "../services/mirror";
import { reportEscrow, reportSales } from "../services/paid-reports";
import { localChain, sleep } from "./rehearsal";

const stop: Array<() => unknown | Promise<unknown>> = [];
const activePages: Page[] = [];
try {
  const rpc = await localChain(31337, undefined, (dispose) => stop.push(dispose));
  const actors = await rpc.listAccounts();
  const [owner, customer, worker, verifier, foreign] = actors;
  const source = JSON.parse(await readFile("out/ReportSales.sol/ReportSales.json", "utf8"));
  const price = parseEther("8");
  const cost = parseEther("5");
  const deployment = await new ContractFactory(source.abi, source.bytecode.object, owner).deploy(worker.address, verifier.address, price, cost);
  await deployment.waitForDeployment();
  const address = await deployment.getAddress();
  const sales = reportSales(address, rpc);
  const escrow = reportEscrow(await sales.escrow(), rpc);
  assert.equal(await rpc.getBalance(address), 0n);

  let site = process.env.REPORT_TEST_SITE;
  if (!site) {
    const portProbe = createServer();
    await new Promise<void>((resolve, reject) => portProbe.once("error", reject).listen(0, "127.0.0.1", resolve));
    const port = (portProbe.address() as { port: number }).port;
    await new Promise<void>((resolve) => portProbe.close(() => resolve()));
    site = `http://127.0.0.1:${port}/`;
    const server = spawn(process.execPath, ["node_modules/serve/build/main.js", "web/out", "--listen", `tcp://127.0.0.1:${port}`], { stdio: "ignore" });
    stop.push(() => server.kill());
  }
  const launch = new URL(`reports/?chain=31337&sales=${address}`, site);
  let ready = false;
  for (let trial = 0; trial < 60; trial++) {
    ready = await fetch(launch).then((response) => response.ok).catch(() => false);
    if (ready) break;
    await sleep(100);
  }
  assert.ok(ready, "Static site did not start. Run npm run build first.");

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  stop.push(() => browser.close());
  const fixture = await readFile("fixtures/transfers.json", "utf8");
  const pageErrors: string[] = [];
  async function open(wallet: string, order?: number, chainOverride?: string) {
    const page = await browser.newPage({ timezoneId: "UTC", viewport: { width: 390, height: 844 } });
    activePages.push(page);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(({ url, actor, network }) => {
      Object.assign(window, { ethereum: {
        async request({ method, params = [] }: { method: string; params?: unknown[] }) {
          if (method === "eth_accounts" || method === "eth_requestAccounts") return [actor];
          if (method === "eth_chainId" && network) return network;
          const fault = method === "eth_sendTransaction" && sessionStorage.getItem("testWalletFault");
          if (fault) sessionStorage.removeItem("testWalletFault");
          if (fault === "reject") throw Object.assign(new Error("User rejected the request"), { code: 4001 });
          const res = await fetch(url, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          });
          const reply = await res.json();
          if (reply.error) throw new Error(reply.error.message);
          if (fault === "lose-response") throw new Error("Wallet disconnected after broadcast");
          return reply.result;
        },
      } });
    }, { url: rpc._getConnection().url, actor: wallet, network: chainOverride });
    await page.route(`${publicMirror}/api/v1/transactions?**`, async (route) => {
      const query = new URL(route.request().url()).searchParams;
      assert.equal(query.get("account.id"), sample.account);
      assert.deepEqual(query.getAll("timestamp"), [`gte:${sample.start}`, `lt:${sample.end}`]);
      await route.fulfill({ body: fixture, contentType: "application/json", headers: { "access-control-allow-origin": "*" } });
    });
    const url = new URL(launch);
    if (order) url.searchParams.set("order", String(order));
    await page.goto(url.href);
    return page;
  }

  async function connect(page: Page, wallet: string) {
    const picker = page.getByRole("button", { name: "Connect wallet" });
    await picker.click();
    await page.getByRole("button", { name: `${wallet.slice(0, 6)}…${wallet.slice(-4)}` }).waitFor();
  }

  async function submitPayment(page: Page, checkValidation = false) {
    const time = (value: string) => new Date(Number(value) * 1000).toISOString().slice(0, 19);
    await page.getByLabel("Hedera account ID").fill(checkValidation ? "invalid" : sample.account);
    await page.getByLabel("Start (local time)").fill(time(sample.start));
    await page.getByLabel("End (local time)").fill(time(sample.end));
    const pay = page.getByRole("button", { name: "Pay 8.0 local ETH" });
    if (checkValidation) {
      await pay.click();
      await page.getByRole("alert").filter({ hasText: /Enter a Hedera account ID/ }).waitFor();
      await page.getByLabel("Hedera account ID").fill(`0.0.${2n ** 38n}`);
      await pay.click();
      await page.getByRole("alert").filter({ hasText: /supported range/ }).waitFor();
      await page.getByLabel("Hedera account ID").fill(sample.account);
    }
    await pay.click();
  }

  async function expectOrder(page: Page, id: number) {
    await page.getByRole("heading", { name: `Order #${id}` }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("order"), String(id));
  }

  const wrongNetwork = await open(foreign.address, undefined, "0x127");
  await wrongNetwork.getByRole("alert").filter({ hasText: /Select the report network/ }).waitFor();
  await wrongNetwork.getByRole("button", { name: "Connect wallet" }).click();
  await wrongNetwork.getByRole("alert").filter({ hasText: /local rehearsal/ }).waitFor();
  await wrongNetwork.close();

  const publicPage = await browser.newPage();
  const untrusted = new URL(launch);
  untrusted.searchParams.delete("chain");
  untrusted.searchParams.set("sales", foreign.address);
  await publicPage.goto(untrusted.href);
  await publicPage.getByRole("alert").filter({ hasText: /different merchant|unavailable/ }).waitFor();
  assert.equal(await publicPage.getByRole("button", { name: /^Pay / }).count(), 0);
  assert.equal(await publicPage.getByLabel("Report contract").getAttribute("readonly"), "");
  await publicPage.close();

  const buyerPage = await open(customer.address);
  await buyerPage.getByRole("heading", { name: "Buy a report" }).waitFor();
  assert.ok(await buyerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Checkout overflows at 390px");
  const paymentCalldata: string[] = [];
  buyerPage.on("request", (request) => {
    if (request.url() !== new URL(rpc._getConnection().url).href || request.method() !== "POST") return;
    const body = request.postDataJSON();
    if (body.method === "eth_sendTransaction") paymentCalldata.push(body.params[0].data);
  });
  const merchantInput = buyerPage.getByLabel("Report contract");
  await merchantInput.fill(foreign.address);
  assert.equal(await buyerPage.getByRole("button", { name: /^Pay / }).count(), 0);
  await buyerPage.getByRole("button", { name: "Open", exact: true }).click();
  await buyerPage.getByRole("alert").filter({ hasText: "No report contract" }).waitFor();
  assert.equal(await buyerPage.getByRole("heading", { name: "Merchant ledger" }).count(), 0);
  await merchantInput.fill(address);
  await buyerPage.getByRole("button", { name: "Open", exact: true }).click();
  await buyerPage.getByRole("heading", { name: "Buy a report" }).waitFor();
  await buyerPage.evaluate(() => sessionStorage.setItem("testWalletFault", "reject"));
  await submitPayment(buyerPage);
  await buyerPage.getByRole("alert").filter({ hasText: /rejected/i }).waitFor();
  assert.equal(await buyerPage.getByRole("button", { name: /^Pay / }).count(), 1);
  assert.equal(paymentCalldata.length, 0);

  await rpc.send("evm_setAutomine", [false]);
  try {
    await submitPayment(buyerPage, true);
    const pending = buyerPage.getByRole("heading", { name: "Pending payment" });
    await pending.waitFor();
    await buyerPage.getByText(/^Transaction 0x/).waitFor();
    await buyerPage.reload();
    await pending.waitFor();
    assert.equal(await buyerPage.getByRole("button", { name: /^Pay / }).count(), 0);
    await buyerPage.getByRole("button", { name: "Check payment" }).click();
    await buyerPage.getByRole("button", { name: "Check payment", disabled: false }).waitFor();
    assert.equal((await sales.orders(1)).customer, "0x0000000000000000000000000000000000000000");
    const retry = buyerPage.getByRole("button", { name: "Retry same payment" });
    await retry.click();
    await buyerPage.getByText("The original transaction is awaiting confirmation of its order.").waitFor();
    assert.equal(paymentCalldata.length, 1);
    const txHash = (await buyerPage.getByText(/^Transaction 0x/).innerText()).split(" ")[1];
    await rpc.send("anvil_dropTransaction", [txHash]);
    await retry.click();
    await buyerPage.getByRole("button", { name: "Retry same payment", disabled: false }).waitFor();
    assert.equal(paymentCalldata.length, 2);
    assert.equal(paymentCalldata[0], paymentCalldata[1]);
    await rpc.send("evm_mine", []);
  } finally {
    await rpc.send("evm_setAutomine", [true]);
  }
  await buyerPage.getByRole("button", { name: "Check payment" }).click();
  await expectOrder(buyerPage, 1);
  // A second visit without the order link must recover the paid order until the customer starts another.
  await buyerPage.goto(launch.href);
  await expectOrder(buyerPage, 1);
  await connect(buyerPage, customer.address);
  assert.equal((await sales.orders(1)).customer, customer.address);
  assert.equal(await rpc.getBalance(address), price - cost);
  assert.equal(await rpc.getBalance(await escrow.getAddress()), cost);

  const workerPage = await open(worker.address, 1);
  await connect(workerPage, worker.address);
  await workerPage.getByLabel("Order ID").fill("999999");
  assert.equal(await workerPage.getByRole("button", { name: /Accept and bond/ }).count(), 0);
  await workerPage.getByRole("button", { name: "Open", exact: true }).click();
  await workerPage.getByRole("alert").filter({ hasText: /Order does not exist/ }).waitFor();
  assert.equal(await workerPage.getByRole("heading", { name: "Order #1" }).count(), 0);
  await workerPage.getByLabel("Order ID").fill("1");
  await workerPage.getByRole("button", { name: "Open", exact: true }).click();
  const accept = workerPage.getByRole("button", { name: /Accept and bond/ });
  await workerPage.route(`${publicMirror}/api/v1/transactions?**`, (route) => route.fulfill({
    status: 503, body: "Outage", headers: { "access-control-allow-origin": "*" },
  }), { times: 1 });
  await accept.click();
  await workerPage.getByRole("alert").filter({ hasText: "Mirror Node HTTP 503" }).waitFor();
  assert.equal((await escrow.jobs(1)).state, 1n);
  await accept.click();
  const deliver = workerPage.getByRole("button", { name: "Compute and submit" });
  await deliver.waitFor();
  await workerPage.route(`${publicMirror}/api/v1/transactions?**`, (route) => route.fulfill({
    status: 503, body: "Outage", headers: { "access-control-allow-origin": "*" },
  }), { times: 1 });
  await deliver.click();
  await workerPage.getByRole("alert").filter({ hasText: "Mirror Node HTTP 503" }).waitFor();
  assert.equal((await escrow.jobs(1)).state, 2n);
  await deliver.click();
  await workerPage.getByText("Waiting for verification", { exact: true }).waitFor();

  const verifierPage = await open(verifier.address, 1);
  await connect(verifierPage, verifier.address);
  await verifierPage.getByRole("button", { name: "Verify and resolve" }).click();
  await verifierPage.getByRole("heading", { name: "Verified result" }).waitFor();
  const verifierResult = await escrow.results(1);
  assert.equal(verifierResult.transactions, 2n);
  assert.equal(verifierResult.netTinybar, -1_112_568n);
  await buyerPage.getByRole("button", { name: "Refresh", exact: true }).click();
  await buyerPage.getByRole("heading", { name: "Verified result" }).waitFor();
  await buyerPage.getByRole("button", { name: "Settle order" }).click();
  await buyerPage.getByText("Transaction confirmed.", { exact: true }).waitFor();
  await buyerPage.getByRole("button", { name: "Check source data" }).click();
  await buyerPage.getByText("Result matches current Mirror Node data.").waitFor();
  const downloaded = buyerPage.waitForEvent("download");
  await buyerPage.getByRole("button", { name: "Download proof" }).click();
  const proofPath = await (await downloaded).path();
  assert.ok(proofPath);
  const proof = JSON.parse(await readFile(proofPath, "utf8"));
  assert.equal(proof.order, "1");
  assert.deepEqual(proof.criteria, sample);
  assert.equal(proof.netTinybar, "-1112568");
  assert.equal(await sales.settledRevenue(), price);
  assert.equal(await sales.settledSupplierCost(), cost);
  assert.equal(await sales.withdrawable(), price - cost);

  await buyerPage.getByRole("button", { name: "Buy another report" }).click();
  await buyerPage.evaluate(() => sessionStorage.setItem("testWalletFault", "lose-response"));
  await submitPayment(buyerPage);
  await buyerPage.locator('.reports-status [role="alert"]').waitFor();
  await buyerPage.getByRole("heading", { name: "Pending payment" }).waitFor();
  assert.equal(await buyerPage.getByRole("button", { name: /^Pay / }).count(), 0);
  await buyerPage.goto(launch.href);
  await expectOrder(buyerPage, 2);
  await connect(buyerPage, customer.address);
  const workerEscrow = reportEscrow(await escrow.getAddress(), worker);
  await (await workerEscrow.accept(2, { value: parseEther("1") })).wait();
  await (await workerEscrow.submitReport(2, 2, -1_112_567)).wait();
  const rejectingPage = await open(verifier.address, 2);
  await connect(rejectingPage, verifier.address);
  await rejectingPage.getByRole("button", { name: "Verify and resolve" }).click();
  await rejectingPage.getByText("Rejected", { exact: true }).waitFor();
  await buyerPage.getByRole("button", { name: "Refresh", exact: true }).click();
  await buyerPage.getByText("Rejected", { exact: true }).waitFor();
  await buyerPage.getByRole("button", { name: "Settle order" }).click();
  await buyerPage.getByText("Rejected · Refund ready", { exact: true }).waitFor();
  assert.equal((await sales.orders(2)).refund, price + parseEther("1"));
  await buyerPage.getByRole("button", { name: "Claim refund" }).click();
  await buyerPage.getByText("Rejected · Refunded", { exact: true }).waitFor();
  assert.equal((await sales.orders(2)).refund, 0n);

  await buyerPage.getByRole("button", { name: "Buy another report" }).click();
  await submitPayment(buyerPage);
  await expectOrder(buyerPage, 3);
  const deadline3 = (await escrow.jobs(3)).deadline;
  await rpc.send("evm_setNextBlockTimestamp", [Number(deadline3) - 290]);
  await rpc.send("evm_mine", []);
  const lateWorker = await open(worker.address, 3);
  await connect(lateWorker, worker.address);
  await lateWorker.getByText(/acceptance window closed/).waitFor();
  assert.equal(await lateWorker.getByRole("button", { name: /Accept and bond/ }).count(), 0);
  await rpc.send("evm_setNextBlockTimestamp", [Number(deadline3)]);
  await rpc.send("evm_mine", []);
  await buyerPage.getByRole("button", { name: "Refresh", exact: true }).click();
  await buyerPage.getByRole("button", { name: "Settle order" }).click();
  await buyerPage.getByText("Timed out · Refund ready", { exact: true }).waitFor();
  assert.equal((await sales.orders(3)).refund, price);
  await buyerPage.getByRole("button", { name: "Claim refund" }).click();
  await buyerPage.getByText("Timed out · Refunded", { exact: true }).waitFor();

  await buyerPage.getByRole("button", { name: "Buy another report" }).click();
  await submitPayment(buyerPage);
  await expectOrder(buyerPage, 4);
  await (await workerEscrow.accept(4, { value: parseEther("1") })).wait();
  const deadline4 = (await escrow.jobs(4)).deadline;
  await rpc.send("evm_setNextBlockTimestamp", [Number(deadline4) - 2]);
  await (await workerEscrow.submitReport(4, 2, -1_112_568)).wait();
  await rpc.send("evm_setNextBlockTimestamp", [Number(deadline4)]);
  await rpc.send("evm_mine", []);
  const reviewing = await open(verifier.address, 4);
  await connect(reviewing, verifier.address);
  await reviewing.getByRole("button", { name: "Verify and resolve" }).waitFor();
  assert.equal(await reviewing.getByRole("button", { name: "Settle order" }).count(), 0);
  const bondedBalance = await rpc.getBalance(worker.address);
  await rpc.send("evm_setNextBlockTimestamp", [Number(await escrow.reviewDeadline(4))]);
  await rpc.send("evm_mine", []);
  await buyerPage.getByRole("button", { name: "Refresh", exact: true }).click();
  await buyerPage.getByRole("button", { name: "Settle order" }).click();
  await buyerPage.getByText("Review expired · bond returned · Refund ready", { exact: true }).waitFor();
  assert.equal(await rpc.getBalance(worker.address), bondedBalance + parseEther("1"));
  assert.equal((await sales.orders(4)).refund, price);
  await buyerPage.getByRole("button", { name: "Claim refund" }).click();
  await buyerPage.getByText("Review expired · bond returned · Refunded", { exact: true }).waitFor();

  const ownerPage = await open(owner.address, 1);
  await connect(ownerPage, owner.address);
  await ownerPage.getByRole("button", { name: "Withdraw margin" }).click();
  await ownerPage.getByText("Withdrawal confirmed.", { exact: true }).waitFor({ timeout: 15_000 }).catch(async (error) => {
    console.error("Withdrawal status:", await ownerPage.locator(".reports-status").textContent(), "withdrawable:", String(await sales.withdrawable()));
    throw error;
  });
  assert.equal(await sales.withdrawable(), 0n);
  assert.equal(await rpc.getBalance(address), 0n);
  assert.equal(await rpc.getBalance(await escrow.getAddress()), 0n);
  assert.deepEqual(pageErrors, []);
  console.log("Paid report browser rehearsal passed. One verified sale, one rejected delivery with bond refunded, one missed acceptance, one expired review with the bond returned, and merchant margin withdrawn.");
  console.log("Local settled revenue 8 ETH, supplier cost 5 ETH, gross margin 3 ETH before network fees.");
} catch (error) {
  for (const page of activePages.filter((candidate) => !candidate.isClosed())) {
    const alert = (await page.getByRole("alert").allTextContents().catch(() => [])).filter(Boolean);
    if (alert.length) console.error(new URL(page.url()).pathname, alert.join(" "));
  }
  throw error;
} finally {
  for (const dispose of stop.reverse()) await dispose();
}
