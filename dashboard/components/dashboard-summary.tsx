import Link from "next/link";

import type { WalletSummary } from "@/lib/mpc-api";
import type { VaultSummary } from "@/lib/vault";

const STEPS: readonly { readonly title: string; readonly body: string }[] = [
  { title: "Create a wallet", body: "2-of-3 key. The shares file downloads once." },
  { title: "Create a policy", body: "A Hedera vault with trade limits." },
  { title: "Save to ENS", body: "The agent's name holds its rules." },
  { title: "Connect to Claude", body: "One command. Every trade logged." },
];

/** The top of the dashboard: what the owner has and the four steps to a running agent. */
export function DashboardSummary({
  wallets,
  vaults,
}: {
  readonly wallets: readonly WalletSummary[] | null;
  readonly vaults: readonly VaultSummary[] | null;
}) {
  const count = (value: number | undefined): string => (value === undefined ? "–" : String(value));
  const stats: readonly { readonly label: string; readonly value: string }[] = [
    { label: "Agent wallets", value: count(wallets?.length) },
    { label: "Policies", value: count(vaults?.length) },
    { label: "Named on ENS", value: count(wallets?.filter((w) => w.ensName !== null).length) },
  ];
  return (
    <section className="summary">
      <h2>Overview</h2>
      <dl className="summary-stats">
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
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
      <p className="summary-where">
        <Link href="/agent">Public agent page →</Link>
      </p>
    </section>
  );
}
