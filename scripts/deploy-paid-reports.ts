import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { ContractFactory, ZeroAddress, getAddress, parseUnits } from "ethers";

const [workerInput, verifierInput, priceInput, costInput] = process.argv.slice(2);
if (!workerInput || !verifierInput || !priceInput || !costInput) {
  throw Error("Usage: npm run reports:deploy -- WORKER VERIFIER PRICE_HBAR SUPPLIER_COST_HBAR");
}
const worker = getAddress(workerInput);
const verifier = getAddress(verifierInput);
const price = parseUnits(priceInput, 8);
const cost = parseUnits(costInput, 8);
if (worker === verifier || worker === ZeroAddress || verifier === ZeroAddress || cost <= 0n || price <= cost) {
  throw Error("Supply different worker and verifier addresses, with price greater than a positive cost.");
}

const artifact = JSON.parse(await readFile("out/ReportSales.sol/ReportSales.json", "utf8"));
const transaction = await new ContractFactory(artifact.abi, artifact.bytecode.object).getDeployTransaction(worker, verifier, price, cost);
const data = String(transaction.data);
if (!/^0x[0-9a-f]+$/i.test(data)) throw Error("Invalid compiled deployment transaction.");

const server = createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/") {
    response.writeHead(404).end();
    return;
  }
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-frame-options", "DENY");
  response.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deploy Aegis ReportSales</title></head><body>
<h1>Deploy Aegis ReportSales</h1>
<p>Select Hedera Testnet (296) and the merchant owner account in your EVM wallet.</p>
<dl><dt>Worker</dt><dd>${worker}</dd><dt>Verifier</dt><dd>${verifier}</dd>
<dt>Price (tinybar)</dt><dd>${price}</dd><dt>Supplier cost (tinybar)</dt><dd>${cost}</dd></dl>
<button id="deploy">Deploy with connected wallet</button>
<p id="status" role="status"></p><a id="transaction" hidden>View deployment transaction on HashScan</a>
<script>
const button = document.getElementById('deploy');
const status = document.getElementById('status');
const worker = ${JSON.stringify(worker.toLowerCase())};
const verifier = ${JSON.stringify(verifier.toLowerCase())};
button.onclick = async () => {
  button.disabled = true;
  let hash;
  try {
    const wallet = window.ethereum;
    if (!wallet) throw Error('Open this page in a browser with an EVM wallet.');
    const request = (method, params = []) => wallet.request({ method, params });
    if (BigInt(await request('eth_chainId')) !== 296n) throw Error('Select Hedera Testnet (296) before deploying.');
    const [from] = await request('eth_requestAccounts');
    if (!from || [worker, verifier].includes(from.toLowerCase())) throw Error('Use a separate merchant owner account.');
    if (BigInt(await request('eth_chainId')) !== 296n) throw Error('Wallet network changed. Select Hedera Testnet (296).');
    status.textContent = 'Approve the deployment in your wallet.';
    hash = await request('eth_sendTransaction', [{ from, chainId: '0x128', data: ${JSON.stringify(data)} }]);
    const link = document.getElementById('transaction');
    link.href = 'https://hashscan.io/testnet/transaction/' + hash;
    link.hidden = false;
    status.textContent = 'Waiting for the testnet receipt.';
    for (let attempt = 0; attempt < 45; attempt++) {
      if (BigInt(await request('eth_chainId')) !== 296n) throw Error('Wallet network changed. Check HashScan before retrying.');
      const receipt = await request('eth_getTransactionReceipt', [hash]);
      if (receipt) {
        if (receipt.status !== '0x1' || !receipt.contractAddress) throw Error('Testnet deployment failed. Check HashScan.');
        status.textContent = 'ReportSales address: ' + receipt.contractAddress + '. Set NEXT_PUBLIC_REPORT_SALES to this address, rebuild Aegis and open /reports/.';
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw Error('Receipt still pending. Check HashScan before retrying.');
  } catch (error) {
    status.textContent = error.message || String(error);
    if (!hash) button.disabled = false;
  }
};
</script></body></html>`);
});

server.listen(0, "127.0.0.1", () => {
  const { port } = server.address() as { port: number };
  console.log(`Open http://127.0.0.1:${port} in your wallet browser. Press Ctrl+C when done.`);
});
