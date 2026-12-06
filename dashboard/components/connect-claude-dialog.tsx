"use client";

import { useEffect, useState } from "react";

import { CopyBlock } from "@/components/copy-block";
import { Modal } from "@/components/modal";
import { DEFAULT_SHARES_FOLDER, installCommand, type McpOptions } from "@/lib/mcp-config";
import { getServerUrl } from "@/lib/mpc-api";

interface Props {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly vault: string;
  readonly walletId: string | undefined;
  readonly options: McpOptions;
  /** The agent's ENS name, or null. With a name, the command carries only AGENT_NAME and the shares file. */
  readonly agentName: string | null;
}

/** Pop-up with the command that connects Claude to a vault's guardrail MCP. */
export function ConnectClaudeDialog({
  open,
  onClose,
  vault,
  walletId,
  options,
  agentName,
}: Props) {
  return (
    <Modal open={open} title="Connect to Claude" onClose={onClose}>
      <InstallBlock vault={vault} walletId={walletId} options={options} agentName={agentName} />
    </Modal>
  );
}

function InstallBlock({
  vault,
  walletId,
  options,
  agentName,
}: Omit<Props, "open" | "onClose">) {
  if (walletId === undefined) {
    return (
      <p className="muted">
        This vault&apos;s agent wallet isn&apos;t on this signer, so there is no shares file to
        connect.
      </p>
    );
  }
  const credentialsFile = `agent-shares-${walletId}.json`;
  const [folder, setFolder] = useSharesFolder();
  const command = installCommand(vault, getServerUrl(), credentialsFile, options, agentName, folder);
  return (
    <>
      {agentName !== null && (
        <p className="muted">
          The agent loads its extensions, thresholds, vault and signer from <code>{agentName}</code>, so the command
          needs only the name and the shares file.
        </p>
      )}
      <label className="field">
        <span>Folder where you saved {credentialsFile}</span>
        <input
          value={folder}
          placeholder={DEFAULT_SHARES_FOLDER}
          spellCheck={false}
          onChange={(e) => setFolder(e.target.value)}
        />
        <small>
          The browser chose it when the wallet was created, usually Downloads. If the file is somewhere else, type that
          folder here or move the file.
        </small>
      </label>
      <CopyBlock text={command} />
    </>
  );
}

const FOLDER_KEY = "guardrail-shares-folder";

/** The folder the user keeps shares files in, remembered in this browser. */
function useSharesFolder(): [string, (next: string) => void] {
  const [folder, setFolder] = useState(DEFAULT_SHARES_FOLDER);
  useEffect(() => {
    try {
      setFolder(window.localStorage.getItem(FOLDER_KEY) ?? DEFAULT_SHARES_FOLDER);
    } catch {
      // Private mode: the default stays.
    }
  }, []);
  function update(next: string): void {
    setFolder(next);
    try {
      window.localStorage.setItem(FOLDER_KEY, next);
    } catch {
      // Not critical: the folder still applies until the dialog closes.
    }
  }
  return [folder, update];
}
