# Carnival Security

**Guardrails for AI agents that trade.** An agent (Claude Code, or any MCP client) swaps HBAR ⇄ USDC on Hedera from a vault its owner controls. The agent can trade inside the limits the owner sets, and it can never withdraw.

Built at ETHGlobal Agentic Markets, December 2026.

Giving an agent a private key is giving it a blank cheque. Carnival Security replaces the key with four parts:

| Part | What it does | Where |
|---|---|---|
| **Hard guardrails** | A `GuardedVault` contract holds the funds and enforces a cap per trade, a cap per day, a token allowlist and a slippage floor. | Hedera testnet (EVM) |
| **Soft guardrails** | A guardrail MCP reads the news and the market before each swap, and shrinks or blocks the trade when risk rises. | The agent's machine |
| **Threshold key** | The agent's wallet is a DKLs23 threshold ECDSA key. The agent and a co-signer server sign together; neither can sign alone. | Agent + signer server |
| **Identity** | Each agent has an ENS name whose records hold its vault, its settings and its public key. The co-signer reads the name before every signature. | ENS on Sepolia |

Every decision the guardrail MCP makes, executed or blocked, is published with its reasons to a Hedera Consensus Service (HCS) topic.

## Live deployment

Everything runs on **Hedera testnet** (chain id 296) and **Sepolia** (ENS).

