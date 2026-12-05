"use client";

import { useEffect, useState } from "react";
import { getAddress, maxUint256, parseAbiItem, parseUnits, toHex, type Address, type Hash } from "viem";
import { tokenAbi } from "../lib/abi";
import { DEST, destClients, lasnaClient, txUrl, type ChainKey } from "../lib/chains";
import { deployment } from "../lib/deployment";
import { fmt, seconds, short } from "../lib/format";
import { explain, send } from "../lib/wallet";
import { useLapseContext } from "./Providers";
import { Dot } from "./ui";

const REACTIVE = deployment.lasna.LapseReactive;
const WALLET = deployment.wallet;
const tracked = parseAbiItem(
  "event Tracked(uint256 indexed chainId, address indexed token, address indexed spender, uint256 amount, uint64 expiresAt, bytes32 originTx)",
);
const requested = parseAbiItem(
  "event LapseRequested(uint256 indexed chainId, address indexed token, address indexed spender, uint8 reason, uint8 attempt)",
);
const lapsed = parseAbiItem("event Lapsed(address indexed token, address indexed spender, uint256 previousAllowance)");

const randomAddress = () => getAddress(toHex(crypto.getRandomValues(new Uint8Array(20))));

/** Stop following a loop after this long; it still shows under Activity when it lands. */
const FOLLOW_MS = 5 * 60_000;

interface Loop {
  chain: ChainKey;
  token: Address;
  spender: Address;
  unlimited: boolean;
  approve: { hash: Hash; block: bigint };
  lasnaFrom: bigint;
  startedAt: number;
  seen?: { hash: Hash; expiresAt: bigint };
  requested?: Hash;
  revoke?: { hash: Hash; block: bigint; ts: number };
}

/**
 * Signs an approval from the protected wallet and follows the loop on chain: the approval,
 * LapseReactive on Lasna, and the revoke back on the same chain. Connected as the protected wallet,
 * the browser wallet signs it. Connected as anyone else, the Lapse server can sign as the demo
 * wallet instead (/api/demo holds that key), and the panel says so.
 */
export function TryIt() {
  const { view, flash, account, connect } = useLapseContext();
  const isProtected = !!account && account.toLowerCase() === WALLET.toLowerCase();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [loop, setLoop] = useState<Loop | null>(null);
  const [pick, setPick] = useState("");

  useEffect(() => {
    fetch("/api/demo")
      .then((r) => r.json())
      .then((d) => setEnabled(!!d.enabled))
      .catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    if (!loop || loop.revoke) return;
    let stopped = false;
    const tick = async () => {
      if (Date.now() - loop.startedAt > FOLLOW_MS) return;
      const pub = destClients[loop.chain];
      const args = { chainId: BigInt(DEST[loop.chain].chain.id), token: loop.token, spender: loop.spender };
      const found: Partial<Loop> = {};
      try {
        if (!loop.seen) {
          const [t] = await lasnaClient.getLogs({ address: REACTIVE, event: tracked, args, fromBlock: loop.lasnaFrom });
          if (t) found.seen = { hash: t.transactionHash, expiresAt: t.args.expiresAt! };
        }
        if (!loop.requested) {
          const [r] = await lasnaClient.getLogs({ address: REACTIVE, event: requested, args, fromBlock: loop.lasnaFrom });
          if (r) found.requested = r.transactionHash;
        }
        // Base Sepolia's public RPC caps getLogs at 200 blocks, so search the most recent ones.
        const latest = await pub.getBlockNumber();
        const from = latest - 150n > loop.approve.block ? latest - 150n : loop.approve.block;
        const [l] = await pub.getLogs({
          address: WALLET,
          event: lapsed,
          args: { token: loop.token, spender: loop.spender },
          fromBlock: from,
          toBlock: latest,
        });
        if (l) {
          const block = await pub.getBlock({ blockNumber: l.blockNumber });
          found.revoke = { hash: l.transactionHash, block: l.blockNumber, ts: Number(block.timestamp) };
        }
      } catch {
        // an RPC hiccup: the next tick tries again
      }
      if (!stopped && Object.keys(found).length) {
        setLoop((cur) => (cur && cur.approve.hash === loop.approve.hash ? { ...cur, ...found } : cur));
      }
    };
    tick();
    const id = window.setInterval(tick, 1500);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [loop]);

  const approve = async (label: string, chain: ChainKey, trusted?: Address) => {
    if (busy) return;
    setBusy(label);
    try {
      const lasnaFrom = (await lasnaClient.getBlockNumber()) - 2n;
      let signed: { spender: Address; unlimited: boolean; hash: Hash; block: bigint };
      if (isProtected) {
        const spender = trusted ?? randomAddress();
        const unlimited = !trusted;
        const hash = await send(
          {
            chain: DEST[chain].chain,
            address: DEST[chain].usdc,
            abi: tokenAbi,
            functionName: "approve",
            args: [spender, unlimited ? maxUint256 : parseUnits("25", 6)],
            from: { address: WALLET, role: "protected wallet" },
            label: unlimited ? "Approve unlimited USDC" : "Approve 25 USDC",
          },
          flash,
        );
        const receipt = await destClients[chain].waitForTransactionReceipt({ hash });
        signed = { spender, unlimited, hash, block: receipt.blockNumber };
      } else {
        const res = await fetch("/api/demo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chain, spender: trusted }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "The approval could not be sent.");
        signed = { spender: data.spender, unlimited: data.unlimited, hash: data.hash, block: BigInt(data.block) };
      }
      setLoop({
        chain,
        token: DEST[chain].usdc,
        spender: signed.spender,
        unlimited: signed.unlimited,
        approve: { hash: signed.hash, block: signed.block },
        lasnaFrom,
        startedAt: Date.now(),
      });
    } catch (e) {
      flash(explain(e));
    } finally {
      setBusy(null);
    }
  };

  const canSign = isProtected || (!!account && enabled);
  const trusted = view.trusted.filter((t) => t.address);
  const chosen = trusted.find((t) => t.id === pick) ?? trusted[0];

  return (
    <div className="card tryit">
      <div style={{ fontWeight: 500, marginBottom: 4 }}>Watch it work</div>
      <div style={{ fontSize: 14, color: "var(--muted)", maxWidth: "38em" }}>
        In real use, approvals come from the dApps you use. Here the protected wallet signs one on testnet, and you can watch Lapse take it back.
      </div>
      <div className="tryit-who">
        {!account ? (
          <>
            <span>Connect the wallet Lapse protects ({short(WALLET)}) to sign approvals yourself.</span>
            <button className="btn btn-ink btn-sm" onClick={connect}>Connect wallet</button>
          </>
        ) : isProtected ? (
          <span>
            <Dot color="var(--accent)" size={7} /> Connected as the protected wallet. Your wallet signs each approval.
          </span>
        ) : enabled ? (
          <span>
            Connected as {short(account)}, not the protected wallet ({short(WALLET)}). Switch to it in your wallet to sign yourself, or let the Lapse server sign as the demo wallet with the buttons below.
          </span>
        ) : (
          <span>Connected as {short(account)}. Switch to the protected wallet ({short(WALLET)}) in your wallet to sign approvals.</span>
        )}
      </div>

      <div className="tryit-row">
        <span>Unlimited USDC to an unknown address</span>
        <div className="tryit-actions">
          {(["base", "uni"] as ChainKey[]).map((key) => (
            <button key={key} className="btn btn-ink btn-sm" disabled={!!busy || !canSign} onClick={() => approve(`u${key}`, key)}>
              {busy === `u${key}` ? (isProtected ? "Confirm in wallet…" : "Signing…") : DEST[key].name}
            </button>
          ))}
        </div>
      </div>

      <div className="tryit-row">
        <span>25 USDC to a trusted spender</span>
        {chosen ? (
          <div className="tryit-actions">
            <select className="field" value={chosen.id} onChange={(e) => setPick(e.target.value)} aria-label="Trusted spender">
              {trusted.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {DEST[t.chain].name} · {t.ttl === "None" ? "no deadline" : t.ttl}
                </option>
              ))}
            </select>
            <button className="btn btn-ink btn-sm" disabled={!!busy || !canSign} onClick={() => approve("t", chosen.chain, chosen.address)}>
              {busy === "t" ? (isProtected ? "Confirm in wallet…" : "Signing…") : "Approve"}
            </button>
          </div>
        ) : (
          <span style={{ fontSize: 14, color: "var(--muted)" }}>Trust a spender under Policy first.</span>
        )}
      </div>

      {loop && <Tracker loop={loop} now={view.now} />}
    </div>
  );
}

