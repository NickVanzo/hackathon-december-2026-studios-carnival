"use client";

import { Fragment, useState } from "react";

import { SoftGuardrailsStep } from "@/components/soft-guardrails-step";
import styles from "@/components/tap-wizard.module.css";
import { ensureAuthorized, getProvider } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";
import { ensureHederaTestnet, hashscanTx } from "@/lib/hedera";
import { DEFAULT_OPTIONS, EXTENSIONS, presetOf, PRESETS, saveOptions, type McpOptions } from "@/lib/mcp-config";
import type { WalletSummary } from "@/lib/mpc-api";
import { TAP_STEPS, type TapDraft, validateStep } from "@/lib/tap-validation";
import { createVault, DEFAULT_LIMITS, type VaultLimits } from "@/lib/vault";

const SPEND_FIELDS: readonly { key: keyof VaultLimits; label: string; unit: string }[] = [
  { key: "maxTradeHbar", label: "Max per trade", unit: "HBAR" },
  { key: "dailyCapHbar", label: "Daily cap", unit: "HBAR" },
  { key: "maxTradeUsdc", label: "Max per trade", unit: "USDC" },
  { key: "dailyCapUsdc", label: "Daily cap", unit: "USDC" },
];

const LAST_STEP = TAP_STEPS.length - 1;

interface Props {
  readonly account: string;
  readonly wallets: WalletSummary[] | null;
  readonly onCreated: (notice: string) => void;
  readonly onCancel: () => void;
}

function AmountInput(props: {
  readonly label: string;
  readonly unit: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <span className="input-unit">
        <input
          inputMode="decimal"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
        />
        {props.unit}
      </span>
    </label>
  );
}

function softSummary(soft: McpOptions): string {
  if (soft.extensions.length === 0) return "Off";
  const signals = EXTENSIONS.filter((e) => soft.extensions.includes(e.id)).map((e) => e.label).join(" and ");
  const preset = PRESETS.find((p) => p.id === presetOf(soft))?.label ?? "Custom";
  return `${signals} · ${preset} · ${soft.numbers.amberSizePct}% of the limits at AMBER`;
}

function Review({ draft }: { readonly draft: TapDraft }) {
  const { limits } = draft;
  const rows: readonly [string, string, string][] = [
    ["Agent", draft.agent, "The MPC wallet allowed to trade from this vault. It can swap, never withdraw"],
    ["HBAR per trade", `${limits.maxTradeHbar} HBAR`, "The most HBAR one swap may spend"],
    ["HBAR daily cap", `${limits.dailyCapHbar} HBAR`, "The most HBAR the agent may spend in a day, across all swaps"],
    ["USDC per trade", `${limits.maxTradeUsdc} USDC`, "The most USDC one swap may spend"],
    ["USDC daily cap", `${limits.dailyCapUsdc} USDC`, "The most USDC the agent may spend in a day"],
    ["Max slippage", `${limits.maxSlippagePercent}%`, "A swap reverts if the price moves more than this against you"],
    ["Gas for the agent", `${draft.gasTopUp} HBAR`, "Sent to the agent's wallet now, to pay transaction fees"],
    ["Soft guardrails", softSummary(draft.soft), "Checked by the agent before each trade. Not part of the contract, so you can change them without a transaction"],
  ];
  return (
    <>
      <p className="muted">
        These limits are written into the vault contract when you confirm. The contract enforces them on every swap,
        and you can change them or withdraw at any time.
      </p>
    <dl className={styles["summary"]}>
      {rows.map(([term, value, about]) => (
        <Fragment key={term}>
          <dt>{term}</dt>
          <dd>
            {value}
            <small>{about}</small>
          </dd>
        </Fragment>
      ))}
    </dl>
    </>
  );
}

interface CreateState {
  readonly busy: boolean;
  readonly notice: string | null;
  readonly error: string | null;
  readonly create: (draft: TapDraft) => Promise<void>;
}

function useCreatePolicy(account: string, onCreated: (notice: string) => void): CreateState {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create({ agent, limits, gasTopUp, soft }: TapDraft): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError("MetaMask not found");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice("Creating policy… confirm in MetaMask");
    try {
      await ensureAuthorized(provider, account);
      await ensureHederaTestnet(provider);
      const { vault, txHash } = await createVault(provider, account, agent, limits, gasTopUp);
      saveOptions(vault, soft);
      onCreated(
        `Policy ${vault} created (${hashscanTx(txHash)}). ${gasTopUp} HBAR sent to the agent ` +
          "for gas. Deposit HBAR below to start.",
      );
    } catch (err) {
      setNotice(null);
      setError(describeError(err));
      setBusy(false);
    }
  }

  return { busy, notice, error, create };
}

