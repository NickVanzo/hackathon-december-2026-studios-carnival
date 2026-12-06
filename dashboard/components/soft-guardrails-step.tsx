"use client";

import styles from "@/components/tap-wizard.module.css";
import {
  EXTENSIONS,
  NUMBER_SETTINGS,
  PRESETS,
  presetOf,
  type ExtensionId,
  type McpOptions,
  type NumberKey,
} from "@/lib/mcp-config";

type NumberSetting = (typeof NUMBER_SETTINGS)[number];

interface Props {
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  /** The vault's HBAR limit per trade, to show what AMBER leaves. */
  readonly maxTradeHbar: string;
}

function Setting({
  setting,
  options,
  onChange,
}: {
  readonly setting: NumberSetting;
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
}) {
  const set = (key: NumberKey, value: string): void =>
    onChange({ ...options, numbers: { ...options.numbers, [key]: value } });
  return (
    <label className="field">
      <span>{setting.label}</span>
      <span className="input-unit">
        <input
          inputMode="decimal"
          value={options.numbers[setting.key]}
          onChange={(e) => set(setting.key, e.target.value)}
        />
        {setting.unit}
      </span>
      <small>{setting.help}</small>
    </label>
  );
}

/** The wizard's soft-guardrails step: a preset, the two signal sources, and every threshold explained. */
export function SoftGuardrailsStep({ options, onChange, maxTradeHbar }: Props) {
  const preset = presetOf(options);
  const anyOn = options.extensions.length > 0;
  const amberPct = Number(options.numbers.amberSizePct);
  const amberHbar = (Number(maxTradeHbar) * amberPct) / 100;
  const toggle = (id: ExtensionId): void => {
    const on = options.extensions.includes(id);
    const extensions = EXTENSIONS.map((e) => e.id).filter((e) => (e === id ? !on : options.extensions.includes(e)));
    onChange({ ...options, extensions });
  };
  return (
    <div className={styles["soft"]}>
      <p className="muted">
        Soft guardrails are checks the agent runs before every trade, on top of the vault&apos;s hard limits. Each
        enabled signal reports a level, and the worst one decides: <span className="pill GREEN">GREEN</span> trades
        within the full hard limits, <span className="pill AMBER">AMBER</span> trades smaller, and{" "}
        <span className="pill RED">RED</span> only lets the agent exit to USDC. They can tighten the hard limits,
        never loosen them.
      </p>

      <h4>How cautious</h4>
      <div className={styles["presets"]} role="radiogroup" aria-label="How cautious">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={preset === p.id}
            className={preset === p.id ? `${styles["preset"]} ${styles["chosen"]}` : styles["preset"]}
            onClick={() => onChange({ ...options, numbers: p.numbers })}
          >
            <strong>{p.label}</strong>
            <span>{p.detail}</span>
          </button>
        ))}
      </div>
      {preset === null && <p className="muted">Custom thresholds: edited by hand below.</p>}

      <h4>Signals</h4>
      <div className={styles["signals"]}>
        {EXTENSIONS.map((extension) => {
          const on = options.extensions.includes(extension.id);
          return (
            <div key={extension.id} className={on ? "mini-card" : "mini-card off"}>
              <label className="switch">
                <input type="checkbox" checked={on} onChange={() => toggle(extension.id)} />
                <strong>{extension.label}</strong>
              </label>
              <p className="muted">{extension.explain}</p>
              {on && (
                <div className={styles["settings"]}>
                  {NUMBER_SETTINGS.filter((s) => s.extension === extension.id).map((setting) => (
                    <Setting key={setting.key} setting={setting} options={options} onChange={onChange} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {anyOn ? (
        <>
          <h4>At AMBER</h4>
          <div className={styles["settings"]}>
            {NUMBER_SETTINGS.filter((s) => s.extension === null).map((setting) => (
              <Setting key={setting.key} setting={setting} options={options} onChange={onChange} />
            ))}
          </div>
          {Number.isFinite(amberHbar) && (
            <p className="muted">
              With your limits, an AMBER trade can spend at most {amberHbar} HBAR instead of {maxTradeHbar}.
            </p>
          )}
        </>
      ) : (
        <p className="callout">
          Both signals are off, so soft guardrails are off. The agent trades with only the vault&apos;s hard limits.
        </p>
      )}

      <p className="muted">
        These are saved with the policy in this browser and you can change them later on its card. They are published
        to the agent&apos;s ENS name when you save it, so the install command stays two lines and a change needs only
        a Claude restart.
      </p>
    </div>
  );
}
