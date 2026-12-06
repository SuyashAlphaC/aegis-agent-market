"use client";

import { usePathname } from "next/navigation";
import { marketEscrows } from "../../services/escrow";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  BrowserProvider,
  Contract,
  FetchRequest,
  JsonRpcProvider,
  Interface,
  ZeroAddress,
  formatUnits,
  getAddress,
  isAddress,
  parseUnits,
  type Eip1193Provider,
  type Provider,
} from "ethers";
import { readAgentProfile, resolveAgentAddress } from "../../services/ens";
import { readTopic } from "../../services/mirror";
import type { Deployment, Entry } from "../../services/model";
import { useLedger } from "./ledger";
import type {
  AgentProfile,
  AuditEvent,
  ConsoleData,
  ConsoleProps,
  PolicyDraft,
  WalletPolicy,
} from "./console";

/**
 * Live deployment data shared by every page. Mounted once in the root layout,
 * so moving between pages keeps the wallet, audit log and ledger already read.
 */
const LiveContext = createContext<ConsoleProps | null>(null);
export function useLive() {
  const value = useContext(LiveContext);
  if (!value) throw Error("useLive must be used inside <LiveProvider>.");
  return value;
}

const marketChain = 296;
const ensChain = 11155111;
const assetBase = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const walletAbi = [
  "function owner() view returns (address)",
  "function agentKey() view returns (address)",
  "function dailyCap() view returns (uint256)",
  "function perTxMax() view returns (uint256)",
  "function windowStart() view returns (uint64)",
  "function spent() view returns (uint256)",
  "function expiry() view returns (uint64)",
  "function getAllowlist() view returns (address[])",
  "function revoked() view returns (bool)",
  "function revoke()",
  "function setPolicy(uint256,uint256,uint64,address[])",
];

function reason(e: unknown) {
  if (
    e &&
    typeof e === "object" &&
    "shortMessage" in e &&
    typeof e.shortMessage === "string"
  )
    return e.shortMessage;
  return e instanceof Error ? e.message : "Request failed";
}

