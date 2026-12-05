import { hexlify, randomBytes } from "ethers";
import type { Criteria } from "../../../services/model";

export type Payment = { customer: string; criteria: Criteria; requestId: string; hash?: string };

export function paymentKey(network: bigint, merchant: string) {
  return `aegis:report-payment:${network}:${merchant.toLowerCase()}`;
}

export function readPayment(key: string): Payment | null {
  const value = localStorage.getItem(key);
  return value === null ? null : JSON.parse(value);
}

export function startPayment(key: string, customer: string, criteria: Criteria): Payment {
  const payment = { customer, criteria, requestId: hexlify(randomBytes(32)) };
  localStorage.setItem(key, JSON.stringify(payment));
  return payment;
}

export function clearPayment(key: string, payment: Payment) {
  if (readPayment(key)?.requestId === payment.requestId) localStorage.removeItem(key);
}
