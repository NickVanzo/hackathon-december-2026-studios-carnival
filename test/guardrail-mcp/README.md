# guardrail-mcp (test build)

An MCP server that lets an AI agent trade HBAR ⇄ USDC on Hedera testnet (SaucerSwap V1) behind two guardrail layers:

- **Soft guardrails (this server).** News and market signals set a risk level, and the level scales the limits:
  - **GREEN** = 100% of the hard limits.
  - **AMBER** = 25% of the hard limits.
  - **RED** = exits (HBAR→USDC) only.
- **Hard guardrails (the `GuardedVault` contract).** Fixed on-chain limits the agent can never exceed.

Full design: [`docs/guardrail-mcp-spec.md`](../../docs/guardrail-mcp-spec.md).

## Run

```bash
pnpm install
pnpm smoke                       # calls every tool against live data
DEMO_SCENARIO=hack pnpm demo     # one buy and one sell under a demo scenario
pnpm typecheck
```

Add it to Claude Code (dry-run, no vault or signer needed):

```bash
claude mcp add guardrail -- npx tsx "$PWD/src/index.ts"
# demo scenario:
claude mcp add guardrail -e DEMO_SCENARIO=bad_news -- npx tsx "$PWD/src/index.ts"
```

With a vault and the MPC signer:

```bash
claude mcp add guardrail \
  -e VAULT=0x... -e SIGNER_URL=https://... \
  -e AGENT_CREDENTIALS=$HOME/.guardrail/agent-credentials.json \
  -- npx tsx "$PWD/src/index.ts"
```

## Tools

| Tool | What it does |
|---|---|
| `get_news` | Headlines from the last 6h, scored against severe keywords, plus the news risk level |
| `get_risk` | Overall level, each signal's level, the reasons, and the soft and hard limits |
| `quote` | Testnet quote, price impact, and whether the soft guardrails would allow the trade |
| `swap` | Runs the policy, then MPC-signs and sends `vault.swap(...)`. In dry-run it returns the unsigned tx. If blocked, it returns the reason and the max allowed size |
| `vault_status` | Balances, hard limits, today's remaining allowance, signer config |

## Data sources

All free, no keys.

| Signal | Source |
|---|---|
| Hedera news | Cointelegraph `rss/tag/hedera`, Google News RSS `hedera hbar` |
| Market-wide news | Cointelegraph, Decrypt, The Block RSS |
| Volatility | DexScreener: SaucerSwap **mainnet** WHBAR/USDC, `priceChange.h1` |
| Liquidity, quotes | **Testnet** pair `0.0.2661044` `getReserves`, router `0.0.19264` `getAmountsOut`, through Hashio |

Fetched results are cached for 2 minutes. If a source fails, the server fails closed to AMBER: all news feeds down, DexScreener down, or no 1h price change available.

## Environment

| Var | Default | Purpose |
|---|---|---|
| `VAULT` | unset | `GuardedVault` address. Unset means the hard limits come from `HARD_*` and swaps run as dry-run |
| `SIGNER_URL` | unset | Nick's MPC signer (`feat/mpc-server`). Unset means dry-run |
| `AGENT_CREDENTIALS` | unset | Path to `agent-credentials.json`, downloaded from the website |
| `DEMO_SCENARIO` | unset | `bad_news` (news AMBER), `hack` (news RED), `vol_spike` (market AMBER), `crash` (market RED) |
| `HEDERA_RPC` | `https://testnet.hashio.io/api` | |
| `GUARDRAIL_LOG` | `guardrail-decisions.jsonl` | Local JSONL log of allowed and blocked decisions |
| `HARD_MAX_TRADE_HBAR` / `HARD_DAILY_CAP_HBAR` / `HARD_MAX_TRADE_USDC` / `HARD_DAILY_CAP_USDC` | 500 / 2000 / 1000 / 4000 | Dev hard limits when no `VAULT` is set |
| `VOL_AMBER_PCT`, `VOL_RED_PCT`, `IMPACT_AMBER_PCT`, `IMPACT_RED_PCT`, `NEWS_WINDOW_HOURS`, `MARKET_SEVERE_FOR_AMBER` | 3, 8, 1, 3, 6, 3 | Thresholds |

## Status

- Done: data sources, risk engine, soft limits, the 5 tools, demo scenarios, MCP stdio.
- **Signing:** `src/signer.ts` already prepares the EIP-1559 tx and calls `signTransaction` from `mpc-server`. That export isn't on `feat/mpc-server` yet, so set `SIGNER_URL` only once it lands, and add `"mpc-server": "file:../../mpc-server"`.
- **Vault:** `src/trading/vault.ts` holds the ABI the contract must implement: `maxTradeIn`, `dailyCapIn`, `spentToday`, `paused`, `swap(tokenIn, tokenOut, amountIn, minOut, riskLevel, reasonCode)`, and the `GuardedSwap` event. Native HBAR is `address(0)`, in tinybars.
