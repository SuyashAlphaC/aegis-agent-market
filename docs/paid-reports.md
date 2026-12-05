# Paid account reports

A customer pays a fixed price for the net native HBAR change on a Hedera testnet account over a historical window. The report includes the transaction count and signed tinybar total. The account and interval are public. Choose a window up to one hour long that ended at least five minutes ago.

## Public checkout

The console’s **Reports** link opens the deployed merchant. The GitHub Pages build uses the repository Actions variable `NEXT_PUBLIC_REPORT_SALES` set to `0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373`. The merchant created its escrow at `0x504915f9e5589aB851a4BC752952437BfFE0C76A` in the same transaction. Sourcify matched both creation and runtime bytecode for each contract. [Open checkout](https://suyashalphac.github.io/aegis-agent-market/reports/) · [Creation receipt](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xd298c7e3b0a21433f5dbb0f67a5d358a7fce1ebde0a75b1abb6d5534e9c4c405) · [ReportSales source](https://repo.sourcify.dev/296/0x319B7Ae2d00e7f7c0301AcA4340deb0430A2C373) · [ReportEscrow source](https://repo.sourcify.dev/296/0x504915f9e5589aB851a4BC752952437BfFE0C76A)

At Hedera block 43,950,624, a read-only purchase simulation from the funded buyer returned order ID 1 at the live price of 8 HBAR. The chain recorded zero orders and zero settled revenue at that block. The separate V2 agent-market payment appears in the same evidence bundle. [Contract terms, simulation and ledger](testnet-v2-run.json)

## Ordering and fulfillment

1. Open `/reports/` and select Hedera Testnet (296) in your wallet. Enter the account and time range, review the fixed price, and approve the payment. The same transaction opens and funds a report escrow from the sale proceeds. If confirmation is interrupted, reopen the page in the same browser. **Check payment** looks up the original order. **Retry same payment** reuses its reference so only one purchase can succeed. The browser remembers the order until you select **Buy another report**.
2. Share the resulting order link with the worker and verifier. The worker connects its designated address, checks that it can compute the report from the Mirror Node, posts a 20% bond on the supplier cost, then selects **Compute and submit**. The browser calculates the report from the public Hedera Mirror Node and submits the result on chain.
3. The verifier connects its distinct address and selects **Verify and resolve**. It recomputes the result before choosing the verdict. Temporary source failures leave the order available for retry. Delivery is due 30 minutes from purchase. The worker needs at least five minutes remaining to post its bond. The verifier can resolve until the later of the delivery deadline and ten minutes after submission.
4. Anyone can select **Settle order** after a verdict or timeout. The buyer can download the successful result and check it against the source. If the verifier rejects the result or an accepted worker misses delivery, the customer can claim the price plus the bond. An unaccepted order refunds the price. If review expires after timely delivery, the customer recovers the price and the worker recovers its bond. Mined payments and contract state can be inspected on HashScan.

One trusted verifier decides the on-chain verdict. It can reject a correct report and award the bond to the customer. Customers can independently recompute the result, but the contract itself cannot query the Mirror Node. Purchase, supplier funding and payout are enforced on chain. Worker and verifier actions each require their wallet to sign. This flow does not run a hosted fulfillment service or modify ENS reputation or the existing HCS audit feed.

## Deploy to Hedera testnet

Use four distinct EVM wallet addresses for owner, customer, worker and verifier. The browser signs with the currently selected wallet. The deploy command accepts only the worker and verifier **public addresses** and two amounts denominated in HBAR. `ReportSales` deploys its own `ReportEscrow`.

```sh
npm run contracts
npm run reports:deploy -- WORKER_ADDRESS VERIFIER_ADDRESS 8 5
```

Open the loopback URL printed by the command. Check the network and roles, connect the funded owner, and approve deployment. Copy the `ReportSales` address from the confirmation. Set `NEXT_PUBLIC_REPORT_SALES` to that public address before running `npm run build`. For GitHub Pages, set the repository Actions variable of the same name before publishing. Open `/reports/` on the resulting site. Shared order links must match this configured merchant. A build without the address displays an unavailable checkout.

## Read the merchant ledger

The example price and cost produce 8 test HBAR in settled revenue, 5 in settled supplier expense and 3 in gross margin for each verified report. Gross margin excludes gas, inference, hosting and other off-chain costs. Pending customer funds do not count as revenue. A refund does not add revenue or supplier expense, and a slashed bond goes to the customer. The owner can withdraw only settled margin. The example is testnet economics. Only report actual customer demand once an independent customer places their own order.

## Reproduce without credentials

Use a clean checkout that excludes `.env` and key files. Foundry can load a local `.env` at startup.

```sh
npm test
npm run build
npx playwright install chromium
npm run test:reports:browser
```

Use `CHROME_PATH` to select an installed Chromium-based browser. The test starts a loopback Anvil chain and serves the static build. It uses disposable unlocked local accounts and a captured public Hedera Mirror response. It covers merchant and order switching, a pending payment across reload, a dropped transaction retried with the same reference, Mirror failure before bonding and delivery, verifier approval and rejection, timeout, refund, proof download, owner withdrawal and network rejection. It does not use public-network signers or read private-key files.
