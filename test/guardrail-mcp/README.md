# hedera-guardrail-mcp

Guardrails for AI agents that trade. A **core MCP** and two **extension MCPs** that let an agent (Claude Code, or any MCP client) trade HBAR ⇄ USDC on Hedera testnet (SaucerSwap V1) within two guardrail layers: limits enforced on-chain by a vault the owner controls, and risk checks that shrink or block a trade before it is signed.

Part of **Carnival Security**, built at ETHGlobal Agentic Markets.

| | |
|---|---|
| Dashboard (create the wallet and the vault) | <https://carnival.xseedevelopment.com> |
| Source, architecture and security model | [GitHub repository](https://github.com/NickVanzo/hackathon-december-2026-studios-carnival#readme) |
| Live decision log | Hedera Consensus Service topic [`0.0.11749002`](https://hashscan.io/testnet/topic/0.0.11749002) |

## Try it in one minute

No wallet, no funds, no clone. Needs Node 20+ and Claude Code.

```bash
claude mcp add guardrail -e DEMO_SCENARIO=bad_news -- npx -y hedera-guardrail-mcp
```

Then ask Claude: *"Check the risk, then swap 600 HBAR to USDC."* The MCP runs as a dry-run with development limits (500 HBAR per trade) and live market data. The demo scenario injects one severe Hedera headline, so risk is AMBER: the swap is blocked, and the answer tells the agent to retry with 125 HBAR or less. Nothing is signed or sent.

## How it works

```
Claude ──► Guardrail CORE MCP  (src/index.ts)        the only part that can act
             │  policy: worst-of signals → GREEN/AMBER/RED → soft limits
             │  vault reads, MPC signing (mpc-server), HCS decision log
             ├──► News extension MCP     (src/extensions/news/server.ts)     news_signal, get_news
             └──► Trading extension MCP  (src/extensions/trading/server.ts)  market_signal, quote
```

- **Extensions are separate MCP servers.**
  - The core starts them as child processes and calls their tools **directly**. The level is set by fixed keyword and threshold rules, so a headline can't change the policy. Reasons carry keyword names and counts, never headline text; only `get_news` returns headlines, marked as untrusted.
  - Extensions are **read-only**: no keys, no signing. They are started with a minimal environment and do not see the shares file path or the signer URL.
  - Swap or add one with `NEWS_MCP_COMMAND` / `TRADING_MCP_COMMAND`. The contract is in `src/extensions/protocol.ts`.
  - If an extension is down, or answers with something that is not a valid signal, its signal fails closed to AMBER.
- **Soft guardrails (the core).** The extension signals set a risk level, and the level scales the limits:
  - **GREEN** = 100% of the hard limits.
  - **AMBER** = 25% of the hard limits.
  - **RED** = exits (HBAR→USDC) only.
- **Hard guardrails (the `GuardedVault` contract).** Fixed on-chain limits the agent can never exceed.

## Install for a real vault

Needs Node 20+ and Claude Code. The [dashboard](https://carnival.xseedevelopment.com) (create wallet → create vault → deposit) shows this command filled in:

```bash
claude mcp add guardrail \
  -e VAULT=0x... -e SIGNER_URL=https://mpc.xseedevelopment.com \
  -e AGENT_SHARES=$HOME/Downloads/agent-shares-<id>.json \
  -e EXTENSIONS=news,trading \
  -- npx -y hedera-guardrail-mcp
```

**Install by ENS name.** Once the website has saved the agent to ENS, the command needs only the name and the shares file:

```bash
claude mcp add guardrail \
  -e AGENT_NAME=<code>.mcp.<label>.carnival.eth \
  -e AGENT_SHARES=$HOME/Downloads/agent-shares-<id>.json \
  -- npx -y hedera-guardrail-mcp
```

If `AGENT_SHARES` is left out, the MCP looks in `~/.guardrail` and `~/Downloads` for `agent-shares-<code>….json` and takes it only if it is this agent's. With no shares file, swaps run as dry-run.

At start-up the MCP reads the name's records on Sepolia and takes `EXTENSIONS`, `AMBER_SIZE_PCT`, the thresholds, `VAULT` and `SIGNER_URL` from them (ENS wins over the environment). It refuses to start unless the name resolves to the address in the shares file, `mpc.pubkey` gives that address, the local key share matches `mpc.share.agent`, and the vault lists the address as its agent. The co-signer checks the same name before every signature, so the owner can pause the agent or repoint it by changing a record.

**Choose the extensions** with `EXTENSIONS`. Risk is the worst of the enabled signals.

| `EXTENSIONS` | Soft guardrails from |
|---|---|
| `news,trading` (default) | headlines + HBAR volatility + pool price impact |
| `news` | headlines only |
| `trading` | volatility + price impact only |
| `none` | nothing: the agent trades with only the vault's hard limits |

**Or use one extension on its own**, read-only, with no vault: `npx -y hedera-guardrail-mcp news` or `npx -y hedera-guardrail-mcp trading`.

Try it without a vault or signer (dry-run): `claude mcp add guardrail -e DEMO_SCENARIO=bad_news -- npx -y hedera-guardrail-mcp`.

## Develop

```bash
pnpm install
pnpm smoke                       # calls every tool against live data
DEMO_SCENARIO=hack pnpm demo     # one buy and one sell under a demo scenario
pnpm typecheck
pnpm test                        # unit tests for the fail-closed rules, no network
pnpm build                       # bundles dist/ (the mpc-server client is bundled in)
claude mcp add guardrail -- npx tsx "$PWD/src/cli.ts"   # from source
```

Release: `npm publish` from this folder (runs the build first).

## Core tools (what Claude sees)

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

Fetched results are cached for 2 minutes. If a source fails, the server fails closed to AMBER: all news feeds down, DexScreener down, or no 1h price change available. A feed that answers HTTP 200 with a page that is not RSS counts as down.

## Environment

| Var | Default | Purpose |
|---|---|---|
| `VAULT` | unset | `GuardedVault` address. Unset means the hard limits come from `HARD_*` and swaps run as dry-run |
| `SIGNER_URL` | unset | The co-signer server ([`mpc-server`](../../mpc-server)). Unset means dry-run |
| `AGENT_SHARES` | unset | Path to the agent shares file (`agent-shares-<id>.json`), downloaded from the website. Optional with `AGENT_NAME` when the file is in `~/.guardrail` or `~/Downloads`. `AGENT_CREDENTIALS` is the old name and still works |
| `AGENT_NAME` | unset | The agent's ENS name. When set, its records supply `VAULT`, `SIGNER_URL`, `EXTENSIONS` and `AMBER_SIZE_PCT` |
| `ENS_RPC` | `https://ethereum-sepolia-rpc.publicnode.com` | Sepolia RPC used to read the name |
| `EXTENSIONS` | `news,trading` | Which extension MCPs feed the soft guardrails: `news`, `trading`, both, or `none` |
| `DEMO_SCENARIO` | unset | `bad_news` (news AMBER), `hack` (news RED), `vol_spike` (market AMBER), `crash` (market RED) |
| `HEDERA_RPC` | `https://testnet.hashio.io/api` | |
| `GUARDRAIL_LOG` | `~/.guardrail/decisions.jsonl` | Local JSONL log of every decision, dry-runs included (HCS gets real swaps and blocks) |
| `HARD_MAX_TRADE_HBAR` / `HARD_DAILY_CAP_HBAR` / `HARD_MAX_TRADE_USDC` / `HARD_DAILY_CAP_USDC` | 500 / 2000 / 1000 / 4000 | Dev hard limits when no `VAULT` is set |
| `AMBER_SIZE_PCT` | 25 | Share of the hard limits allowed per trade and per day while risk is AMBER. 0 to 100; anything else refuses to start |
| `VOL_AMBER_PCT`, `VOL_RED_PCT`, `IMPACT_AMBER_PCT`, `IMPACT_RED_PCT`, `NEWS_WINDOW_HOURS`, `MARKET_SEVERE_FOR_AMBER` | 3, 8, 1, 3, 6, 3 | Thresholds |

## Integration test (MCP ↔ MPC signer ↔ Hedera)

```bash
# 1. Run the co-signer (mpc-server) locally. Keep the same MPC_MASTER_KEY, or existing wallets become unusable
cd mpc-server && MPC_MASTER_KEY=<64 hex> PORT=3917 DASHBOARD_ORIGIN=http://localhost:5173 pnpm start
# 2. Create a wallet (what the website's Create button does)
SIGNER_URL=http://localhost:3917 pnpm create-wallet ./agent-shares.json
# 3. Layer 1: MPC-sign a chainId 296 tx. Layer 2 (fund the agent with ~10 testnet HBAR first): associate USDC + swap 1 HBAR
SIGNER_URL=http://localhost:3917 AGENT_SHARES=./agent-shares.json pnpm integration
```

Passed on 2026-12-05:
- [associate](https://hashscan.io/testnet/transaction/0x5783864c6d783a6463e0f7ea10a76968316026a12c54a2a12fa8697eec993654)
- [swap 1 HBAR → 2.4625 USDC](https://hashscan.io/testnet/transaction/0x0c8a2dd5543e60498dfa0b8fa87fe84271f4d7ff1764c61e2a1d8f3ed3cea613)

Layer 2 swaps straight from the agent wallet, as a **test only**; product trades go through the vault.

## Status

- Done: data sources, risk engine, soft limits, the 5 tools, demo scenarios, MCP stdio.
- **Signing and audit log: the `mpc-server` package.** `signTransaction` and `submitDecision` come from `mpc-server/` in this repo (`"mpc-server": "file:../../mpc-server"`).
- **Live decision log:** topic [`0.0.11749002`](https://hashscan.io/testnet/topic/0.0.11749002), used by the deployed signer. The entries below are from the first test topic.
- **HCS decision log: verified 2026-12-05.** Test topic [`0.0.11748265`](https://hashscan.io/testnet/topic/0.0.11748265): seq 1 is a `blocked` 15 HBAR at AMBER, seq 2 is a `swap` of 5 HBAR at AMBER, [tx](https://hashscan.io/testnet/transaction/0x318ca027b17d483cf23fd8f42f5b617846e6c7ed909b7d81df4a0526129d5047). Run it with `pnpm hcs-check`.
- **Swap outcomes: verified 2026-12-05** with `pnpm vault-paths`. `swap` waits for the receipt before reporting:
  - `BLOCKED` (soft rule or `insufficient_balance`): HCS seq 6.
  - `FAILED` (signing or broadcast failed, nothing sent): audited as `blocked` with the error.
  - `PENDING` (sent, no receipt after 60 s): audited with the tx hash and marked unconfirmed.
  - `EXECUTED`: [tx](https://hashscan.io/testnet/transaction/0xa9b2a549187a8ff6fc024575248c9fe00dc701faf78e1ec4e5b936e8fb1b705a), HCS seq 7.
  - `REVERTED on-chain by the vault`: [tx](https://hashscan.io/testnet/transaction/0x6db1008a6a60e41fdcf1cc2efe578a94be984f04ecb53f4019ac81af424c6d21). It is audited as `blocked` with the tx hash and the reason `hard: reverted on-chain by the GuardedVault` (HCS seq 8).
- **Known wrong entries on test topic `0.0.11748265`.** Sequences 3 and 4 were logged as `swap`, but those txs reverted. That bug is fixed, and HCS messages can't be edited, so the live deployment uses a fresh topic.
- **Vault: deployed and tested.** The contracts are in [`../guardrail-vault`](../guardrail-vault) (`GuardedVault` + `VaultFactory`); the live addresses are in the [root README](../../README.md#live-deployment); `deployment.testnet.json` records the first test vault, which the scripts use.

## Layer 3: MCP → MPC → GuardedVault → SaucerSwap

```bash
cd ../guardrail-vault && forge build && cd -
# DEPLOYER_PRIVATE_KEY in ../guardrail-vault/.env (never committed). The deployer plays the user / vault owner
AGENT_ADDRESS=0x... pnpm deploy-vault
VAULT=0x... SIGNER_URL=... AGENT_SHARES=... pnpm vault-e2e    # SKIP_SWAP=1 checks only the reverts
```

Passed on 2026-12-05 with vault `0x869Ad6296F8c1612a9fc9F157435E920Fc479829`:
- **MCP `swap` 2 HBAR at GREEN.** Signed with the signer client's `signTransaction` and executed through the vault: [tx](https://hashscan.io/testnet/transaction/0xfd04c0bf3eb9926813c1bfdfe7955607bb5d99099afae740dc86c73f3bb8d9fb). It emitted `GuardedSwap(HBAR→USDC, 2 HBAR → 4.9247 USDC, riskLevel 0)` and used 183k gas. `spentToday` went up on-chain.
- **Hard rules, with the MCP bypassed.** Each reverts with the exact custom error:
  - `OverMaxTrade(25 HBAR > 20)`
  - `SlippageTooLoose(minOut 1 < floor)`
  - `NotAgent()` when the owner calls `swap`

## Licence

Apache-2.0. MPC signing uses `@silencelaboratories/dkls-wasm-ll-node`, installed from npm under its own non-commercial licence; see the `NOTICE` file in this package and `mpc-server/NOTICE-SILENCE-LABORATORIES.md` in the repo.