| What | Where |
|---|---|
| Dashboard | <https://carnival.xseedevelopment.com> |
| Co-signer server | `https://mpc.xseedevelopment.com` |
| npm package | [`hedera-guardrail-mcp`](https://www.npmjs.com/package/hedera-guardrail-mcp) |
| `VaultFactory` | [`0x736f93f5515fcfdd2910969039fd592f9a8b642d`](https://hashscan.io/testnet/contract/0x736f93f5515fcfdd2910969039fd592f9a8b642d) |
| Example vault | [`0x6d8c0a2648a4a560e9089c1fc2a435ac777121ff`](https://hashscan.io/testnet/contract/0x6d8c0a2648a4a560e9089c1fc2a435ac777121ff) |
| Example agent (ENS) | [`3ed8eb94.mcp.52b44e62.carnival.eth`](https://carnival.xseedevelopment.com/agent/3ed8eb94.mcp.52b44e62.carnival.eth) |
| Decision log (HCS) | Topic [`0.0.11749002`](https://hashscan.io/testnet/topic/0.0.11749002) |
| ENS parent name | `carnival.eth` on Sepolia |

Recorded runs on the example vault, each with its HCS message:

| HCS seq | What happened | Transaction |
|---|---|---|
| 5 | Agent asked for 8 HBAR at AMBER. **Blocked**: max 5 HBAR (25% of the 20 HBAR hard limit). | none, blocked before signing |
| 6 | Agent retried with 5 HBAR at AMBER. **Executed.** The AMBER level came from an injected demo headline (`DEMO_SCENARIO=bad_news`, marked `"demo": true`). | [`0x4ed5…5eca`](https://hashscan.io/testnet/transaction/0x4ed527211ce75c9aa916c33a45d6a68ee8c85370bc310442b396f04e66e55eca) |
| 7 | 1 HBAR at AMBER on **live data** (HBAR moved 4.86% in one hour). **Executed.** | [`0xa950…78be`](https://hashscan.io/testnet/transaction/0xa950872e1d152f095ee9c4eb09a27ae416fbfa66632a9819c9b0e2375d0578be) |

A hard rule stopping a transaction on-chain, on an earlier test vault: [`SlippageTooLoose` revert](https://hashscan.io/testnet/transaction/0x6db1008a6a60e41fdcf1cc2efe578a94be984f04ecb53f4019ac81af424c6d21).

## Architecture

```
                 ┌─────────────────────── owner (wallet) ───────────────────────┐
                 │ creates the vault, sets limits, deposits, pauses, withdraws  │
                 ▼                                                              ▼
           Dashboard (Next.js)                                         ENS name on Sepolia
                 │ creates the agent wallet                    vault, settings, pubkey, paused
                 ▼                                                    ▲                │
Claude ──► Guardrail core MCP ──── co-sign (DKLs23, 2 parties) ──► Co-signer server ◄──┘
   │         │  worst-of signals → GREEN / AMBER / RED               │  reads the name before
   │         ├──► News extension MCP     (RSS headlines)             │  every signature
   │         └──► Trading extension MCP  (volatility, price impact)  ▼
   │         │                                              HCS topic (decision log)
   │         ▼
   │   GuardedVault.swap(...) ──► SaucerSwap V1 router ──► HBAR ⇄ USDC
   │         hard limits enforced on-chain
   └── sees only the tool results: allowed or blocked, the reason, the largest size allowed
```

### Repository map

| Path | What it is |
|---|---|
| [`test/guardrail-mcp`](test/guardrail-mcp) | The guardrail MCP, published to npm as `hedera-guardrail-mcp`. Core MCP plus the News and Trading extension MCPs. |
| [`test/guardrail-vault`](test/guardrail-vault) | The Solidity contracts: `GuardedVault` and `VaultFactory` (Foundry). |
| [`mpc-server`](mpc-server) | The co-signer: threshold wallet creation and signing, the HCS decision log, the ENS records and the ENS signing gate. |
| [`dashboard`](dashboard) | The Next.js site: create the agent wallet, create and fund the vault, save the agent to ENS, copy the install command. |
| [`infra`](infra) | Cloud Build pipeline and Dockerfile for the dashboard on Cloud Run. |
| [`docs`](docs) | The product spec, the signer integration notes, and the plans and specs written during the event. |

The MCP and the contracts live under `test/` because that is where the first prototype started. They are the production code; the folder name is a leftover.

## How the agent makes its decisions

Claude decides **what** to trade and **when**. The guardrails decide **how much is allowed right now**, and tell Claude why.

1. Claude calls `get_risk`, `quote` or `swap` on the core MCP.
2. The core MCP calls its extension MCPs directly, as child processes. The signals are computed by fixed rules, not by a model:

   | Signal | Source | AMBER when | RED when |
   |---|---|---|---|
   | Hedera news | Cointelegraph Hedera tag, Google News, last 6 hours | a Hedera headline matches a severe keyword (SEC, lawsuit, delist, depeg, outage) | a Hedera headline matches a critical keyword (hack, exploit, drain, breach, halt) |
   | Market news | Cointelegraph, Decrypt, The Block, last 6 hours | 3 or more severe headlines | never |
   | Volatility | DexScreener, SaucerSwap mainnet WHBAR/USDC | HBAR moved more than 3% in one hour | more than 8% |
   | Price impact | The testnet pool's reserves | the trade moves the pool price more than 1% | more than 3% |

3. The **worst** signal sets the level, and the level scales the vault's hard limits:

   | Level | Soft limit |
   |---|---|
   | GREEN | 100% of the vault's limits |
   | AMBER | 25% of the vault's limits (set with `AMBER_SIZE_PCT`) |
   | RED | Exits only: HBAR → USDC is allowed, USDC → HBAR is blocked |

4. If the trade is blocked, the tool returns the rule, the reason and the largest size allowed. Claude reads that and can downsize the trade itself. HCS messages 5 and 6 above show this: 8 HBAR blocked, 5 HBAR executed.
5. If the trade is allowed, the MCP builds `vault.swap(...)`, co-signs it with the signer server, sends it and waits for the receipt.
6. The vault checks the hard limits again on-chain. A trade that passes the MCP but breaks a hard limit reverts.
7. The decision is published to the HCS topic: level, reasons, action (`swap` or `blocked`), side, amount and transaction hash. A trade that was allowed but could not be signed or sent is published too, with the error.

A source that fails makes its signal AMBER, not GREEN: all news feeds down, DexScreener down, or an extension that does not answer or answers with something that is not a valid signal.

The thresholds can be changed per agent, in the environment or in the agent's ENS records. The full list is in the [MCP README](test/guardrail-mcp/README.md#environment).

### Hard rules (the `GuardedVault` contract)

| Rule | Revert |
|---|---|
| Only the agent address can call `swap` | `NotAgent()` |
| Only HBAR and USDC can be traded | `NotAllowed(token)` |
| Cap per trade, per token | `OverMaxTrade(amountIn, maxTrade)` |
| Cap per UTC day, per token | `OverDailyCap(wouldSpend, dailyCap)` |
| `minOut` must be within the vault's slippage of the pool quote | `SlippageTooLoose(minOut, floor)` |
| The owner can pause trading | `IsPaused()` |

Only the owner can change limits, pause, unpause or withdraw. The swap output always returns to the vault. The agent has no function that moves funds out.

### What the ENS name does

An agent's name looks like `<code>.mcp.<label>.carnival.eth`. Its records hold the vault address, the signer URL, the enabled extensions, the thresholds, a `guardrail.paused` flag and the wallet's public key.

- **Install by name.** The MCP reads the records at start-up, so the install command needs only the name and the shares file.
- **Binding check.** The MCP refuses to start unless the name resolves to the agent's address and the vault lists that address as its agent.
- **Signing gate.** For a wallet with a published name, the co-signer reads the name before every signature. It refuses to sign when the name is paused, when it no longer resolves to the wallet, or when the transaction does not go to the vault the name declares.
- **Public page.** Anyone can open `/agent/<name>` on the dashboard and check the agent's vault, limits and keys without a wallet.

## Quick start

### Try the guardrails in one minute (no wallet, no funds)

Needs Node 20 or later and Claude Code.

```bash
claude mcp add guardrail -e DEMO_SCENARIO=bad_news -- npx -y hedera-guardrail-mcp
```

Then ask Claude: *"Check the risk, then swap 600 HBAR to USDC."* With no vault configured the MCP runs as a dry-run: it uses development limits (500 HBAR per trade), reads live market data, and returns the unsigned transaction instead of sending it. `DEMO_SCENARIO=bad_news` injects one severe Hedera headline, so the level is AMBER: the 600 HBAR swap is blocked, and the answer says to retry with 125 HBAR or less (25% of 500).

Other scenarios: `hack` (news RED), `vol_spike` (market AMBER), `crash` (market RED). Leave `DEMO_SCENARIO` unset for live signals only.

### Full flow on testnet

Needs a wallet on Hedera testnet (MetaMask, or a mobile wallet over WalletConnect) and some testnet HBAR from the [Hedera faucet](https://portal.hedera.com/faucet).

1. Open the [dashboard](https://carnival.xseedevelopment.com) and connect your wallet.
2. **Create the agent wallet.** The agent's key share downloads once as `agent-shares-<id>.json`. It cannot be downloaded again.
3. **Create the vault.** Set the cap per trade, the cap per day and the slippage. Deposit HBAR.
4. **Save the agent to ENS** (optional). Choose the extensions and how strict AMBER is.
5. **Copy the install command** into a terminal. It looks like this:

   ```bash
   claude mcp add guardrail \
     -e AGENT_NAME=<code>.mcp.<label>.carnival.eth \
     -e AGENT_SHARES=$HOME/Downloads/agent-shares-<id>.json \
     -- npx -y hedera-guardrail-mcp
   ```

   The name and the path to the key share are the only settings. The MCP reads the rest from the name's records. Without an ENS name, the command lists the vault, the signer and the thresholds as well.

6. Ask Claude to check the risk and trade. Watch the trades on the dashboard and the decisions on the HCS topic.

### Run it locally

```bash
# Co-signer (Node 22+). Keep MPC_MASTER_KEY stable, or existing wallets become unusable.
cd mpc-server && pnpm install
MPC_MASTER_KEY=$(openssl rand -hex 32) DASHBOARD_ORIGIN=http://localhost:5173 pnpm start

# Dashboard, on http://localhost:5173
cd dashboard && pnpm install
NEXT_PUBLIC_MPC_SERVER_URL=http://localhost:3000 pnpm dev

# Guardrail MCP from source
cd test/guardrail-mcp && pnpm install
pnpm test                                                # unit tests for the fail-closed rules
pnpm smoke                                               # calls every tool against live data
claude mcp add guardrail -- npx tsx "$PWD/src/cli.ts"

# Contracts
cd test/guardrail-vault && forge build
```

The HCS log and the ENS records are optional on a local signer. The variables that turn them on are in the [signer README](mpc-server/README.md#setup). Tests: `pnpm test` in `mpc-server` and in `test/guardrail-mcp`.

## Security model and known limits

What each layer guarantees, and what it does not.

- **The vault is the boundary.** The hard limits hold whatever the agent, the MCP or the signer does. The worst case for a leaked agent key share plus API key is trading inside the hard limits until the owner pauses the vault.
- **The soft guardrails are advisory.** They run in the MCP on the agent's machine. An agent that holds its own share file could call the signer without the MCP, or start the MCP with `EXTENSIONS=none`. The on-chain limits are the backstop.
- **The co-signer's rules come from ENS.** For a wallet with a published name, the signer signs only transactions to the declared vault and stops when the name is paused. A wallet without a name is not gated: the signer co-signs any transaction for it.
- **Key generation is a trusted setup.** The signer runs the key generation for all three shares, so it sees every share once at creation. It keeps its own share, returns the agent's share once, and stores the owner's share encrypted to a key only the owner can derive. Signing today is agent + server. Recovery with the owner's share has no user interface yet.
- **The threshold wallet holds only gas.** The traded funds sit in the vault, which the owner controls from their own wallet.
- **The HCS log is self-reported.** It records every decision the guardrail MCP makes. A transaction sent without the MCP writes no HCS message. The vault's `GuardedSwap` event is the record that cannot be skipped.
- **Headlines are data.** The level is set by keyword rules, so a headline cannot change the policy. The reasons the tools return carry keyword names and counts, never headline text. Only `get_news` returns headlines, and it marks them as untrusted.
- **Extensions get no secrets.** They are started with a minimal environment, and an answer that is not a valid signal counts as AMBER.
- **Mainnet signals, testnet trades.** Volatility comes from the mainnet pool; trades and price impact use the testnet pool.
- **The daily cap uses fixed UTC days**, so up to twice the cap can trade across midnight.
- **Not audited.** The contracts have no Foundry unit tests yet; the hard rules were checked with scripted transactions on testnet. The factory and the example vault have verified source on Sourcify, which HashScan shows.

## Hedera and ENS, and how we used them

**Hedera**

- **Smart contracts (EVM).** `VaultFactory` and one `GuardedVault` per user, on testnet.
- **Token Service.** The vault associates with USDC (HTS token `0.0.5449`) through the token's HIP-719 `associate()` call.
- **Consensus Service.** One topic holds the decision log. Each message is a JSON envelope of at most 1024 bytes.
- **Mirror node and JSON-RPC relay.** The dashboard reads vault events and the topic from the mirror node; transactions go through Hashio.
- **SaucerSwap V1.** The vault trades through the router `0.0.19264` on the USDC/WHBAR pair `0.0.2661044`.

**ENS**

- Agent names are subnames of `carnival.eth` on Sepolia, created by writing their first record.
- The name is the agent's configuration, its kill switch and its public identity. It is read by the MCP at start-up, by the co-signer before every signature, and by the dashboard's public agent page.
- Records include an ENSIP-26 `agent-context` text that describes the agent and how to install its MCP.

## Built during the event, and how AI was used

- **Everything in this repository was written during the event.** The first commit is from 2026-12-05.
- **Reused, not ours:** the DKLs23 implementation (`@silencelaboratories/dkls-wasm-ll-node`), viem, Reown AppKit and ethers (wallet connection), the MCP TypeScript SDK, Fastify, Next.js, the Hiero (Hedera) SDK, the deployed SaucerSwap V1 contracts and the ENS contracts on Sepolia.
- **AI tools:** we used Claude Code throughout, for code, tests, reviews and documentation. 51 of the 96 commits carry a `Co-Authored-By: Claude` trailer.
- **Planning artefacts:** the specs and plans we gave to the agent are in [`docs/superpowers`](docs/superpowers), with the product spec in [`docs/guardrail-mcp-spec.md`](docs/guardrail-mcp-spec.md).
- **Human decisions:** the product idea, the two-layer design, the choice of Hedera, SaucerSwap, DKLs23 and ENS, the limits and thresholds, and every deployment and on-chain transaction.

## Roadmap

- Recovery and share refresh with the owner's share.
- Signer-side policy for wallets without an ENS name.
- Foundry tests and a replaceable agent address.
- Human approval for trades above a threshold.

## Licences

- This repository is licensed under [Apache-2.0](LICENSE). The Solidity files carry an MIT SPDX identifier.
- Signing depends on `@silencelaboratories/dkls-wasm-ll-node`, which Silence Laboratories licenses for **non-commercial use only**. The notice that must accompany any copy is in [`mpc-server/NOTICE-SILENCE-LABORATORIES.md`](mpc-server/NOTICE-SILENCE-LABORATORIES.md).

## Team

Lorenzo Gilardi and Nicolò Vanzo.