async function publicAsset<T>(name: string): Promise<T | null> {
  const response = await fetch(assetBase + "/" + name, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw Error("Could not load " + name + " (HTTP " + response.status + ").");
  const body = await response.text();
  // Static hosts sometimes return their index page for an absent optional file.
  if (body.trimStart().startsWith("<")) return null;
  return JSON.parse(body) as T;
}

function isLoopback(host: string) {
  return (
    host === "localhost" || host === "[::1]" || /^127(?:\.\d+){3}$/.test(host)
  );
}

function validateDeployment(d: Deployment | null, local: boolean) {
  if (!d) return null;
  const expected = local
    ? { mode: "local", market: 31337, ens: 31338 }
    : { mode: "testnet", market: marketChain, ens: ensChain };
  if (
    d.version !== 1 ||
    d.mode !== expected.mode ||
    d.market?.chain !== expected.market ||
    d.swaps?.chain !== expected.ens ||
    !isAddress(d.market.wallet) ||
    !isAddress(d.owner) ||
    !isAddress(d.buyer) ||
    !/^0\.0\.\d+$/.test(d.topic)
  ) {
    throw Error(
      "Invalid " + expected.mode + " wallet, audit topic, or ENS deployment.",
    );
  }
  if (local) {
    const endpoints = [d.market.rpc, d.swaps.rpc, d.mirror].map(
      (endpoint) => new URL(endpoint),
    );
    if (
      !isLoopback(window.location.hostname) ||
      !d.ens?.universalResolver ||
      !isAddress(d.ens.universalResolver) ||
      endpoints.some(
        (url) =>
          !isLoopback(url.hostname) ||
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password,
      )
    ) {
      throw Error(
        "Local rehearsal requires loopback endpoints and a local ENS resolver.",
      );
    }
  }
  return d;
}

async function discoverDeployment() {
  if (isLoopback(window.location.hostname)) {
    const local = await publicAsset<Deployment>("local.json");
    if (local) return validateDeployment(local, true);
  }
  return validateDeployment(await publicAsset<Deployment>("live.json"), false);
}

function networkName(d?: Deployment | null) {
  return d?.mode === "local" ? "Local rehearsal" : "Hedera testnet";
}

function rpc(url: string) {
  const request = new FetchRequest(url);
  request.timeout = 12000;
  return new JsonRpcProvider(request, undefined, { batchMaxCount: 1 });
}

function displayAmount(value: bigint, decimals: number) {
  return formatUnits(value, decimals).replace(/\.0$/, "");
}

async function policySnapshot(
  d: Deployment,
  provider: Provider,
): Promise<WalletPolicy> {
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(d.market.chain))
    throw Error("Wallet RPC is connected to the wrong network.");
  const head = await provider.getBlock("latest");
  if (!head) throw Error("Wallet RPC has no recent block.");
  const at = { blockTag: head.number };
  const wallet = new Contract(d.market.wallet, walletAbi, provider);
  const [
    owner,
    agentKey,
    cap,
    max,
    expiry,
    start,
    spent,
    revoked,
    allowlist,
    balance,
  ] = await Promise.all([
    wallet.owner(at),
    wallet.agentKey(at),
    wallet.dailyCap(at),
    wallet.perTxMax(at),
    wallet.expiry(at),
    wallet.windowStart(at),
    wallet.spent(at),
    wallet.revoked(at),
    wallet.getAllowlist(at),
    provider.getBalance(d.market.wallet, head.number),
  ]);
  if (getAddress(d.owner) !== owner || getAddress(d.buyer) !== agentKey)
    throw Error("Live manifest and wallet authority disagree.");
  const used =
    BigInt(head.timestamp) < BigInt(start) + 86400n ? BigInt(spent) : 0n;
  const decimals = d.mode === "local" ? 18 : 8;
  return {
    address: getAddress(d.market.wallet),
    owner,
    agentKey,
    dailyCap: displayAmount(cap, decimals),
    perTxMax: displayAmount(max, decimals),
    expiry: Number(expiry),
    allowlist: [...allowlist],
    spent: displayAmount(used, decimals),
    revoked,
    balance: displayAmount(balance, 18),
    symbol: d.mode === "local" ? "test HBAR" : "HBAR",
  };
}

function activity(entry: Entry): AuditEvent {
  const {
    sequence,
    type,
    txId,
    timestamp,
    jobId,
    agent,
    payloadHash,
    payload,
    chain,
  } = entry;
  const verdict =
    type === "VERDICT" &&
    payload.accepted !== false &&
    typeof payload.passed === "boolean"
      ? payload.passed
      : undefined;
  const detail = Object.entries(payload)
    .map(([key, value]) => key + " = " + String(value))
    .join(" · ");
  const explorerUrl =
    chain === marketChain
      ? "https://hashscan.io/testnet/transaction/" + txId
      : chain === ensChain
        ? "https://sepolia.etherscan.io/tx/" + txId
        : undefined;
  return {
    sequence,
    type,
    txId,
    timestamp,
    jobId,
    agent,
    payloadHash,
    verdict,
    detail,
    explorerUrl,
  };
}

function countRecord(
  value: string | undefined,
  upper = Number.MAX_SAFE_INTEGER,
) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= upper ? number : undefined;
}

async function profile(
  name: string,
  d: Deployment,
  provider: Provider,
): Promise<AgentProfile> {
  const record = await readAgentProfile(
    provider,
    name,
    d.ens.universalResolver,
  );
  const role = record.name.endsWith("." + d.parent)
    ? record.name.split(".")[0]
    : undefined;
  return {
    ...record,
    role,
    score: countRecord(record.records["aegis.score"], 100),
    jobs: countRecord(record.records["aegis.jobs"]),
  };
}

