import { AbiCoder, Contract, ZeroAddress, getAddress, isAddress, formatUnits, keccak256, type ContractRunner } from "ethers";
import { validateCriteria } from "./mirror";
import { digest, type Criteria, type Report } from "./model";

export const hederaTestnet = 296n;
export const rehearsalChain = 31337n;
export const testnetRpc = "https://testnet.hashio.io/api";

const salesAbi = [
  "function owner() view returns (address)",
  "function worker() view returns (address)",
  "function escrow() view returns (address)",
  "function price() view returns (uint256)",
  "function supplierCost() view returns (uint256)",
  "function withdrawable() view returns (uint256)",
  "function settledRevenue() view returns (uint256)",
  "function settledSupplierCost() view returns (uint256)",
  "function orders(uint256) view returns (address customer,uint64 account,uint64 start,uint64 end,bool settled,uint256 refund)",
  "function purchase(uint64 account,uint64 start,uint64 end,bytes32 requestId) payable returns (uint256)",
  "function orderForRequest(address customer,bytes32 requestId) view returns (uint256)",
  "function settle(uint256 id)",
  "function claimRefund(uint256 id,address destination)",
  "function withdraw(address destination,uint256 amount)",
  "event Purchased(uint256 indexed id,address indexed customer,bytes32 criteriaHash,uint256 price,uint256 cost)",
];
const escrowAbi = [
  "function trustedVerifier() view returns (address)",
  "function jobs(uint256) view returns (address buyer,address worker,address verifier,uint256 amount,uint256 bond,bytes32 criteriaHash,bytes32 deliveryHash,uint64 deadline,uint8 state)",
  "function reviewDeadline(uint256) view returns (uint256)",
  "function results(uint256) view returns (uint64 transactions,int256 netTinybar)",
  "function accept(uint256 id) payable",
  "function submitReport(uint256 id,uint64 transactions,int256 netTinybar)",
  "function resolve(uint256 id,bool verdict)",
];

export const reportSales = (address: string, runner: ContractRunner) => new Contract(address, salesAbi, runner);
export const reportEscrow = (address: string, runner: ContractRunner) => new Contract(address, escrowAbi, runner);

const maxUint64 = 2n ** 64n - 1n;
const coder = AbiCoder.defaultAbiCoder();

export function reportMarket(address: string, network: bigint, configured: string) {
  if (network !== rehearsalChain) {
    if (network !== hederaTestnet || !isAddress(configured) || getAddress(configured) === ZeroAddress)
      throw Error("Paid reports are unavailable until the operator configures the Hedera testnet merchant.");
    if (!isAddress(address) || getAddress(address) !== getAddress(configured))
      throw Error("This link points to a different merchant. Open the configured report contract to continue.");
  }
  if (!isAddress(address) || getAddress(address) === ZeroAddress) throw Error("Enter a valid ReportSales contract address.");
  return getAddress(address);
}

export function orderTerms(criteria: Criteria) {
  validateCriteria(criteria);
  const terms = [
    BigInt(criteria.account.slice(4)),
    BigInt(criteria.start.replace(".", "")),
    BigInt(criteria.end.replace(".", "")),
  ] as const;
  if (terms[0] >= 2n ** 38n || terms.some((field) => field > maxUint64)) throw Error("Account or time exceeds the supported range.");
  return terms;
}

export function criteriaFor(account: bigint, start: bigint, end: bigint): Criteria {
  const timestamp = (value: bigint) => {
    const digits = value.toString().padStart(10, "0");
    return `${digits.slice(0, -9)}.${digits.slice(-9)}`;
  };
  return { schema: "hedera-net-hbar/v1", account: `0.0.${account}`, start: timestamp(start), end: timestamp(end) };
}

export function termsDigest(criteria: Criteria) {
  return keccak256(coder.encode(["uint64", "uint64", "uint64"], orderTerms(criteria)));
}

export function deliveryDigest(criteriaHash: string, transactions: number | bigint, netTinybar: string | bigint) {
  return keccak256(coder.encode(["bytes32", "uint64", "int256"], [criteriaHash, transactions, netTinybar]));
}

export function matchesDelivery(criteria: Criteria, report: Report, deliveryHash: string) {
  return report.criteriaHash === digest(criteria) && deliveryDigest(termsDigest(criteria), report.transactions, report.netTinybar) === deliveryHash;
}

export function relayValue(amount: bigint, chain: bigint) {
  if (chain === hederaTestnet) return amount * 10n ** 10n;
  if (chain === rehearsalChain) return amount;
  throw Error("Unsupported payment network.");
}

export function formatPayment(amount: bigint, chain: bigint) {
  return formatUnits(relayValue(amount, chain), 18);
}
