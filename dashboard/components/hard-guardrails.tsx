"use client";

import { useState } from "react";

import { PenButton } from "@/components/icon-button";
import type { RunVaultAction } from "@/lib/use-vault-action";
import {
  setMaxSlippage,
  setTokenLimits,
  type TokenLimits,
  type TokenSymbol,
  type VaultState,
} from "@/lib/vault";


const SYMBOLS: readonly TokenSymbol[] = ["HBAR", "USDC"];

interface LimitDraft {
  readonly maxTrade: string;
  readonly dailyCap: string;
}

type Editing = TokenSymbol | "slippage" | null;

/** Props for the editable cards. Only one card is in edit mode at a time. */
interface EditableProps {
  readonly account: string;
  readonly vault: string;
  readonly busy: boolean;
  readonly run: RunVaultAction;
  readonly editing: boolean;
  readonly onEditing: () => void;
  readonly onDone: () => void;
}

interface Props {
  readonly account: string;
  readonly vault: string;
  readonly state: VaultState;
  readonly busy: boolean;
  readonly run: RunVaultAction;
}

/** A vault's on-chain limits: per-token trade and daily caps, and max slippage, each editable. */
export function HardGuardrails({ account, vault, state, busy, run }: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  const shared = { account, vault, busy, run, onDone: () => setEditing(null) };
  return (
    <section>
      <h4>On-chain guardrails</h4>
      <p className="muted section-note">
        Limits the vault contract enforces on Hedera. The agent cannot exceed them whatever it is told, and only you can
        change them.
      </p>
      <div className="mini-grid">
        {SYMBOLS.map((symbol) => (
          <LimitCard
            key={symbol}
            {...shared}
            symbol={symbol}
            limits={state.limits[symbol]}
            editing={editing === symbol}
            onEditing={() => setEditing(symbol)}
          />
        ))}
      </div>
      <SlippageRow
        {...shared}
        value={state.maxSlippagePercent}
        editing={editing === "slippage"}
        onEditing={() => setEditing("slippage")}
      />
    </section>
  );
}

interface LimitCardProps extends EditableProps {
  readonly symbol: TokenSymbol;
  readonly limits: TokenLimits;
}

function LimitCard(props: LimitCardProps) {
  const { account, vault, symbol, limits, busy, run, editing, onEditing, onDone } = props;
  const [draft, setDraft] = useState<LimitDraft>({ maxTrade: "", dailyCap: "" });

  function start(): void {
    setDraft({ maxTrade: limits.maxTrade, dailyCap: limits.dailyCap });
    onEditing();
  }

  async function save(): Promise<void> {
    const saved = await run(`Set ${symbol} limits`, (p) =>
      setTokenLimits(p, account, vault, symbol, draft.maxTrade, draft.dailyCap),
    );
    if (saved) onDone();
  }

  return (
    <div className="mini-card">
      <div className="mini-head">
        <strong>{symbol}</strong>
        {!editing && <PenButton label={`Edit ${symbol} limits`} disabled={busy} onClick={start} />}
      </div>
      <dl className="kv">
        <LimitRows
          symbol={symbol}
          limits={limits}
          editing={editing}
          draft={draft}
          onDraft={setDraft}
        />
      </dl>
      {editing && (
        <div className="row">
          <SaveCancel busy={busy} onSave={() => void save()} onCancel={onDone} />
        </div>
      )}
    </div>
  );
}

function LimitRows({
  symbol,
  limits,
  editing,
  draft,
  onDraft,
}: {
  readonly symbol: TokenSymbol;
  readonly limits: TokenLimits;
  readonly editing: boolean;
  readonly draft: LimitDraft;
  readonly onDraft: (next: LimitDraft) => void;
}) {
  return (
    <>
      <LimitField
        label="Max per trade"
        shown={limits.maxTrade}
        editing={editing}
        value={draft.maxTrade}
        onChange={(maxTrade) => onDraft({ ...draft, maxTrade })}
      />
      <LimitField
        label="Daily cap"
        shown={limits.dailyCap}
        editing={editing}
        value={draft.dailyCap}
        onChange={(dailyCap) => onDraft({ ...draft, dailyCap })}
      />
      <SpentRow limits={limits} />
    </>
  );
}

function LimitField({
  label,
  shown,
  editing,
  value,
  onChange,
}: {
  readonly label: string;
  readonly shown: string;
  readonly editing: boolean;
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {editing ? (
          <input
            size={5}
            value={value}
            aria-label={label}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          shown
        )}
      </dd>
    </>
  );
}

function SpentRow({ limits }: { readonly limits: TokenLimits }) {
  return (
    <>
      <dt>Spent today</dt>
      <dd>
        <meter min={0} max={Number(limits.dailyCap) || 1} value={Number(limits.spentToday)} />{" "}
        {limits.spentToday}
      </dd>
    </>
  );
}

function SlippageRow(props: EditableProps & { readonly value: string }) {
  const { account, vault, value, busy, run, editing, onEditing, onDone } = props;
  const [draft, setDraft] = useState("");

  function start(): void {
    setDraft(value);
    onEditing();
  }

  async function save(): Promise<void> {
    const saved = await run("Set max slippage", (p) => setMaxSlippage(p, account, vault, draft));
    if (saved) onDone();
  }

  if (editing) {
    return (
      <div className="row">
        Max slippage
        <input
          size={4}
          value={draft}
          aria-label="Max slippage percent"
          onChange={(e) => setDraft(e.target.value)}
        />
        %
        <SaveCancel busy={busy} onSave={() => void save()} onCancel={onDone} />
      </div>
    );
  }
  return (
    <p className="row">
      Max slippage <strong>{value}%</strong>
      <PenButton label="Edit max slippage" disabled={busy} onClick={start} />
    </p>
  );
}

function SaveCancel({
  busy,
  onSave,
  onCancel,
}: {
  readonly busy: boolean;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <>
      <button type="button" disabled={busy} onClick={onSave}>
        Save
      </button>
      <button type="button" className="secondary" onClick={onCancel}>
        Cancel
      </button>
    </>
  );
}