async function writePolicy(
  d: Deployment,
  action: PolicyDraft | "revoke",
  ens: Provider,
) {
  const injected = (window as Window & { ethereum?: Eip1193Provider }).ethereum;
  if (!injected)
    throw Error(
      "Connect an EVM browser wallet holding the policy owner account.",
    );
  if (
    BigInt(await injected.request({ method: "eth_chainId" })) !==
    BigInt(d.market.chain)
  ) {
    throw Error(
      "Switch the browser wallet to " +
        networkName(d) +
        " (chain " +
        d.market.chain +
        ") and try again.",
    );
  }
  const browser = new BrowserProvider(injected);
  try {
    const signer = await browser.getSigner();
    const wallet = new Contract(getAddress(d.market.wallet), walletAbi, signer);
    const [network, owner, sender] = await Promise.all([
      browser.getNetwork(),
      wallet.owner(),
      signer.getAddress(),
    ]);
    if (
      network.chainId !== BigInt(d.market.chain) ||
      owner !== getAddress(d.owner) ||
      sender !== owner
    ) {
      throw Error(
        "Use the deployed wallet’s owner account on " + networkName(d) + ".",
      );
    }
    const gas = { gasLimit: 1_500_000n, chainId: d.market.chain };
    let tx;
    if (action === "revoke") tx = await wallet.revoke(gas);
    else {
      const addresses = await Promise.all(
        action.allowlist.map(async (entry) =>
          isAddress(entry)
            ? getAddress(entry)
            : resolveAgentAddress(ens, entry, d.ens.universalResolver),
        ),
      );
      if (addresses.includes(ZeroAddress))
        throw Error("Remove the zero address from the allowlist.");
      const decimals = d.mode === "local" ? 18 : 8;
      const args = [
        parseUnits(action.dailyCap, decimals),
        parseUnits(action.perTxMax, decimals),
        action.expiry,
        [...new Set(addresses)],
      ];
      tx = await wallet.setPolicy(...args, gas);
    }
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1)
      throw Error("The wallet transaction did not confirm.");
  } finally {
    browser.destroy();
  }
}

