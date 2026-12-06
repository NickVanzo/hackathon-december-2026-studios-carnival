"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { agentPagePath } from "@/lib/agent-lookup";
import {
  describeEnsError,
  ensAppUrl,
  ensSettings,
  getEnsParent,
  loadSavedEns,
  saveAgentToEns,
  sepoliaTx,
  type SavedEns,
} from "@/lib/ens";
import { getProvider } from "@/lib/ethereum";
import type { McpOptions } from "@/lib/mcp-config";

/**
 * The agent's ENS name: publishes the soft-guardrail settings, vault, signer, MPC public key and
 * pause flag as records of `<code>.mcp.<label>.carnival.eth`, so the install command needs only
 * AGENT_NAME, and the signer checks the name before every signature.
 */
export function EnsName({
  account,
  vault,
  walletId,
  label,
  options,
  name,
  onSaved,
}: {
  readonly account: string;
  readonly vault: string;
  readonly walletId: string;
  /** The owner's valid label, or null while the label field is empty or invalid. */
  readonly label: string | null;
  readonly options: McpOptions;
  /** The name the signer has on record for this agent, if any. */
  readonly name: string | null;
  readonly onSaved: (name: string) => void;
}) {
  const [saved, setSaved] = useState<SavedEns | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    setSaved(loadSavedEns(vault));
  }, [vault]);

  const { extensions, amberSizePct, thresholds } = ensSettings(options);
  const current = saved !== null && saved.name === name ? saved : null;
  const changed =
    current !== null &&
    (current.label !== label ||
      current.extensions !== extensions ||
      current.amberSizePct !== amberSizePct ||
      (current.thresholds ?? "{}") !== JSON.stringify(thresholds));

  const paused = current?.paused === true;

  async function save(pausedNext: boolean = paused): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError("MetaMask not found");
      return;
    }
    if (label === null || amberSizePct === null) {
      return;
    }
    setBusy(true);
    setError(null);
    setJustSaved(false);
    try {
      const result = await saveAgentToEns(
        provider,
        { owner: account, walletId, vault, label, extensions, amberSizePct, thresholds, paused: pausedNext },
        setProgress,
      );
      setSaved(loadSavedEns(vault));
      setJustSaved(true);
      onSaved(result.name);
    } catch (err) {
      setError(describeEnsError(err, label));
    } finally {
      setProgress(null);
      setBusy(false);
    }
  }

  const blocked =
    label === null
      ? "Fix the custom ENS label above first."
      : amberSizePct === null
        ? "Size allowed at AMBER must be a number from 0 to 100."
        : null;

  return (
    <div className="ens">
      <p className="muted">
        This agent&apos;s extensions, thresholds, AMBER size, vault and signer are stored as records of its ENS
        name. Claude reads them from the name each time it starts, so you change a setting here, save,
        and restart Claude: no reinstall.
      </p>
      <p className="muted">
        The name also authorises every trade. Before it co-signs, the signer reads the name on
        Sepolia and refuses unless it still resolves to this agent, is not paused, and the
        transaction goes to the vault the name declares.
      </p>
      {name === null ? (
        <p className="muted">
          No name yet. Saving creates{" "}
          <code>
            {"<agent>"}.mcp.{label ?? "<label>"}.{getEnsParent()}
          </code>
          : the first part identifies this agent, <code>{label ?? "<label>"}</code> identifies you.
          You sign one message; the signer pays the Sepolia fee.
        </p>
      ) : (
        <p>
          <a href={ensAppUrl(name)} target="_blank" rel="noreferrer">
            {name} ↗
          </a>
          {current !== null && (
            <>
              {" "}
              <a className="muted" href={sepoliaTx(current.txHash)} target="_blank" rel="noreferrer">
                · last update tx ↗
              </a>
            </>
          )}{" "}
          <Link className="muted" href={agentPagePath(name)}>
            · Public agent page
          </Link>
        </p>
      )}
      {changed && (
        <p className="callout">
          The settings above changed since the last save. Save to ENS, then restart Claude: the agent reads its records at
          startup.
        </p>
      )}
      <div className="row">
        <button type="button" disabled={busy || blocked !== null} onClick={() => void save()}>
          {busy ? "Saving…" : name === null ? "Save to ENS" : "Update ENS records"}
        </button>
        {name !== null && (
          <button
            type="button"
            className="secondary"
            disabled={busy || blocked !== null}
            onClick={() => void save(!paused)}
          >
            {paused ? "Resume agent" : "Pause agent on ENS"}
          </button>
        )}
        {blocked !== null && <span className="muted">{blocked}</span>}
      </div>
      {name !== null && paused && (
        <p className="callout">
          Paused on ENS: the signer refuses to co-sign for this agent until you resume it. It takes
          effect within seconds of the Sepolia transaction, with no restart.
        </p>
      )}
      {progress !== null && <p className="muted">{progress}</p>}
      {justSaved && !changed && (
        <p className="notice">Saved to ENS. A running agent picks up the new records when Claude restarts.</p>
      )}
      {error !== null && <p className="error">{error}</p>}
    </div>
  );
}
