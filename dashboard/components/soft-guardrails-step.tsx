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

/** The wizard's soft-guardrails step: a preset, the two signal sources, and every threshold. */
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
        Checked before each trade. The worst signal decides: <span className="pill GREEN">GREEN</span> trades,{" "}
        <span className="pill AMBER">AMBER</span> trades smaller, <span className="pill RED">RED</span> only exits to
        USDC.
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
              <p className="muted">{extension.detail}</p>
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
              AMBER max: {amberHbar} of {maxTradeHbar} HBAR per trade.
            </p>
          )}
        </>
      ) : (
        <p className="callout">Signals off: hard limits only.</p>
      )}

    </div>
  );
}
