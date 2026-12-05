"use client";

import { useCallback, useEffect, useState } from "react";

import { CopyBlock } from "@/components/copy-block";
import { EnsName } from "@/components/ens-name";
import { SoftGuardrails } from "@/components/soft-guardrails";
import { ensureAuthorized, getProvider } from "@/lib/ethereum";
import { ensAppUrl } from "@/lib/ens";
import { describeError } from "@/lib/errors";
import { ensureHederaTestnet, hashscanTx, hederaReadProvider } from "@/lib/hedera";
import { EXTENSIONS, installCommand, standaloneCommand, useMcpOptions } from "@/lib/mcp-config";
import { getServerUrl } from "@/lib/mpc-api";
import {
  deposit,
  getHcsTopic,
  readVault,
  recentTrades,
  setMaxSlippage,
  setPaused,
  setTokenLimits,
  withdraw,
  type AgentTrade,
  type TokenSymbol,
  type VaultState,
} from "@/lib/vault";

const SYMBOLS: readonly TokenSymbol[] = ["HBAR", "USDC"];
const LOW_GAS_HBAR = 1;

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** One guarded vault: its on-chain state, the owner's controls, its soft guardrails and how to connect Claude. */
export function VaultCard({
  account,
  vault,
  agent,
  walletId,
  ensName,
  ensLabel,
}: {
  readonly account: string;
  readonly vault: string;
  readonly agent: string;
  /** null while the signer's wallet list is loading; undefined when the agent isn't on this signer. */
  readonly walletId: string | null | undefined;
  /** The agent's ENS name from the signer's wallet list, or null when it has none. */
  readonly ensName: string | null;
  /** The owner's ENS label, or null while it is empty or invalid. */
  readonly ensLabel: string | null;
}) {
  const [state, setState] = useState<VaultState | null>(null);
  const [trades, setTrades] = useState<AgentTrade[] | null>(null);
  const [options, setOptions] = useMcpOptions(vault);
  const [amount, setAmount] = useState("10");
  const [token, setToken] = useState<TokenSymbol>("HBAR");
  const [limitDraft, setLimitDraft] = useState<Record<TokenSymbol, { maxTrade: string; dailyCap: string }> | null>(null);
  const [slippageDraft, setSlippageDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);
  const name = savedName ?? ensName;

  const refresh = useCallback(() => {
    readVault(hederaReadProvider, vault, agent).then(setState, (err: unknown) => setError(describeError(err)));
    recentTrades(vault).then(setTrades, () => setTrades([]));
  }, [vault, agent]);

  useEffect(refresh, [refresh]);

  async function run(label: string, action: (provider: NonNullable<ReturnType<typeof getProvider>>) => Promise<string>): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError("MetaMask not found");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(`${label}… confirm in MetaMask`);
    try {
      await ensureAuthorized(provider, account);
      await ensureHederaTestnet(provider);
      const txHash = await action(provider);
      setNotice(`${label}: done (${hashscanTx(txHash)})`);
      refresh();
    } catch (err) {
      setNotice(null);
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const editingLimits = limitDraft !== null;
  const lowGas = state !== null && Number(state.agentGasHbar) < LOW_GAS_HBAR;

  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h3>
            Vault{" "}
            <a href={`https://hashscan.io/testnet/contract/${vault}`} target="_blank" rel="noreferrer">
              {short(vault)}
            </a>
          </h3>
          <p className="muted">
            Agent{" "}
            <a href={`https://hashscan.io/testnet/account/${agent}`} target="_blank" rel="noreferrer">
              {short(agent)}
            </a>
            {state !== null && (
              <span className={lowGas ? "warn" : ""}>
                {" "}
                · gas {state.agentGasHbar} HBAR{lowGas && " (low: the agent needs HBAR to pay for transactions)"}
              </span>
            )}
          </p>
          {name !== null && (
            <p className="muted">
              ENS{" "}
              <a href={ensAppUrl(name)} target="_blank" rel="noreferrer">
                {name}
              </a>
            </p>
          )}
        </div>
        {state !== null && <span className={`pill ${state.paused ? "RED" : "GREEN"}`}>{state.paused ? "Paused" : "Active"}</span>}
      </header>

      {state === null ? (
        <p className="muted">Reading the vault on-chain…</p>
      ) : (
        <>
          <section className="grid2">
            <div>
              <h4>Balances</h4>
              <p className="big">
                {state.balances.HBAR} <small>HBAR</small>
              </p>
              <p className="big">
                {state.balances.USDC} <small>USDC</small>
              </p>
              <div className="row">
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} size={6} />
                <select value={token} onChange={(e) => setToken(e.target.value as TokenSymbol)}>
                  {SYMBOLS.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || token !== "HBAR"}
                  title={token !== "HBAR" ? "Deposits are in HBAR" : undefined}
                  onClick={() => void run(`Deposit ${amount} HBAR`, (p) => deposit(p, account, vault, amount))}
                >
                  Deposit
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void run(`Withdraw ${amount} ${token}`, (p) => withdraw(p, account, vault, token, amount))}
                >
                  Withdraw
                </button>
              </div>
            </div>

            <div>
              <h4>Hard guardrails (on-chain)</h4>
              <table className="limits">
                <thead>
                  <tr>
                    <th />
                    <th>Max per trade</th>
                    <th>Daily cap</th>
                    <th>Spent today</th>
                  </tr>
                </thead>
                <tbody>
                  {SYMBOLS.map((s) => (
                    <tr key={s}>
                      <th>{s}</th>
                      {editingLimits ? (
                        <>
                          <td>
                            <input
                              size={5}
                              value={limitDraft[s].maxTrade}
                              onChange={(e) => setLimitDraft({ ...limitDraft, [s]: { ...limitDraft[s], maxTrade: e.target.value } })}
                            />
                          </td>
                          <td>
                            <input
                              size={5}
                              value={limitDraft[s].dailyCap}
                              onChange={(e) => setLimitDraft({ ...limitDraft, [s]: { ...limitDraft[s], dailyCap: e.target.value } })}
                            />
                          </td>
                        </>
                      ) : (
                        <>
                          <td>{state.limits[s].maxTrade}</td>
                          <td>{state.limits[s].dailyCap}</td>
                        </>
                      )}
                      <td>
                        <meter min={0} max={Number(state.limits[s].dailyCap) || 1} value={Number(state.limits[s].spentToday)} />{" "}
                        {state.limits[s].spentToday}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="row">
                Max slippage{" "}
                {slippageDraft === null ? (
                  <strong>{state.maxSlippagePercent}%</strong>
                ) : (
                  <input size={4} value={slippageDraft} onChange={(e) => setSlippageDraft(e.target.value)} />
                )}
              </p>
              <div className="row">
                {editingLimits ? (
                  <>
                    {SYMBOLS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(`Set ${s} limits`, (p) => setTokenLimits(p, account, vault, s, limitDraft[s].maxTrade, limitDraft[s].dailyCap))
                        }
                      >
                        Save {s} limits
                      </button>
                    ))}
                    {slippageDraft !== null && (
                      <button type="button" disabled={busy} onClick={() => void run("Set max slippage", (p) => setMaxSlippage(p, account, vault, slippageDraft))}>
                        Save slippage
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setLimitDraft(null);
                        setSlippageDraft(null);
                      }}
                    >
                      Done
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setLimitDraft({
                        HBAR: { maxTrade: state.limits.HBAR.maxTrade, dailyCap: state.limits.HBAR.dailyCap },
                        USDC: { maxTrade: state.limits.USDC.maxTrade, dailyCap: state.limits.USDC.dailyCap },
                      });
                      setSlippageDraft(state.maxSlippagePercent);
                    }}
                  >
                    Edit limits
                  </button>
                )}
                <button
                  type="button"
                  className={state.paused ? "" : "danger"}
                  disabled={busy}
                  onClick={() => void run(state.paused ? "Unpause" : "Pause", (p) => setPaused(p, account, vault, !state.paused))}
                >
                  {state.paused ? "Unpause agent" : "Pause agent"}
                </button>
              </div>
            </div>
          </section>

          <section>
            <h4>Soft guardrails (guardrail MCP)</h4>
            <SoftGuardrails options={options} onChange={setOptions} state={state} />
          </section>

          {typeof walletId === "string" && (
            <section>
              <h4>ENS name (Sepolia)</h4>
              <EnsName
                account={account}
                vault={vault}
                walletId={walletId}
                label={ensLabel}
                options={options}
                name={name}
                onSaved={setSavedName}
              />
            </section>
          )}

          <section>
            <h4>Connect Claude</h4>
            {walletId === null ? (
              <p className="muted">Loading the agent wallet…</p>
            ) : walletId === undefined ? (
              <p className="muted">This vault&apos;s agent wallet isn&apos;t on this signer, so there are no credentials to connect.</p>
            ) : (
              <>
                <p className="muted">
                  Run in a terminal (needs Node 20+ and Claude Code), then start a new Claude session.{" "}
                  {name === null
                    ? "Saved for this vault in your browser."
                    : "The agent loads its extensions, AMBER size, vault and signer from its ENS name."}
                </p>
                <CopyBlock text={installCommand(vault, getServerUrl(), `agent-credentials-${walletId}.json`, options, name)} />
              </>
            )}
            <details>
              <summary>Use one extension on its own (read-only signals, no vault)</summary>
              <CopyBlock text={EXTENSIONS.map((e) => standaloneCommand(e.id)).join("\n")} />
            </details>
          </section>

          <section>
            <h4>
              Agent trades{" "}
              <a className="muted" href={`https://hashscan.io/testnet/topic/${getHcsTopic()}`} target="_blank" rel="noreferrer">
                · every decision, including blocked ones, on HCS ↗
              </a>
            </h4>
            {trades === null ? (
              <p className="muted">Loading…</p>
            ) : trades.length === 0 ? (
              <p className="muted">No trades yet.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Trade</th>
                    <th>Risk</th>
                    <th>Reason</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {trades.map((t) => (
                    <tr key={t.txHash}>
                      <td>{t.time.toLocaleString()}</td>
                      <td>
                        {t.amountIn} → {t.amountOut}
                      </td>
                      <td>
                        <span className={`pill ${t.level}`}>{t.level}</span>
                      </td>
                      <td className="muted">{t.reason}</td>
                      <td>
                        <a href={hashscanTx(t.txHash)} target="_blank" rel="noreferrer">
                          tx ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      {notice !== null && <p className="notice">{notice}</p>}
      {error !== null && <p className="error">{error}</p>}
    </article>
  );
}
