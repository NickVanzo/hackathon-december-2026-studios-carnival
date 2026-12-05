import Link from "next/link";

import { getEnsParent } from "@/lib/ens";
import { getServerUrl, type WalletSummary } from "@/lib/mpc-api";
import { shortAddress } from "@/lib/short-address";
import type { VaultSummary } from "@/lib/vault";

const STEPS: readonly { readonly title: string; readonly body: string }[] = [
  {
    title: "Create a wallet",
    body: "The key is split into three shares: the co-signer keeps one, the agent gets one in a file that downloads once, and one is encrypted for you as a recovery share. Every signature needs two of them.",
  },
  {
    title: "Create a policy",
    body: "A policy is a vault contract on Hedera that holds the funds. You set how much the agent may trade per transaction and per day, and the contract rejects anything above that.",
  },
  {
    title: "Save to ENS",
    body: "The agent gets a name on Sepolia whose records hold its vault, co-signer and settings. The co-signer reads the name before every signature, so pausing or repointing it there stops the agent.",
  },
  {
    title: "Connect to Claude",
    body: "One command with the agent's name and its shares file. Claude then checks the news and the market before each swap, and every decision is published to Hedera Consensus Service.",
  },
];

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The top of the dashboard: what the owner has, where it lives, and the four steps to a running agent. */
export function DashboardSummary({
  account,
  wallets,
  vaults,
}: {
  readonly account: string;
  readonly wallets: readonly WalletSummary[] | null;
  readonly vaults: readonly VaultSummary[] | null;
}) {
  const count = (value: number | undefined): string => (value === undefined ? "–" : String(value));
  const stats: readonly { readonly label: string; readonly value: string; readonly note: string }[] = [
    { label: "Agent wallets", value: count(wallets?.length), note: "2-of-3 MPC wallets on this co-signer" },
    { label: "Policies", value: count(vaults?.length), note: "Vaults you own on Hedera testnet" },
    {
      label: "Named on ENS",
      value: count(wallets?.filter((w) => w.ensName !== null).length),
      note: `Agents with a name under ${getEnsParent()}`,
    },
  ];
  return (
    <section className="summary">
      <h2>Overview</h2>
      <p className="muted summary-lead">
        You are signed in as <span title={account}>{shortAddress(account)}</span>. From here you give an AI agent a
        wallet it cannot use alone, a vault with limits it cannot exceed, and a public name that says which rules it
        runs under.
      </p>
      <dl className="summary-stats">
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
            <p className="muted">{stat.note}</p>
          </div>
        ))}
      </dl>
      <ol className="summary-steps">
        {STEPS.map((step) => (
          <li key={step.title}>
            <strong>{step.title}</strong>
            <span className="muted">{step.body}</span>
          </li>
        ))}
      </ol>
      <p className="muted summary-where">
        Vaults and the decision log are on Hedera testnet. Names are ENS records on Sepolia. The co-signer is{" "}
        {host(getServerUrl())}. Anyone can check an agent on its <Link href="/agent">public page</Link>, with no wallet.
      </p>
    </section>
  );
}
