"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";

import styles from "@/components/agent-lookup.module.css";
import {
  AGENT_RECORDS,
  agentPagePath,
  hashscanAddress,
  leftToday,
  lookUpAgent,
  parseAgentName,
  type AgentCheck,
  type AgentRecordKey,
  type AgentReport,
  type CheckStatus,
} from "@/lib/agent-lookup";
import { ensAppUrl, getEnsParent } from "@/lib/ens";
import { describeError } from "@/lib/errors";
import { TOKENS, type TokenSymbol, type VaultState } from "@/lib/vault";

type Lookup =
  | { readonly step: "idle" }
  | { readonly step: "reading" }
  | { readonly step: "failed"; readonly error: string }
  | { readonly step: "done"; readonly report: AgentReport };

const STATUS: Readonly<Record<CheckStatus, { label: string; pill: string }>> = {
  pass: { label: "Verified", pill: "GREEN" },
  fail: { label: "Failed", pill: "RED" },
  unknown: { label: "Not checked", pill: "AMBER" },
};
const SYMBOLS = Object.keys(TOKENS) as TokenSymbol[];

/** Reads the agent behind `name` when it changes. A null or invalid name reads nothing. */
function useAgentLookup(name: string | null): Lookup {
  const [lookup, setLookup] = useState<Lookup>({ step: "idle" });
  useEffect(() => {
    if (name === null) {
      setLookup({ step: "idle" });
      return;
    }
    const parsed = parseAgentName(name);
    if (parsed.name === null) {
      setLookup({ step: "failed", error: parsed.error });
      return;
    }
    let current = true;
    setLookup({ step: "reading" });
    lookUpAgent(parsed.name).then(
      (report) => current && setLookup({ step: "done", report }),
      (err: unknown) => current && setLookup({ step: "failed", error: describeError(err) }),
    );
    return () => {
      current = false;
    };
  }, [name]);
  return lookup;
}

/**
 * The public agent page: a name field, and for the name in the URL its ENS records, the checks
 * that tie it to a wallet and a vault, and the vault's limits. It needs no wallet.
 */
export function AgentLookup({ name }: { readonly name: string | null }) {
  const lookup = useAgentLookup(name);
  return (
    <main>
      <nav className="topbar">
        <Link href="/">← Home</Link>
      </nav>
      <h2>Look up an agent</h2>
      <p className="muted">
        Every agent has an ENS name on Sepolia. Its records say which vault it trades through, who
        co-signs for it and how it is set up. This page reads them and checks them against the vault
        on Hedera, in your browser, with no wallet.
      </p>
      <NameForm key={name} initial={name ?? ""} />
      {lookup.step === "reading" && <p className="muted">Reading the name on Sepolia and the vault on Hedera…</p>}
      {lookup.step === "failed" && <p className="error">{lookup.error}</p>}
      {lookup.step === "done" && <Report report={lookup.report} />}
    </main>
  );
}

function NameForm({ initial }: { readonly initial: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent): void {
    event.preventDefault();
    const parsed = parseAgentName(value);
    setError(parsed.error);
    if (parsed.name !== null) {
      router.push(agentPagePath(parsed.name));
    }
  }

  return (
    <>
      <form className={`row ${styles["search"]}`} onSubmit={submit}>
        <input
          value={value}
          aria-label="Agent name"
          aria-invalid={error !== null}
          placeholder={`<agent>.mcp.<label>.${getEnsParent()}`}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit">Look up</button>
      </form>
      {error !== null && <p className="error">{error}</p>}
    </>
  );
}

