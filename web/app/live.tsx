"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BrowserProvider,
  Contract,
  FetchRequest,
  JsonRpcProvider,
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
import Console, {
  type AgentProfile,
  type AuditEvent,
  type ConsoleData,
  type PolicyDraft,
  type WalletPolicy,
} from "./console";

type Mode = "live" | "replay";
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

async function recorded() {
  const data = await publicAsset<ConsoleData>("replay.json");
  if (
    data &&
    (!Array.isArray(data.events) ||
      !Array.isArray(data.profiles) ||
      typeof data.network !== "string")
  ) {
    throw Error("Replay data is incomplete.");
  }
  return data;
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

type Availability = {
  deployment: Deployment | null;
  replay: ConsoleData | null;
  configError: string;
  replayError: string;
};

export default function LiveConsole() {
  const [available, setAvailable] = useState<Availability | null>(null);
  const [mode, setMode] = useState<Mode>("replay"),
    [live, setLive] = useState<ConsoleData | null>(null);
  const [busy, setBusy] = useState(false),
    [signing, setSigning] = useState(false),
    [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0),
    [initialAgent, setInitialAgent] = useState("");
  const refresh = useRef<() => Promise<void>>(async () => {});
  const ensProvider = useRef<JsonRpcProvider | null>(null);

  useEffect(() => {
    let mounted = true;
    const query = new URLSearchParams(window.location.search);
    const desired = query.get("mode");
    setInitialAgent(query.get("agent")?.trim() ?? "");
    void Promise.allSettled([recorded(), discoverDeployment()]).then(
      ([snapshot, manifest]) => {
        if (!mounted) return;
        const replay = snapshot.status === "fulfilled" ? snapshot.value : null;
        const deployment =
          manifest.status === "fulfilled" ? manifest.value : null;
        setAvailable({
          replay,
          deployment,
          configError:
            manifest.status === "rejected" ? reason(manifest.reason) : "",
          replayError:
            snapshot.status === "rejected" ? reason(snapshot.reason) : "",
        });
        setMode(
          desired === "live" || (desired !== "replay" && !!deployment)
            ? "live"
            : "replay",
        );
        setError("");
      },
    );
    return () => {
      mounted = false;
    };
  }, [attempt]);

  const deployment = available?.deployment;
  useEffect(() => {
    if (mode !== "live" || !deployment) return;
    let active = true,
      reading = false,
      lastProfiles = 0;
    let cachedProfiles: AgentProfile[] = [],
      profileWarning = "";
    const market = rpc(deployment.market.rpc),
      ens = rpc(deployment.swaps.rpc);
    ensProvider.current = ens;
    async function update() {
      if (!active || reading || !deployment) return;
      reading = true;
      setBusy(true);
      const warnings: string[] = [];
      try {
        const [policy, log] = await Promise.allSettled([
          policySnapshot(deployment, market),
          readTopic(deployment.mirror, deployment.topic),
        ]);
        if (!active) return;
        if (policy.status === "rejected")
          warnings.push("Wallet read failed. " + reason(policy.reason));
        if (log.status === "rejected")
          warnings.push("HCS read failed. " + reason(log.reason));
        if (Date.now() - lastProfiles > 60000) {
          const names = Array.from(
            new Set([
              ...["buyer", "honest", "rogue"].map(
                (label) => label + "." + deployment.parent,
              ),
              ...(log.status === "fulfilled"
                ? log.value.map((e) => e.agent).filter(Boolean)
                : []),
            ]),
          );
          const results = await Promise.allSettled(
            names.map((name) => profile(name, deployment, ens)),
          );
          if (!active) return;
          cachedProfiles = results.map((r, i) =>
            r.status === "fulfilled"
              ? r.value
              : (cachedProfiles.find((p) => p.name === names[i]) ?? {
                  name: names[i],
                }),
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
        if (profileWarning) warnings.push(profileWarning);
        setLive((previous) => ({
          network: networkName(deployment),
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
        setError(warnings.join(" "));
      } catch (e) {
        if (active) setError(reason(e));
      } finally {
        reading = false;
        if (active) setBusy(false);
      }
    }
    refresh.current = update;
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
  }, [deployment, mode]);

  const switchMode = (next: Mode) => {
    if (signing) return;
    setMode(next);
    setError("");
    setBusy(false);
    const url = new URL(window.location.href);
    url.searchParams.set("mode", next);
    window.history.replaceState(null, "", url);
  };
  const manualRefresh = () => {
    if (mode === "live" && deployment) void refresh.current();
    else {
      setAvailable(null);
      setAttempt((i) => i + 1);
    }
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
    if (mode !== "live" || signing || !deployment || !ensProvider.current)
      throw Error("A live owner wallet is required.");
    setSigning(true);
    try {
      await writePolicy(deployment, action, ensProvider.current);
      await refresh.current();
    } finally {
      setSigning(false);
    }
  }

  if (!available)
    return (
      <main className="film-stage film-loading">
        <div className="paper-grid" aria-hidden="true" />
        <img
          alt=""
          className="loading-cortex"
          src={assetBase + "/visuals/cortex.webp"}
        />
        <p role="status">Opening Aegis…</p>
      </main>
    );
  const current = mode === "replay" ? available.replay : live;
  const missing =
    mode === "replay" && !current
      ? available.replayError || "The recorded run is unavailable."
      : mode === "live" && !deployment
        ? available.configError ||
          "Live mode needs a testnet deployment manifest."
        : "";
  return (
    <>
      {current ? (
        <Console
          key={mode}
          data={current}
          initialAgent={initialAgent}
          source={mode}
          onPolicy={apply}
          onSelectProfile={selectProfile}
          onRefresh={manualRefresh}
          error={error || available.configError}
          busy={busy || signing}
        />
      ) : (
        <main className="workspace">
          <div className="titlebar">
            <h1>Aegis</h1>
          </div>
          {missing || error ? (
            <>
              <p role="alert" className="notice error">
                {missing || error}
              </p>
              <button className="refresh-btn" onClick={manualRefresh}>
                Retry connection
              </button>
            </>
          ) : (
            <p role="status">
              Reading wallet, audit records, and ENS profiles from{" "}
              {networkName(deployment)}…
            </p>
          )}
        </main>
      )}
      {((available.replay && mode === "live") ||
        (deployment && mode === "replay")) && (
        <div className="workspace mode-switcher">
          <button
            type="button"
            className="refresh-btn"
            disabled={signing}
            onClick={() => switchMode(mode === "live" ? "replay" : "live")}
          >
            {mode === "live"
              ? "Open recorded replay"
              : deployment?.mode === "local"
                ? "Open local rehearsal"
                : "Open live testnet"}
          </button>
        </div>
      )}
    </>
  );
}