function Tracker({ loop, now }: { loop: Loop; now: number }) {
  const d = DEST[loop.chain];
  const waiting = !loop.revoke && Date.now() - loop.startedAt > FOLLOW_MS;

  let lasna: Step;
  if (loop.requested) lasna = { done: true, title: "Lasna requested the revoke", sub: "LapseReactive asked the callback proxy to call the wallet", href: txUrl("lasna", loop.requested) };
  else if (loop.seen && loop.seen.expiresAt > 0n) {
    const left = Number(loop.seen.expiresAt) * 1000 - now;
    lasna = { done: false, title: "Lasna is counting down", sub: left > 0 ? `Lapses in ${fmt(left)}` : "Deadline reached, revoking on the next cron tick", href: txUrl("lasna", loop.seen.hash) };
  } else lasna = { done: false, title: "Waiting for Lasna…", sub: "LapseReactive reacts to the Approval event" };

  let revoke: Step;
  if (loop.revoke) {
    const blocks = Number(loop.revoke.block - loop.approve.block);
    const sub = loop.unlimited
      ? `${blocks} blocks · ${seconds(blocks * d.blockMs)} after the approval`
      : `${Math.max(0, loop.revoke.ts - Number(loop.seen?.expiresAt ?? 0n))}s past the deadline`;
    revoke = { done: true, title: "Allowance back to 0", sub, href: txUrl(loop.chain, loop.revoke.hash) };
  } else {
    revoke = { done: false, title: waiting ? "Still waiting" : "Waiting for the revoke…", sub: waiting ? "It will show under Activity when it lands" : `The wallet calls approve(spender, 0) on ${d.name}` };
  }

  const steps: Step[] = [
    { done: true, title: `${loop.unlimited ? "Unlimited" : "25"} USDC approved on ${d.name}`, sub: `To ${short(loop.spender)}`, href: txUrl(loop.chain, loop.approve.hash) },
    lasna,
    revoke,
  ];

  return (
    <div className="tryit-steps">
      {steps.map((s, i) => (
        <div key={i} className="tryit-step">
          <Dot color={s.done ? "var(--accent)" : "var(--faint)"} size={8} anim={s.done ? undefined : "lpPulse 1.4s infinite"} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 500 }}>{s.title}</div>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>{s.sub}</div>
          </div>
          {s.href && (
            <a className="mono plain-link" style={{ fontSize: 12, color: "var(--muted)" }} href={s.href} target="_blank" rel="noreferrer">
              tx ↗
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

interface Step {
  done: boolean;
  title: string;
  sub: string;
  href?: string;
}
