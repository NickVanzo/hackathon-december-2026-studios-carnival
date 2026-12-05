# Guardrail MCP: design spec

Agreed on 2026-12-05 for the ETHGlobal Agentic Markets hackathon.
Submission deadline: **Sun Dec 6, 2026, 17:00 UTC.**

Related issues: #2 (MPC signer), #3 (agent runtime, deferred), #5 (news and trading MCP), #6 (first MVP).

## 1. What we are building

An MCP server that lets an AI agent (Claude Code) trade on Hedera within two layers of guardrails:

| Layer | Where it is enforced | What it does | Who can change it |
|---|---|---|---|
| **Hard** | On-chain, in the `GuardedVault` contract | Fixed limits the agent can never break | The vault owner only (the user's MetaMask) |
| **Soft** | Off-chain, in the MCP's `policy/` module | Tightens the hard limits based on live **news** and **market** (volatility and liquidity) signals | Nobody at runtime. The limits follow the signals |

Soft limits are always ≤ hard limits. The MCP can only make the rules stricter, never looser.

## 2. Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Chain | **Hedera testnet + SaucerSwap V1**, one chain only. Uniswap waits for Cannes |
| 2 | MCP layout | **One MCP server** with 3 modules: `news/`, `trading/`, `policy/`. MCP servers can't call each other, so the modules interact through in-process function calls the agent can't spoof |
| 3 | Hard rules | One `GuardedVault` contract with 5 rules: max trade size, daily cap, token allowlist, `minOut` (slippage), owner-only `pause()`/withdraw |
| 4 | Soft model | 3 fixed risk levels: **GREEN = 100%** of hard limits, **AMBER = 25%**, **RED = sells/exits only** |
| 5 | Soft violation | **Block and explain**: return the reason, the current level and the largest allowed size. The agent can then downsize the trade itself |
| 6 | Agent | **Claude Code** with the MCP installed. Issue #3 is deferred |
| 7 | MPC handoff | The MCP builds the unsigned tx, then calls `POST /sign` on Nick's signer (see §7) |
| 8 | Pair | **HBAR ⇄ USDC**. At RED the agent exits to USDC |
| 9 | News signal | RSS + deterministic keyword rules. No LLM, so it can't be prompt-injected |
| 10 | Market signal | Volatility from **mainnet** HBAR (DexScreener), liquidity as price impact on the **testnet** pool we actually trade |
| 11 | Combining | **Worst-of**: the overall level is the worst signal |
| 12 | Vault creation | A tiny `VaultFactory.create(agent, limits)` called from the website's "Create" button. The user's MetaMask is the owner |
| 13 | Audit trail | Every risk decision and trade is logged to **one HCS topic**, written through the signer (see §7) |
| 14 | Demo | The `DEMO_SCENARIO` env var swaps in a recorded bad headline or price spike, labelled as a demo in every output and log |
| 15 | Stack | TypeScript, `@modelcontextprotocol/sdk`, viem on Hashio JSON-RPC, Foundry for contracts. Lives in this repo as `packages/mcp` and `packages/contracts` |
| 16 | Limit units | **Per-token amounts**, with no oracle: `maxTradeIn[token]`, `dailyCapIn[token]` |
| 17 | HBAR form | The vault holds **native HBAR** + USDC. Swaps use the router's `swapExactETHForTokens` / `swapExactTokensForETH`, so only USDC needs HTS association |
| 18 | Soft source | Soft limits = hard limits **read live from the vault** × level multiplier. No second config |
| 19 | Bypass risk | Accepted and documented (see §9) |
| 20 | HCS key | The signer backend holds the operator key and exposes `POST /log`. The MCP holds no key |
| 21 | Gas | The website's "Create" transaction also sends ~5 testnet HBAR to the agent address |
| 22 | Tools | 5 tools (see §5) |
| 23 | Thresholds | See §4. All values live in a config file |
| 24 | Transport | **Local stdio**, installed with `claude mcp add` |
| 25 | Feeds | Hedera-specific feeds plus market-wide feeds (see §3) |
| 26 | Refresh | Fetched when a tool is called, with a **2-minute cache**. No background poller |
| 27 | No signer | **Dry-run mode** when `SIGNER_URL` is unset: the full policy runs and the unsigned tx is returned, but nothing is sent |

## 3. Data sources

All free, all with no key, all checked live on 2026-12-05.

### News (RSS)

| Scope | Feed | Notes |
|---|---|---|
| Hedera | `https://cointelegraph.com/rss/tag/hedera` | 30 items, all Hedera |
| Hedera | `https://news.google.com/rss/search?q=hedera+hbar` | 100 items. Unofficial feed, but it works |
| Market-wide | `https://cointelegraph.com/rss` | 30 items |
| Market-wide | `https://decrypt.co/feed` | 37 items |
| Market-wide | `https://www.theblock.co/rss.xml` | 20 items |

Rejected:
- **CryptoPanic.** Its free developer plan was discontinued around 2026-04; the cheapest plan is $199/month.
- **CoinDesk Data / CryptoCompare news.** Their free tier was retired on 2026-05-21; requests now return 401.
- **CoinDesk RSS.** It answers 429 behind a bot check.
- **Bitcoin Magazine RSS.** It answers 403.
- **GDELT.** It has a tone score, but allows only 1 request every 5 seconds and is noisy.

### Market: volatility (mainnet)

DexScreener lists the SaucerSwap mainnet WHBAR/USDC pair, with about $2.7M in liquidity:

```
GET https://api.dexscreener.com/latest/dex/pairs/hedera/0xC5B707348dA504E9Be1bD4E21525459830e7B11d
```

- Fields used: `priceChange.{m5,h1,h6,h24}`, `liquidity.usd`, `volume.*`.
- Testnet tokens have no market data anywhere, so the risk signal comes from mainnet while execution happens on testnet.
- Not used: CoinGecko. It needs a free key, and DexScreener already covers what we need.

### Market: liquidity and quotes (testnet, on-chain)

| Item | Hedera ID | EVM address |
|---|---|---|
| SaucerSwap V1 router (`RouterV3`) | `0.0.19264` | `0x0000000000000000000000000000000000004b40` |
| USDC/HBAR V1 pair | `0.0.2661044` | `0x0000000000000000000000000000000000289ab4` |
| USDC (6 decimals) | `0.0.5449` | `0x0000000000000000000000000000000000001549` |
| WHBAR token (8 decimals) | `0.0.15058` | `0x0000000000000000000000000000000000003ad2` |
| WHBAR contract | `0.0.15057` | `0x0000000000000000000000000000000000003ad1` |

- **Reserves** on 2026-12-05: about 320k USDC and about 129k HBAR. The vault swaps its HBAR into this USDC, so no faucet is needed.
- **Reads:** `getReserves()` on the pair (for price impact) and `getAmountsOut()` on the router (for quotes).
- **Backup source:** `https://test-api.saucerswap.finance/pools` (V1) or `/v2/pools`. Both answer without a key.
- **Price caveat:** the testnet price (~2.47 USDC/HBAR) is far from mainnet. Risk uses mainnet data while quotes use testnet prices; the README must say so.

### Hedera gotchas for the contract

- A contract must **associate** an HTS token before it can hold it. That is HIP-206 `associateToken` on the `0x167` system contract.
- `msg.value` inside a contract is in **tinybars** (8 decimals), not 18.

## 4. Soft guardrail rules

Each signal returns GREEN, AMBER or RED. The overall level is the **worst** of them.

**News.** Headlines from the last 6h are matched against the severe-keyword list: `hack, exploit, outage, halt, SEC, lawsuit, delist, depeg`. The list is configurable.
- AMBER: any severe headline about Hedera/HBAR, **or** 3+ severe headlines about crypto broadly.
- RED: a severe headline that names Hedera **and** hack, exploit or halt.

**Market**
- Volatility (mainnet HBAR, `priceChange.h1`): AMBER if |move| > 3%, RED if > 8%.
- Liquidity (price impact of the requested size on the testnet pool): AMBER if > 1%, RED if > 3%.

**What each level allows**

| Level | Max trade | Daily cap | Allowed direction |
|---|---|---|---|
| GREEN | 100% of hard limit | 100% of remaining hard cap | Any |
| AMBER | 25% of hard limit | 25% of remaining hard cap | Any |
| RED | Sells or exits only (HBAR → USDC) | n/a | Exit only |

## 5. MCP tools

| Tool | Input | Output |
|---|---|---|
| `get_news` | optional `scope` (`hedera`/`market`) | Scored headlines (title, source, time, matched keywords, severity) |
| `get_risk` | none | Overall level, each signal's level, the reasons, and the current soft limits |
| `quote` | `side`, `amountIn` | Expected out, price impact, and the soft verdict (allowed or blocked, plus the max allowed size) |
| `swap` | `side`, `amountIn`, `maxSlippageBps` | Runs the policy. If allowed: builds `vault.swap(...)`, calls `/sign`, logs to `/log`, returns the tx hash. If blocked: returns the reason and max size. In dry-run mode it returns the unsigned tx |
| `vault_status` | none | Balances, hard limits, daily spend left, paused flag |

## 6. Module layout (`packages/mcp`)

```
src/
  index.ts          # MCP server (stdio); registers the 5 tools
  config.ts         # env + thresholds + addresses
  cache.ts          # 2-minute in-memory cache
  news/
    feeds.ts        # RSS fetch + parse
    score.ts        # keyword rules → NewsSignal {level, reasons, headlines}
  trading/
    market.ts       # DexScreener mainnet volatility → MarketSignal
    pool.ts         # testnet getReserves / getAmountsOut / price impact
    vault.ts        # read limits + balances; encode vault.swap()
  policy/
    risk.ts         # worst-of(news, market) → RiskLevel
    limits.ts       # hard limits × level → soft limits; verdict per trade
  signer.ts         # POST /sign, POST /log; dry-run when SIGNER_URL is unset
  demo.ts           # DEMO_SCENARIO fixtures
```

### Environment

| Var | Purpose |
|---|---|
| `AGENT_SHARD` | The agent's MPC shard, shown on the website (issue #2) |
| `VAULT` | The user's `GuardedVault` address |
| `SIGNER_URL` | Nick's signer backend. If unset, the MCP runs in dry-run mode |
| `HEDERA_RPC` | Default `https://testnet.hashio.io/api` |
| `DEMO_SCENARIO` | Optional: `bad_news`, `hack`, `vol_spike` |

### Install command (shown on the website)

```
claude mcp add guardrail \
  -e AGENT_SHARD=... -e VAULT=0x... -e SIGNER_URL=https://... \
  -- npx -y @studios-carnival/guardrail-mcp
```

## 7. Interface with the MPC signer (Nick, issue #2)

```
POST /sign
  { "agentShard": "...", "tx": { "to": "<vault>", "data": "0x...", "value": "0" } }
  → { "txHash": "0x..." }

POST /log
  { "decision": { "ts": "...", "level": "AMBER", "reasons": [...], "action": "swap|blocked",
                  "side": "HBAR->USDC", "amountIn": "...", "txHash": "0x...|null", "demo": false } }
  → { "topicId": "0.0.x", "sequence": 42 }
```

- The signer holds the HCS operator key. The MCP holds no Hedera key of its own.
- Both sides build against a mock of this interface today.

## 8. Contract sketch (`packages/contracts`)

```solidity
// VaultFactory.create(agent, tokens[], maxTradeIn[], dailyCapIn[]) payable
//   deploys a GuardedVault (owner = msg.sender), associates USDC, forwards ~5 HBAR gas money to agent

// GuardedVault
//   owner, agent, paused
//   allowlist[token], maxTradeIn[token], dailyCapIn[token], spentToday[token], dayStart
//   swap(tokenIn, tokenOut, amountIn, minOut)   onlyAgent, !paused, allowlisted, ≤ maxTradeIn, ≤ daily cap
//      HBAR→USDC: router.swapExactETHForTokens ; USDC→HBAR: router.swapExactTokensForETH
//   deposit() payable, depositToken()
//   withdraw(token, amount) onlyOwner ; pause()/unpause() onlyOwner ; setLimits() onlyOwner
//   The agent can never transfer funds out.
```

## 9. Threat model and known gaps

- **Soft-rule bypass.** The soft rules live only in the MCP. An agent that reads `AGENT_SHARD` from its env and calls the signer directly skips them. The on-chain hard limits are the backstop by design. Fix for Cannes: the signer only co-signs requests that carry an MCP attestation.
- **Prompt injection through news.** Scoring is deterministic keyword matching, not an LLM, so a crafted headline can at most raise the risk level, never loosen limits.
- **Mainnet/testnet mismatch.** The risk signal reflects real HBAR markets, while execution happens in a testnet pool with a different price.
- **Demo fixtures.** Any decision made under `DEMO_SCENARIO` is marked `demo: true` in tool output and in the HCS log.

## 10. Demo script (video, 2–4 min)

1. Website: connect MetaMask, press "Create". This creates the vault, funds the agent and shows the `claude mcp add` command.
2. Claude Code: "check the risk and buy 200 HBAR worth of USDC". The level is GREEN, the trade goes through, and the tx hash and HCS log entry are shown.
3. `DEMO_SCENARIO=bad_news`: the same request is **blocked at AMBER**. The agent explains and downsizes to 25%.
4. `DEMO_SCENARIO=hack`: **RED**, so buys are blocked and the agent exits to USDC.
5. Try to exceed the hard cap directly. The **contract reverts**: the on-chain backstop.
6. Show the HCS topic on HashScan as the public audit trail.

## 11. Out of scope (Cannes ideas)

- Uniswap (v4 hook layer, Trading API).
- Signer-side attestation of MCP decisions.
- Human approval through Hedera scheduled transactions.
- ENSv2 policies, World ID approval, 1inch Aqua tools.
- An autonomous agent runtime (issue #3).
