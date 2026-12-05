"use client";

import {
  DEMO_SCENARIOS,
  EXTENSIONS,
  NUMBER_SETTINGS,
  type DemoScenario,
  type ExtensionId,
  type McpOptions,
} from "@/lib/mcp-config";
import type { VaultState } from "@/lib/vault";

/** The soft-guardrail choices for one vault: extensions, their thresholds, AMBER strictness, demo scenario. */
export function SoftGuardrails({
  options,
  onChange,
  state,
}: {
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  readonly state: VaultState | null;
}) {
  function toggle(id: ExtensionId): void {
    const on = options.extensions.includes(id);
    onChange({ ...options, extensions: EXTENSIONS.map((e) => e.id).filter((e) => (e === id ? !on : options.extensions.includes(e))) });
  }
  const numberInput = (setting: (typeof NUMBER_SETTINGS)[number]) => (
    <label key={setting.key} className="field">
      <span>{setting.label}</span>
      <span className="input-unit">
        <input
          inputMode="decimal"
          value={options.numbers[setting.key]}
          onChange={(e) => onChange({ ...options, numbers: { ...options.numbers, [setting.key]: e.target.value } })}
        />
        {setting.unit}
      </span>
    </label>
  );
  const amberPct = Number(options.numbers.amberSizePct) || 0;
  const amberHbar = state === null ? null : (Number(state.limits.HBAR.maxTrade) * amberPct) / 100;

  return (
    <div className="soft">
      <div className="extensions">
        {EXTENSIONS.map((e) => {
          const on = options.extensions.includes(e.id);
          return (
            <div key={e.id} className={`extension ${on ? "on" : "off"}`}>
              <label className="toggle">
                <input type="checkbox" checked={on} onChange={() => toggle(e.id)} />
                <strong>{e.label} extension</strong>
              </label>
              <p className="muted">{e.detail}</p>
              {on && <div className="fields">{NUMBER_SETTINGS.filter((s) => s.extension === e.id).map(numberInput)}</div>}
            </div>
          );
        })}
      </div>

      {options.extensions.length === 0 && (
        <p className="callout">No extensions: soft guardrails are off. The agent trades with only the vault&apos;s hard limits.</p>
      )}
      <div className="fields">
        {options.extensions.length > 0 && NUMBER_SETTINGS.filter((s) => s.extension === null).map(numberInput)}
        <label className="field">
          <span>Demo scenario (forces a signal, for testing)</span>
          <select value={options.demoScenario} onChange={(e) => onChange({ ...options, demoScenario: e.target.value as DemoScenario })}>
            {DEMO_SCENARIOS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        {options.extensions.length > 0 && (
          <p className="muted levels">
            <span className="pill GREEN">GREEN</span> full hard limits · <span className="pill AMBER">AMBER</span>{" "}
            {amberPct}%{amberHbar !== null && ` (max ${amberHbar} HBAR per trade)`} · <span className="pill RED">RED</span>{" "}
            exits to USDC only
          </p>
        )}
      </div>
    </div>
  );
}
