"use client";

import { type FormEvent, useState } from "react";

import { Modal } from "@/components/modal";
import { shortAddress } from "@/lib/short-address";
import { useVaultAction } from "@/lib/use-vault-action";
import { deposit, type TokenSymbol, withdraw } from "@/lib/vault";

type Operation = "deposit" | "withdraw";

const SYMBOLS: readonly TokenSymbol[] = ["HBAR", "USDC"];

interface Props {
  readonly account: string;
  readonly vault: string;
  readonly agent: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/** Pop-up to deposit HBAR into a vault or withdraw HBAR/USDC from it back to the owner. */
export function FundsDialog({ account, vault, agent, onClose, onDone }: Props) {
  const [operation, setOperation] = useState<Operation>("deposit");
  const { busy, notice, error, run } = useVaultAction(account, onDone);
  return (
    <Modal open title={`Balance · ${shortAddress(agent)}`} onClose={onClose}>
      <div className="funds">
      <div className="segmented" role="tablist" aria-label="Operation">
        <OperationTab value="deposit" current={operation} onSelect={setOperation} />
        <OperationTab value="withdraw" current={operation} onSelect={setOperation} />
      </div>
      <FundsForm
        key={operation}
        operation={operation}
        busy={busy}
        onSubmit={(amount, token) =>
          void run(
            `${operation === "deposit" ? "Deposit" : "Withdraw"} ${amount} ${token}`,
            (p) =>
              operation === "deposit"
                ? deposit(p, account, vault, amount)
                : withdraw(p, account, vault, token, amount),
          )
        }
      />
      {notice !== null && <p className="notice">{notice}</p>}
      {error !== null && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}

function OperationTab({
  value,
  current,
  onSelect,
}: {
  readonly value: Operation;
  readonly current: Operation;
  readonly onSelect: (value: Operation) => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={value === current}
      onClick={() => onSelect(value)}
    >
      {value === "deposit" ? "Deposit" : "Withdraw"}
    </button>
  );
}

/** Deposits are HBAR only; withdrawals can take either token. */
function FundsForm({
  operation,
  busy,
  onSubmit,
}: {
  readonly operation: Operation;
  readonly busy: boolean;
  readonly onSubmit: (amount: string, token: TokenSymbol) => void;
}) {
  const [amount, setAmount] = useState("10");
  const [token, setToken] = useState<TokenSymbol>("HBAR");
  const valid = Number(amount) > 0;
  const verb = operation === "deposit" ? "Deposit" : "Withdraw";

  function submit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    if (valid) onSubmit(amount, token);
  }

  return (
    <form className="funds-form" onSubmit={submit}>
      <div className="row">
      <input
        inputMode="decimal"
        aria-label="Amount"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        size={8}
      />
      {operation === "deposit" ? (
        <span className="muted">HBAR</span>
      ) : (
        <select
          aria-label="Token"
          value={token}
          onChange={(e) => setToken(e.target.value as TokenSymbol)}
        >
          {SYMBOLS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      )}
      </div>
      <button type="submit" disabled={busy || !valid}>
        {verb} {valid ? `${amount} ${token}` : ""}
      </button>
    </form>
  );
}
