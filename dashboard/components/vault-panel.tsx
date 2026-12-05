"use client";

import { useEffect, useState } from "react";

import { ensureAuthorized, getProvider } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";
import { ensureHederaTestnet, hashscanTx, hederaReadProvider } from "@/lib/hedera";
import { getServerUrl, type WalletSummary } from "@/lib/mpc-api";
import {
  createVault,
  DEFAULT_LIMITS,
  deposit,
  DEMO_SCENARIOS,
  EXTENSIONS,
  installCommand,
  listVaults,
  standaloneCommand,
  type DemoScenario,
  type ExtensionId,
  type McpOptions,
  type VaultLimits,
  type VaultSummary,
} from "@/lib/vault";

const LIMIT_FIELDS: readonly { key: keyof VaultLimits; label: string }[] = [
  { key: "maxTradeHbar", label: "Max per trade (HBAR)" },
  { key: "dailyCapHbar", label: "Daily cap (HBAR)" },
  { key: "maxTradeUsdc", label: "Max per trade (USDC)" },
  { key: "dailyCapUsdc", label: "Daily cap (USDC)" },
  { key: "maxSlippagePercent", label: "Max slippage (%)" },
];

/**
 * Hard guardrails: creates a GuardedVault for one of the owner's agent wallets, funds it, and shows
 * the command that connects the guardrail MCP to it.
 */
export function VaultPanel({
  account,
  wallets,
}: {
  readonly account: string;
  readonly wallets: WalletSummary[] | null;
}) {
  const [agent, setAgent] = useState("");
  const [limits, setLimits] = useState<VaultLimits>(DEFAULT_LIMITS);
  const [gasTopUp, setGasTopUp] = useState("10");
  const [depositAmount, setDepositAmount] = useState("20");
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [mcp, setMcp] = useState<McpOptions>({ extensions: ["news", "trading"], demoScenario: "" });

  function toggleExtension(id: ExtensionId): void {
    const on = mcp.extensions.includes(id);
    setMcp({ ...mcp, extensions: EXTENSIONS.map((e) => e.id).filter((e) => (e === id ? !on : mcp.extensions.includes(e))) });
  }

  const newest = wallets?.at(-1)?.address ?? "";
  const selectedAgent = agent || newest;

  // Reads use the public relay: no MetaMask call (or network switch) happens until a button is clicked.
  useEffect(() => {
    let active = true;
    listVaults(hederaReadProvider, account).then(
      (found) => active && setVaults(found),
      (err: unknown) => active && setError(describeError(err)),
    );
    return () => {
      active = false;
    };
  }, [account, reloadCount]);

  async function run(label: string, action: () => Promise<string>): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(`${label}… confirm in MetaMask`);
    try {
      setNotice(await action());
      setReloadCount((n) => n + 1);
    } catch (err) {
      setNotice(null);
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onCreate(): Promise<void> {
    const provider = getProvider();
    if (provider === undefined || selectedAgent === "") {
      setError(provider === undefined ? "MetaMask not found" : "Create an agent wallet first");
      return;
    }
    await run("Creating vault", async () => {
      await ensureAuthorized(provider, account);
      await ensureHederaTestnet(provider);
      const { vault, txHash } = await createVault(provider, account, selectedAgent, limits, gasTopUp);
      return `Vault ${vault} created (${hashscanTx(txHash)}). ${gasTopUp} HBAR sent to the agent for gas.`;
    });
  }

  async function onDeposit(vault: string): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError("MetaMask not found");
      return;
    }
    await run("Depositing", async () => {
      await ensureAuthorized(provider, account);
      await ensureHederaTestnet(provider);
      const txHash = await deposit(provider, account, vault, depositAmount);
      return `Deposited ${depositAmount} HBAR into ${vault} (${hashscanTx(txHash)}).`;
    });
  }

  const walletIdFor = (address: string): string | undefined =>
    wallets?.find((w) => w.address.toLowerCase() === address.toLowerCase())?.walletId;

  return (
    <section>
      <h2>Guarded vaults</h2>
      <p>
        Hard guardrails, enforced on-chain: the agent can only swap HBAR ⇄ USDC within these limits, and
        only you can pause the vault or withdraw.
      </p>

      <label>
        Agent wallet{" "}
        <select value={selectedAgent} onChange={(e) => setAgent(e.target.value)}>
          {(wallets ?? []).map((w) => (
            <option key={w.walletId} value={w.address}>
              {w.address}
            </option>
          ))}
        </select>
      </label>
      {LIMIT_FIELDS.map(({ key, label }) => (
        <label key={key}>
          {" "}
          {label}{" "}
          <input value={limits[key]} onChange={(e) => setLimits({ ...limits, [key]: e.target.value })} size={6} />
        </label>
      ))}
      <label>
        {" "}
        Gas for the agent (HBAR) <input value={gasTopUp} onChange={(e) => setGasTopUp(e.target.value)} size={4} />
      </label>
      <p>
        <button type="button" disabled={busy || selectedAgent === ""} onClick={() => void onCreate()}>
          Create vault
        </button>
      </p>

      {vaults.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Vault</th>
              <th>Agent</th>
              <th>Fund</th>
              <th>Connect Claude</th>
            </tr>
          </thead>
          <tbody>
            {vaults.map(({ vault, agent: vaultAgent }) => {
              const walletId = walletIdFor(vaultAgent);
              return (
                <tr key={vault}>
                  <td>
                    <a href={`https://hashscan.io/testnet/contract/${vault}`} target="_blank" rel="noreferrer">
                      {vault}
                    </a>
                  </td>
                  <td>{vaultAgent}</td>
                  <td>
                    <input value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} size={4} /> HBAR{" "}
                    <button type="button" disabled={busy} onClick={() => void onDeposit(vault)}>
                      Deposit
                    </button>
                  </td>
                  <td>
                    {walletId === undefined ? (
                      "agent wallet not on this signer"
                    ) : (
                      <pre>{installCommand(vault, getServerUrl(), `agent-credentials-${walletId}.json`, mcp)}</pre>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {vaults.length > 0 && (
        <fieldset>
          <legend>Soft guardrails: pick the extensions for the guardrail MCP</legend>
          {EXTENSIONS.map((e) => (
            <label key={e.id}>
              <input type="checkbox" checked={mcp.extensions.includes(e.id)} onChange={() => toggleExtension(e.id)} />{" "}
              {e.label}: {e.detail}{" "}
            </label>
          ))}
          <label>
            {" "}
            Demo scenario{" "}
            <select value={mcp.demoScenario} onChange={(e) => setMcp({ ...mcp, demoScenario: e.target.value as DemoScenario })}>
              {DEMO_SCENARIOS.map((s) => (
                <option key={s} value={s}>
                  {s === "" ? "none (live data)" : s}
                </option>
              ))}
            </select>
          </label>
          <p>
            {mcp.extensions.length === 0
              ? "No extensions: the agent trades with only the vault's hard limits."
              : "Risk is the worst of the enabled signals: GREEN = full limits, AMBER = 25%, RED = exits to USDC only. The vault's hard limits always apply."}{" "}
            Needs Node 20+ and Claude Code; the command above updates as you choose.
          </p>
          <p>Or add an extension on its own (read-only signals, no vault):</p>
          <pre>{EXTENSIONS.map((e) => standaloneCommand(e.id)).join("\n")}</pre>
        </fieldset>
      )}

      {notice !== null && <p>{notice}</p>}
      {error !== null && <p>{error}</p>}
    </section>
  );
}
