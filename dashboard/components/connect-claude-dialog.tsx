"use client";

import { CopyBlock } from "@/components/copy-block";
import { Modal } from "@/components/modal";
import { installCommand, type McpOptions } from "@/lib/mcp-config";
import { getServerUrl } from "@/lib/mpc-api";

interface Props {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly vault: string;
  readonly walletId: string | undefined;
  readonly options: McpOptions;
  /** The agent's ENS name, or null. With a name, the command carries only AGENT_NAME and the credentials. */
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
        This vault&apos;s agent wallet isn&apos;t on this signer, so there are no credentials to
        connect.
      </p>
    );
  }
  const credentialsFile = `agent-credentials-${walletId}.json`;
  const command = installCommand(vault, getServerUrl(), credentialsFile, options, agentName);
  return (
    <>
      {agentName !== null && (
        <p className="muted">
          The agent loads its extensions, AMBER size, vault and signer from <code>{agentName}</code>.
        </p>
      )}
      <CopyBlock text={command} />
    </>
  );
}
