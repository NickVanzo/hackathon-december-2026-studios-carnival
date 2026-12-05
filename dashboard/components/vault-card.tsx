"use client";

import { useState } from "react";

import { ConnectClaudeDialog } from "@/components/connect-claude-dialog";
import { EnsName } from "@/components/ens-name";
import { HardGuardrails } from "@/components/hard-guardrails";
import { SoftGuardrails } from "@/components/soft-guardrails";
import { ensAppUrl } from "@/lib/ens";
import { type McpOptions, useMcpOptions } from "@/lib/mcp-config";
import { shortAddress } from "@/lib/short-address";
import { type RunVaultAction, useVaultAction } from "@/lib/use-vault-action";
import { setPaused, type VaultState } from "@/lib/vault";

const LOW_GAS_HBAR = 1;

interface Props {
  readonly account: string;
  readonly vault: string;
  readonly agent: string;
  /** undefined when the agent's wallet is not on this signer: no credentials to connect. */
  readonly walletId: string | undefined;
  /** The agent's ENS name from the signer's wallet list, or null when it has none. */
  readonly ensName: string | null;
  /** The owner's ENS label, or null while it is empty or invalid. */
  readonly ensLabel: string | null;
  readonly state: VaultState | null;
  readonly readError: string | null;
  readonly onRefresh: () => void;
}

/** One policy: pause, on-chain and soft guardrails, and how to connect Claude. */
export function VaultCard(props: Props) {
  const { account, vault, agent, walletId, ensName, ensLabel, state, readError, onRefresh } = props;
  const { busy, notice, error, run } = useVaultAction(account, onRefresh);
  const [options, setOptions] = useMcpOptions(vault);
  // The name shows as soon as it is saved, before the wallet list is read again.
  const [savedName, setSavedName] = useState<string | null>(null);
  const name = savedName ?? ensName;
  const shownError = error ?? readError;
  const controls = { account, vault, busy, run };

  return (
    <article className="card">
      <header className="card-head">
        <AgentTitle agent={agent} name={name} paused={state?.paused ?? false} />
        {state !== null && <PauseButton {...controls} paused={state.paused} />}
      </header>
      {state === null ? (
        <p className="muted">Reading the vault on-chain…</p>
      ) : (
        <>
          <LowGasWarning state={state} />
          <HardGuardrails {...controls} state={state} />
          <SoftGuardrails options={options} onChange={setOptions} state={state} />
          {walletId !== undefined && (
            <section>
              <h4>ENS name and signing</h4>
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
        </>
      )}
      {notice !== null && <p className="notice">{notice}</p>}
      {shownError !== null && <p className="error">{shownError}</p>}
      {state !== null && <ConnectClaude vault={vault} walletId={walletId} options={options} agentName={name} />}
    </article>
  );
}

function AgentTitle({
  agent,
  name,
  paused,
}: {
  readonly agent: string;
  readonly name: string | null;
  readonly paused: boolean;
}) {
  return (
    <div>
      <h3>
        <a
          href={`https://hashscan.io/testnet/account/${agent}`}
          target="_blank"
          rel="noreferrer"
          title={agent}
        >
          {shortAddress(agent)}
        </a>
        {paused && <span className="pill RED title-pill">Paused</span>}
      </h3>
      {name !== null && (
        <a className="muted" href={ensAppUrl(name)} target="_blank" rel="noreferrer">
          {name}
        </a>
      )}
    </div>
  );
}

/** Only shown when the agent is about to run out of HBAR for transaction fees. */
function LowGasWarning({ state }: { readonly state: VaultState }) {
  if (Number(state.agentGasHbar) >= LOW_GAS_HBAR) return null;
  return (
    <p className="warn">
      The agent has {state.agentGasHbar} HBAR left for gas: it needs HBAR to pay for transactions.
    </p>
  );
}

function ConnectClaude(props: {
  readonly vault: string;
  readonly walletId: string | undefined;
  readonly options: McpOptions;
  readonly agentName: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="row center">
      <button type="button" onClick={() => setOpen(true)}>
        Connect to Claude
      </button>
      <ConnectClaudeDialog {...props} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

function PauseButton({
  account,
  vault,
  paused,
  busy,
  run,
}: {
  readonly account: string;
  readonly vault: string;
  readonly paused: boolean;
  readonly busy: boolean;
  readonly run: RunVaultAction;
}) {
  return (
    <button
      type="button"
      className={paused ? undefined : "danger"}
      disabled={busy}
      onClick={() =>
        void run(paused ? "Unpause" : "Pause", (p) => setPaused(p, account, vault, !paused))
      }
    >
      {paused ? "Unpause agent" : "Pause agent"}
    </button>
  );
}