interface StepProps {
  readonly step: number;
  readonly draft: TapDraft;
  readonly wallets: WalletSummary[] | null;
  readonly onAgent: (agent: string) => void;
  readonly onLimit: (key: keyof VaultLimits, value: string) => void;
  readonly onGas: (value: string) => void;
  readonly onSoft: (soft: McpOptions) => void;
}

function AgentStep({ draft, wallets, onAgent }: StepProps) {
  return (
    <label className="field">
      <span>Agent wallet</span>
      <select value={draft.agent} onChange={(e) => onAgent(e.target.value)}>
        {(wallets ?? []).map((w) => (
          <option key={w.walletId} value={w.address}>
            {w.address}
          </option>
        ))}
      </select>
    </label>
  );
}

function StepBody(props: StepProps) {
  const { step, draft, onLimit, onGas, onSoft } = props;
  if (step === 0) {
    return <AgentStep {...props} />;
  }
  if (step === 1) {
    return (
      <div className="fields">
        {SPEND_FIELDS.map(({ key, label, unit }) => (
          <AmountInput
            key={key}
            label={label}
            unit={unit}
            value={draft.limits[key]}
            onChange={(value) => onLimit(key, value)}
          />
        ))}
      </div>
    );
  }
  if (step === 2) {
    return (
      <div className="fields">
        <AmountInput
          label="Max slippage"
          unit="%"
          value={draft.limits.maxSlippagePercent}
          onChange={(value) => onLimit("maxSlippagePercent", value)}
        />
        <AmountInput
          label="Gas for the agent"
          unit="HBAR"
          value={draft.gasTopUp}
          onChange={onGas}
        />
      </div>
    );
  }
  if (step === 3) {
    return <SoftGuardrailsStep options={draft.soft} onChange={onSoft} maxTradeHbar={draft.limits.maxTradeHbar} />;
  }
  return <Review draft={draft} />;
}

interface NavProps {
  readonly step: number;
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly onStep: (step: number) => void;
  readonly onCancel: () => void;
  readonly onCreate: () => void;
}

function WizardNav({ step, busy, blocked, onStep, onCancel, onCreate }: NavProps) {
  return (
    <div className="row">
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      {step > 0 && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => onStep(step - 1)}
        >
          Back
        </button>
      )}
      {step < LAST_STEP ? (
        <button type="button" disabled={blocked} onClick={() => onStep(step + 1)}>
          Next
        </button>
      ) : (
        <button type="button" disabled={busy} onClick={onCreate}>
          Create policy
        </button>
      )}
    </div>
  );
}

/** Five-step form that creates a Transaction Auth Policy (an on-chain guarded vault). */
export function TapWizard({ account, wallets, onCreated, onCancel }: Props) {
  const [step, setStep] = useState(0);
  const [agent, setAgent] = useState("");
  const [limits, setLimits] = useState<VaultLimits>(DEFAULT_LIMITS);
  const [gasTopUp, setGasTopUp] = useState("10");
  const [soft, setSoft] = useState<McpOptions>(DEFAULT_OPTIONS);
  const { busy, notice, error, create } = useCreatePolicy(account, onCreated);
  const draft: TapDraft = { agent: agent || (wallets?.at(-1)?.address ?? ""), limits, gasTopUp, soft };
  const problem = validateStep(step, draft);

  return (
    <div>
      <ol className={styles["steps"]}>
        {TAP_STEPS.map((name, i) => (
          <li key={name} className={`${styles["step"]} ${i === step ? styles["current"] : ""}`}>
            {i + 1}. {name}
          </li>
        ))}
      </ol>
      <StepBody
        step={step}
        draft={draft}
        wallets={wallets}
        onAgent={setAgent}
        onLimit={(key, value) => setLimits({ ...limits, [key]: value })}
        onGas={setGasTopUp}
        onSoft={setSoft}
      />
      {problem !== null && <p className="error">{problem}</p>}
      <WizardNav
        step={step}
        busy={busy}
        blocked={problem !== null}
        onStep={setStep}
        onCancel={onCancel}
        onCreate={() => void create(draft)}
      />
      {notice !== null && <p className="notice">{notice}</p>}
      {error !== null && <p className="error">{error}</p>}
    </div>
  );
}