function Report({ report }: { readonly report: AgentReport }) {
  const { name, address, vault } = report;
  const empty = address === null && Object.values(report.records).every((value) => value === null);
  if (empty) {
    return (
      <article className="card">
        <h3 className={styles["title"]}>{name}</h3>
        <p className="muted">
          Nothing is published under this name on Sepolia: no address and no records. Check the
          spelling, or the agent has not been saved to ENS yet.
        </p>
      </article>
    );
  }
  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h3 className={styles["title"]}>{name}</h3>
          <p className={`muted ${styles["resolved"]}`}>
            {address === null ? (
              "No address record"
            ) : (
              <>
                Resolves to <ExternalLink href={hashscanAddress(address)}>{address}</ExternalLink>
              </>
            )}
          </p>
        </div>
        <div className={styles["links"]}>
          <ExternalLink href={ensAppUrl(name)}>ENS app ↗</ExternalLink>
          {vault !== null && <ExternalLink href={hashscanAddress(vault)}>Vault on HashScan ↗</ExternalLink>}
        </div>
      </header>
      <section>
        <h4>Checks</h4>
        <ul className={styles["checks"]}>
          {report.checks.map((check) => (
            <CheckRow key={check.title} check={check} />
          ))}
        </ul>
      </section>
      <section>
        <h4>Records</h4>
        <dl className={styles["records"]}>
          {AGENT_RECORDS.map(({ key, about }) => (
            <div key={key} className={styles["record"]}>
              <dt>
                <code>{key}</code>
                <p className="muted">{about}</p>
              </dt>
              <dd>
                <RecordValue recordKey={key} value={report.records[key]} />
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <VaultSection report={report} />
    </article>
  );
}

function ExternalLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function CheckRow({ check }: { readonly check: AgentCheck }) {
  const { label, pill } = STATUS[check.status];
  return (
    <li>
      <div>
        <span className={`pill ${pill}`}>{label}</span>
      </div>
      <div>
        <strong>{check.title}</strong>
        <p className="muted">{check.reason}</p>
      </div>
    </li>
  );
}

function RecordValue({ recordKey, value }: { readonly recordKey: AgentRecordKey; readonly value: string | null }) {
  if (value === null) {
    return <span className="muted">Not published</span>;
  }
  if (recordKey === "guardrail.vault" && /^0x[0-9a-fA-F]{40}$/.test(value)) {
    return <ExternalLink href={hashscanAddress(value)}>{value} ↗</ExternalLink>;
  }
  if (recordKey === "guardrail.signer" && value.startsWith("https://")) {
    return <ExternalLink href={value}>{value} ↗</ExternalLink>;
  }
  if (recordKey === "guardrail.paused" && value === "true") {
    return <span className="pill RED">true: signing is stopped</span>;
  }
  return recordKey === "agent-context" ? <>{value}</> : <code>{value}</code>;
}

function VaultSection({ report }: { readonly report: AgentReport }) {
  const { vault, roles, state, vaultError } = report;
  if (vault === null) {
    return null;
  }
  return (
    <section>
      <h4>Vault on Hedera testnet</h4>
      {roles === null && vaultError === null && (
        <p className="muted">There is no vault contract at this address on Hedera testnet.</p>
      )}
      {vaultError !== null && <p className="error">The vault could not be read on Hedera: {vaultError}</p>}
      {roles !== null && (
        <dl className={`kv ${styles["roles"]}`}>
          <dt>Owner</dt>
          <dd>
            <ExternalLink href={hashscanAddress(roles.owner)}>{roles.owner}</ExternalLink>
          </dd>
          <dt>Agent</dt>
          <dd>
            <ExternalLink href={hashscanAddress(roles.agent)}>{roles.agent}</ExternalLink>
          </dd>
          {state !== null && (
            <>
              <dt>Trading</dt>
              <dd>
                <span className={`pill ${state.paused ? "RED" : "GREEN"}`}>
                  {state.paused ? "Paused by the owner" : "Active"}
                </span>
              </dd>
              <dt>Max slippage</dt>
              <dd>{state.maxSlippagePercent}%</dd>
            </>
          )}
        </dl>
      )}
      {state !== null && <Limits state={state} />}
    </section>
  );
}

/** The hard limits the vault contract enforces, and what is left of today's caps. */
function Limits({ state }: { readonly state: VaultState }) {
  return (
    <div className="mini-grid">
      {SYMBOLS.map((symbol) => {
        const limits = state.limits[symbol];
        return (
          <div key={symbol} className="mini-card">
            <div className="mini-head">
              <strong>{symbol}</strong>
            </div>
            <dl className="kv">
              <dt>Max per trade</dt>
              <dd>{limits.maxTrade}</dd>
              <dt>Daily cap</dt>
              <dd>{limits.dailyCap}</dd>
              <dt>Spent today</dt>
              <dd>
                <meter min={0} max={Number(limits.dailyCap) || 1} value={Number(limits.spentToday)} /> {limits.spentToday}
              </dd>
              <dt>Left today</dt>
              <dd>{leftToday(symbol, limits)}</dd>
              <dt>In the vault</dt>
              <dd>{state.balances[symbol]}</dd>
            </dl>
          </div>
        );
      })}
    </div>
  );
}
