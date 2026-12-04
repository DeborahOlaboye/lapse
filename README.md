# Lapse

**Approvals that expire by themselves, on the wallet you already have.**

Lapse watches every ERC-20 approval your wallet signs, on every chain it covers, and takes it back when it has outlived its purpose:

- **Unlimited approval to a spender you haven't trusted:** revoked within seconds.
- **Any other approval:** lapses after a deadline you choose.
- **Spenders you trust:** keep their own deadline, or none at all.
- **One call on Reactive Network** revokes everything Lapse tracks, on every chain at once.

There is no vault and no deposit. Your funds stay in your wallet, and you keep signing with the same key.

Built for the [Reactive Omni Buildathon](https://dorahacks.io/hackathon/reactive-omni-buildathon), **Set It and Forget It** track. Runs on Reactive Lasna, watching Base Sepolia and Unichain Sepolia.

## Why

An ERC-20 approval stays valid until its owner changes it, and people rarely do. When an approved contract is exploited, every wallet that ever gave it an unlimited approval can be drained:

- **LI.FI, July 2024:** about $10–11.6M taken through approvals users had granted to it. LI.FI said finite approvals were not affected ([incident report](https://li.fi/knowledge-hub/incident-report-16th-july)).
- **Socket/Bungee, January 2024:** about $3.3M taken from wallets with infinite approvals ([Cointelegraph](https://cointelegraph.com/news/socket-protocol-loses-3-3-million-confirmed-approval-exploit)).

Wallet-drainer phishing, which also runs on approvals and signatures, took about $494M in 2024 and $83.85M in 2025 ([Scam Sniffer](https://drops.scamsniffer.io/scam-sniffer-2025-crypto-phishing-losses-fall-83-to-84-million/)). The standard advice after each incident is "revoke your approvals". Lapse revokes them for you, before you need the advice.

Tools that revoke approvals automatically have so far needed custody: only an approval's owner can change it, so they ask you to move funds into a contract they control. Lapse uses **EIP-7702** instead. Your wallet delegates to a small contract, `LapseAccount`, that can do exactly one thing when Reactive Network asks: set an allowance back to zero.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant W as Your wallet (EOA delegated to LapseAccount)
    participant T as Any ERC-20 (Base Sepolia / Unichain Sepolia)
    participant R as LapseReactive (Reactive Lasna)
    participant P as Reactive callback proxy
    W->>T: approve(spender, amount)
    T-->>R: Approval(wallet, spender, amount)
    Note over R: untrusted + unlimited: revoke now<br/>otherwise: start the deadline, cron on
    R->>P: requestCallbackV_1_0(chain, wallet, lapse(token, spender))
    P->>W: lapse(LapseReactive, token, spender)
    W->>T: approve(spender, 0)
    T-->>R: Approval(wallet, spender, 0)
    Note over R: confirmed: stop tracking, cron off when idle
```

Two contracts:

- **[`LapseReactive`](contracts/src/LapseReactive.sol)** runs on Reactive Network, one per wallet. It holds the policy, the list of live approvals and their deadlines, and requests the revokes.
- **[`LapseAccount`](contracts/src/LapseAccount.sol)** is the EIP-7702 delegate, deployed once per chain. A wallet installs Lapse with a single transaction that delegates to it and names its `LapseReactive`.

### What the reactive contract does

- **Watches every token, not a list.** On each chain it subscribes to `Approval` with the token contract left as a wildcard and the wallet as `topic1`. Tokens Lapse has never seen are covered from the first approval. ERC-721 shares the same event signature but logs four topics, so those are told apart and ignored.
- **Decides on Reactive Network.**
  - An unlimited approval (at least 2^160 − 1, which also catches Permit2-style maximums) to an untrusted spender triggers a revoke callback inside the same `react()`. The owner can switch this off, and then those approvals wait for their deadline too.
  - Any other approval gets a deadline.
  - Trust is set per chain and per spender. The same router address on another chain counts as unknown.
- **Keeps its own clock, and only while needed.** It subscribes to Reactive's `Cron10` while some approval is counting down or awaiting confirmation, and unsubscribes when nothing is. Cron bills every tick, so an idle wallet costs nothing between approvals.
- **Closes the loop from the chain, not from hope.** A revoke counts as done when the token's own `Approval(wallet, spender, 0)` arrives. `Tracked` and `Cleared` carry the origin transaction hash Reactive Network reports, so every approval and revoke can be traced to its transaction on Base or Unichain. If the wallet answers `LapseSkipped` (allowance already zero, wallet paused, token refused), Lapse stops tracking that approval. Unconfirmed revokes are retried after 2 minutes, up to 3 attempts.
- **Covers several chains from one place.** One `LapseReactive` watches Base Sepolia and Unichain Sepolia, and its owner can revoke any approval on either chain from Lasna (`lapseNow`, `lapseAll`) or give one more time (`extend`).

Without Reactive, the same behaviour needs an always-on server holding a key that can act on your wallet, plus an indexer per chain. That server is exactly what Lapse removes.

## Security model

`LapseAccount` is the code your wallet runs. It is kept small enough to read in a few minutes.

- **It cannot move tokens or ETH out**, except fee payments to the callback proxy. Its only token call is `approve(spender, 0)`. The worst a hostile request can achieve is revoking an approval you wanted.
- **Only one caller is accepted.** `lapse()` requires `msg.sender` to be this chain's Reactive callback proxy *and* the first argument to be the `LapseReactive` the wallet configured. Reactive Network writes that argument itself, so another reactive contract cannot impersonate yours.
- **Configuration is the wallet's alone.** `configure()` and `setPaused()` only accept calls from the wallet itself. Installation delegates and configures in one EIP-7702 transaction, leaving no window for anyone else.
- **Storage is namespaced (ERC-7201)**, so it cannot collide with storage written by another delegate before or after Lapse.
- **Fees are capped.** The callback proxy bills the wallet for each callback (about 0.0000005 ETH on Base Sepolia, measured on a fork). `pay()` refuses any single payment above `feeCap`. Setting `feeCap` to 0 and prepaying with `depositTo(wallet)` on the proxy keeps fees out of the wallet's balance entirely.
- **It stays a normal wallet.** It still receives ETH, including through `transfer()`'s 2,300-gas stipend, and safe ERC-721/1155 transfers. Undelegating removes Lapse completely.

**Trust assumptions:** Reactive Network delivers your callbacks, and its callback proxy is the one allowed to call `lapse()` and `pay()`. If that proxy were compromised, it could revoke approvals and take up to `feeCap` per `pay()` call. Use a low cap, or zero with prepaid reserves.

## Limits

- **Not a defence against instant drains.** A drain that uses a signature (permit or Permit2) and transfers in the same transaction, or a drainer who spends an approval within the ~2 s loop, is faster than any reaction. Lapse closes the long tail of approvals left lying around, which is where router-exploit losses come from, and shortens the window for the rest.
- **ERC-20 `approve` only, for now.** Permit2's internal allowances and ERC-721 `setApprovalForAll` use different events. Both would be the same pattern: another subscription and another revoke call.
- **Approvals given before Lapse was installed are unknown to it.** The owner can revoke them through `lapseNow`.
- **Wallet support.** Wallets such as MetaMask only delegate to their own 7702 contract today, so the demo wallet is driven by scripts. The way to production is shipping Lapse as a module inside wallets that already run 7702 accounts.
- **Capacity.** Up to 64 tracked approvals per wallet, and 8 revokes per cron tick.

## Deployments

Testnet deployment is in progress. Addresses will be recorded in `contracts/deployments/testnet.json`, and live loops with all three transaction hashes and their latency in `contracts/evidence/EVIDENCE.md`.

## Dashboard

[`frontend/`](frontend) is a Next.js app: a landing page and a dashboard with Approvals (live countdowns), Policy, Activity, Fees and Install.

- It reads everything from the chain. The approvals Lapse tracks, their deadlines and the trusted spenders come from `LapseReactive` on Lasna, its event history included. Token symbols, fee settings and the wallet's delegation come from Base Sepolia and Unichain Sepolia. Each revoke links to its transaction, with its latency measured in blocks the way the bench does.
- Owner actions are sent from a browser wallet to Lasna: revoke now, extend 24h, revoke everything (`lapseAll`), the default deadline, the instant-revoke switch, trusted spenders, and revoking an older approval by address.
- Addresses are read at build time from `contracts/deployments/testnet.json`. Until that file exists, or with `?demo` in the URL, the dashboard shows a sample wallet simulated in the browser, and says so.

```bash
cd frontend && npm install
npm run dev        # http://localhost:3000
npm run build      # static pages; deploys as is to Vercel (root directory: frontend)
```

`NEXT_PUBLIC_LASNA_RPC`, `NEXT_PUBLIC_BASE_SEPOLIA_RPC` and `NEXT_PUBLIC_UNICHAIN_SEPOLIA_RPC` replace the public RPCs. `LAPSE_DEPLOYMENT=/path/to.json` reads another deployment file, such as one on a local fork.

## Run it

Requirements: [Foundry](https://book.getfoundry.sh/) and Node 20+.

```bash
git clone --recursive https://github.com/DeborahOlaboye/lapse.git
cd lapse/contracts

forge test --no-match-path 'test/fork/*'   # 62 local tests
forge test --match-path 'test/fork/*'      # 5 tests against live Reactive contracts (needs network)
```

The fork tests run against the real deployed infrastructure:

- [`ProxyDelivery.t.sol`](contracts/test/fork/ProxyDelivery.t.sol) sends a callback through Reactive's callback proxies on Base Sepolia and Unichain Sepolia into a wallet delegated with EIP-7702. It checks that the allowance is revoked and that the wallet paid its own fee.
- [`LasnaSystem.t.sol`](contracts/test/fork/LasnaSystem.t.sol) runs `LapseReactive` against Lasna's system contract: the wildcard subscriptions, cron toggling and `CallbackRequest` emission.

Deploy and install on your own testnet wallet:

```bash
cp .env.example .env   # DEPLOYER_KEY (funded), WALLET_KEY (fresh: `cast wallet new`)
script/deploy.sh       # LapseAccount x2, LapseReactive, 7702 install on both chains
```

Run live loops and demo scenes:

```bash
cd bench && npm install
npx tsx lapse.ts status          # delegation, config, tracked approvals, cron
npx tsx lapse.ts loops 10 both   # approve -> react -> revoke, recorded to evidence/
npx tsx lapse.ts unlimited base  # unlimited approval to a stranger is revoked
npx tsx lapse.ts ttl             # a trusted router's approval lapses at its deadline
npx tsx lapse.ts panic           # lapseAll(0) on Lasna revokes on both chains
```

## Tests

| Suite | Tests | Covers |
|---|---|---|
| `LapseAccount.t.sol` | 20 | 7702 delegation, caller checks, USDT-style and failing tokens, fee cap, ETH and NFT receipt, namespaced storage |
| `LapseReactive.t.sol` | 37 | Subscriptions, classification (fuzzed), deadlines, cron on/off, retries and give-up, acknowledgements, origin tx hashes, owner controls (extend, instant-revoke switch), caps |
| `LapseLoop.t.sol` | 5 | The full loop in one EVM: real token events → `react()` → proxy → delegated wallet → events back |
| `fork/ProxyDelivery.t.sol` | 2 | Reactive's live callback proxies into a 7702 wallet (Base Sepolia, Unichain Sepolia) |
| `fork/LasnaSystem.t.sol` | 3 | Lasna's live system contract accepting Lapse's subscriptions and callback requests |

## Layout

```
contracts/
  src/LapseReactive.sol     reactive contract (Reactive Network)
  src/LapseAccount.sol      EIP-7702 delegate (each destination chain)
  test/                     unit, loop and fork tests
  script/                   deploy scripts
  bench/lapse.ts            live loops, latency evidence, demo scenes
  deployments/, evidence/   addresses and recorded loops
frontend/                   Next.js landing page and dashboard
```

## License

MIT