const auditLogs = new Interface([
  "event SpendExecuted(address indexed token,address indexed to,uint256 amount)",
  "event SpendBlocked(address indexed token,address indexed to,uint256 amount,string reason)",
  "event JobCreated(uint256 indexed jobId,address indexed buyer,address indexed worker,uint256 amount,uint256 bond,bytes32 criteriaHash,uint64 deadline,address verifier)",
  "event JobAccepted(uint256 indexed jobId)",
  "event Delivered(uint256 indexed jobId,bytes32 deliveryHash)",
  "event ReviewExpired(uint256 indexed jobId)",
  "event Resolved(uint256 indexed jobId,bool verdict,bool timedOut)",
]);
const eventNames = {
  SPEND_EXECUTED: "SpendExecuted",
  SPEND_BLOCKED: "SpendBlocked",
  JOB_CREATED: "JobCreated",
  JOB_ACCEPTED: "JobAccepted",
  DELIVERED: "Delivered",
  REVIEW_EXPIRED: "ReviewExpired",
  VERDICT: "Resolved",
};
async function confirmedAudit(
  d: Deployment,
  market: Provider,
  swaps: Provider,
  cache: Set<string>,
) {
  const entries = await readTopic(d.mirror, d.topic);
  // Receipts are fetched in parallel; failures are still reported for the
  // earliest sequence, and nothing is returned unless every entry checks out.
  const checks = entries.map(async (e) => {
    const identity = [
      e.chain,
      e.txId,
      e.index,
      e.type,
      e.payloadHash,
      e.jobId,
    ].join("/");
    if (cache.has(identity)) return "";
    const onMarket = e.chain === d.market.chain;
    if (!onMarket && e.chain !== d.swaps.chain)
      throw Error("Unrecognized audit chain");
    const spend = e.type.startsWith("SPEND_");
    if (!spend && !onMarket) throw Error("Escrow event on unexpected chain");
    const address = spend
      ? onMarket
        ? d.market.wallet
        : d.swaps.wallet
      : marketEscrows(d.market).find((a) => a.toLowerCase() === String(e.payload.escrow).toLowerCase());
    if (!address) throw Error("Audit entry references an unknown escrow");
    const provider = onMarket ? market : swaps;
    const receipt = await provider.getTransactionReceipt(e.txId);
    const log =
      receipt?.status === 1 &&
      receipt.logs.find(
        (l) =>
          l.index === e.index &&
          l.address.toLowerCase() === address.toLowerCase(),
      );
    const decoded = log && auditLogs.parseLog(log);
    if (
      !decoded ||
      decoded.name !== eventNames[e.type] ||
      (!spend && String(decoded.args.jobId) !== e.jobId) ||
      (e.type === "VERDICT" && decoded.args.verdict !== e.payload.passed) ||
      (spend &&
        (String(decoded.args.amount) !== e.payload.amount ||
          String(decoded.args.to).toLowerCase() !==
            String(e.payload.to).toLowerCase()))
    ) {
      throw Error("Receipt does not confirm audit sequence " + e.sequence);
    }
    return identity;
  });
  const results = await Promise.allSettled(checks);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  for (const r of results)
    if (r.status === "fulfilled" && r.value) cache.add(r.value);
  return entries;
}
/** Dispatched on window when a page is about to show agent profiles. */
export const PROFILES_EVENT = "aegis:profiles";
export function LiveProvider({ children }: { children: React.ReactNode }) {
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [discovered, setDiscovered] = useState(false);
  const [configError, setConfigError] = useState("");
  const [live, setLive] = useState<ConsoleData | null>(null);
  const [busy, setBusy] = useState(false),
    [signing, setSigning] = useState(false),
    [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0),
    [initialAgent, setInitialAgent] = useState("");
  const refresh = useRef<() => Promise<void>>(async () => {});
  const loadProfiles = useRef<() => void>(() => {});
  const ensProvider = useRef<JsonRpcProvider | null>(null);
  // The Reports page has its own data flow; skip the dashboard reads there.
  const pathname = usePathname() ?? "/";
  const enabled = !pathname.startsWith("/reports");
  // ENS profiles are only shown on the home page and the Agents page; the
  // lookup is costly (ENS name normalisation), so skip it everywhere else.
  // On the home page they are requested when the agents scene comes near
  // (see PROFILES_EVENT), not on load.
  const [homeAsked, setHomeAsked] = useState(false);
  const profilesWanted =
    (pathname === "/" && homeAsked) || pathname.startsWith("/agents");
  const wantProfiles = useRef(profilesWanted);
  wantProfiles.current = profilesWanted;
  useEffect(() => {
    const ask = () => setHomeAsked(true);
    window.addEventListener(PROFILES_EVENT, ask);
    return () => window.removeEventListener(PROFILES_EVENT, ask);
  }, []);
  const network = useLedger(
    enabled && discovered && deployment?.mode !== "local",
  );
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setInitialAgent(
      new URLSearchParams(window.location.search).get("agent")?.trim() ?? "",
    );
    discoverDeployment()
      .then(
        (d) => {
          if (active) {
            setDeployment(d);
            setConfigError("");
          }
        },
        (err) => {
          if (active) setConfigError(reason(err));
        },
      )
      .finally(() => {
        if (active) setDiscovered(true);
      });
    return () => {
      active = false;
    };
  }, [attempt, enabled]);
  useEffect(() => {
    if (!deployment || !enabled) return;
    const confirmed = new Set<string>();
    let active = true,
      reading = false,
      again = false,
      lastProfiles = 0;
    let cachedProfiles: AgentProfile[] = [],
      profileWarning = "";
    const market = rpc(deployment.market.rpc),
      ens = rpc(deployment.swaps.rpc);
    ensProvider.current = ens;
    async function update() {
      if (!active || !deployment) return;
      if (reading) {
        // Run once more when the current read finishes.
        again = true;
        return;
      }
      reading = true;
      setBusy(true);
      const warnings: string[] = [];
      try {
        const [policy, log] = await Promise.allSettled([
          policySnapshot(deployment, market),
          confirmedAudit(deployment, market, ens, confirmed),
        ]);
        if (!active) return;
        if (policy.status === "rejected")
          warnings.push("Wallet read failed. " + reason(policy.reason));
        if (log.status === "rejected")
          warnings.push("HCS read failed. " + reason(log.reason));
        const publish = () => {
          setLive((previous) => ({
            network: networkName(deployment),
            auditReady: log.status === "fulfilled" || !!previous?.auditReady,
            topic: deployment.topic,
            profiles: cachedProfiles,
            events:
              log.status === "fulfilled"
                ? log.value.map(activity)
                : (previous?.events ?? []),
            policy:
              policy.status === "fulfilled"
                ? policy.value
                : (previous?.policy ?? null),
          }));
          setError(
            [...warnings, ...(profileWarning ? [profileWarning] : [])].join(" "),
          );
        };
        // Show the records as soon as they are confirmed; agent profiles from
        // ENS follow in a second update instead of holding the page back.
        publish();
        if (wantProfiles.current && Date.now() - lastProfiles > 60000) {
          const names = Array.from(
            new Set([
              ...(log.status === "fulfilled"
                ? log.value
                    .map((e) => e.agent)
                    .filter((name) => name.endsWith("." + deployment.parent))
                : []),
            ]),
          );
          const results = await Promise.allSettled(
            names.map((name) => profile(name, deployment, ens)),
          );
          if (!active) return;
          cachedProfiles = results.flatMap((r, i) =>
            r.status === "fulfilled"
              ? [r.value]
              : cachedProfiles.filter((p) => p.name === names[i]),
          );
          const failed = results.filter((r) => r.status === "rejected");
          profileWarning = failed.length
            ? "ENS lookup failed for " +
              failed.length +
              " of " +
              names.length +
              " profiles. " +
              reason(failed[0].reason)
            : "";
          lastProfiles = Date.now();
        }
        publish();
      } catch (e) {
        if (active) setError(reason(e));
      } finally {
        reading = false;
        if (again && active) {
          again = false;
          void update();
        }
        if (active) setBusy(false);
      }
    }
    refresh.current = update;
    loadProfiles.current = () => {
      if (!cachedProfiles.length) void update();
    };
    void update();
    const timer = window.setInterval(() => {
      if (!document.hidden) void update();
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
      refresh.current = async () => {};
      ensProvider.current = null;
      market.destroy();
      ens.destroy();
    };
  }, [deployment, enabled]);
  // Arriving on a page that shows profiles: fetch them if not loaded yet.
  useEffect(() => {
    if (profilesWanted) loadProfiles.current();
  }, [profilesWanted]);
  const manualRefresh = () => {
    if (deployment) void refresh.current();
    else setAttempt((i) => i + 1);
    if (deployment?.mode !== "local") network.refresh();
  };
  const selectProfile = useCallback(
    async (name: string) => {
      if (!deployment || !ensProvider.current)
        throw Error("The Sepolia ENS connection is unavailable.");
      return profile(name, deployment, ensProvider.current);
    },
    [deployment],
  );
  async function apply(action: PolicyDraft | "revoke") {
    if (signing || !deployment || !ensProvider.current)
      throw Error("A live owner wallet is required.");
    setSigning(true);
    try {
      await writePolicy(deployment, action, ensProvider.current);
      await refresh.current();
    } finally {
      setSigning(false);
    }
  }

  const data = live ?? {
    network: networkName(deployment),
    topic: deployment?.topic ?? "",
    events: [],
    profiles: [],
    policy: null,
    auditReady: false,
  };
  const deploymentStatus = deployment
    ? ""
    : !discovered
      ? "Checking Aegis deployment…"
      : configError
        ? "Aegis deployment configuration unavailable."
        : "Aegis contracts and ENS profiles have not been connected to this site.";
  const value: ConsoleProps = {
    data,
    initialAgent: live ? initialAgent : undefined,
    ledger: network.ledger,
    showLedger: deployment?.mode !== "local",
    deploymentStatus,
    onPolicy: apply,
    onSelectProfile: selectProfile,
    onRefresh: manualRefresh,
    error: error || configError,
    busy: busy || signing || network.busy,
  };
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
