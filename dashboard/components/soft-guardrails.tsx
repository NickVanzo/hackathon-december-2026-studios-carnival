"use client";

import { Fragment, useState } from "react";

import { PenButton } from "@/components/icon-button";
import {
  DEMO_SCENARIOS,
  EXTENSIONS,
  NUMBER_SETTINGS,
  type DemoScenario,
  type ExtensionId,
  type McpOptions,
} from "@/lib/mcp-config";
import type { VaultState } from "@/lib/vault";

type Extension = (typeof EXTENSIONS)[number];
type NumberSetting = (typeof NUMBER_SETTINGS)[number];
type Editing = ExtensionId | "risk" | null;

const AMBER_SETTINGS = NUMBER_SETTINGS.filter((s) => s.extension === null);

interface Props {
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  readonly state: VaultState | null;
}

/** One vault's soft guardrails: extensions, their thresholds, AMBER strictness, demo scenario. */
export function SoftGuardrails({ options, onChange, state }: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  return (
    <section>
      <h4>Soft guardrails</h4>
      <p className="muted section-note">
        Checks the agent runs before each trade. GREEN trades normally, AMBER shrinks the trade size, RED blocks it.
        They can only tighten the on-chain limits, never loosen them.
      </p>
      <div className="mini-grid">
        {EXTENSIONS.map((extension) => (
          <ExtensionCard
            key={extension.id}
            extension={extension}
            options={options}
            onChange={onChange}
            editing={editing}
            onEditing={setEditing}
          />
        ))}
        <RiskCard
          options={options}
          onChange={onChange}
          state={state}
          editing={editing === "risk"}
          onEditing={() => setEditing("risk")}
          onDone={() => setEditing(null)}
        />
      </div>
      {options.extensions.length === 0 && (
        <p className="callout">
          No extensions: soft guardrails are off. The agent trades with only the vault&apos;s hard
          limits.
        </p>
      )}
    </section>
  );
}

/** The options with one extension switched on or off, in EXTENSIONS order. */
function withToggled(options: McpOptions, id: ExtensionId): McpOptions {
  const on = options.extensions.includes(id);
  const extensions = EXTENSIONS.map((e) => e.id).filter((e) =>
    e === id ? !on : options.extensions.includes(e),
  );
  return { ...options, extensions };
}

interface ExtensionCardProps {
  readonly extension: Extension;
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  readonly editing: Editing;
  readonly onEditing: (next: Editing) => void;
}

function ExtensionCard({ extension, options, onChange, editing, onEditing }: ExtensionCardProps) {
  const on = options.extensions.includes(extension.id);
  const isEditing = on && editing === extension.id;
  const settings = NUMBER_SETTINGS.filter((s) => s.extension === extension.id);

  function toggle(): void {
    if (editing === extension.id) onEditing(null);
    onChange(withToggled(options, extension.id));
  }

  return (
    <div className={on ? "mini-card" : "mini-card off"}>
      <div className="mini-head">
        <label className="switch">
          <input type="checkbox" checked={on} onChange={toggle} />
          <strong>{extension.label}</strong>
        </label>
        {on && !isEditing && (
          <PenButton
            label={`Edit ${extension.label} settings`}
            onClick={() => onEditing(extension.id)}
          />
        )}
      </div>
      <p className="muted">{extension.explain}</p>
      {on && (
        <dl className="kv">
          <SettingRows
            settings={settings}
            options={options}
            onChange={onChange}
            editing={isEditing}
          />
        </dl>
      )}
      {isEditing && <DoneButton onDone={() => onEditing(null)} />}
    </div>
  );
}

interface RiskCardProps {
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  readonly state: VaultState | null;
  readonly editing: boolean;
  readonly onEditing: () => void;
  readonly onDone: () => void;
}

function RiskCard({ options, onChange, state, editing, onEditing, onDone }: RiskCardProps) {
  const anyOn = options.extensions.length > 0;
  return (
    <div className="mini-card">
      <div className="mini-head">
        <strong>Risk levels</strong>
        {!editing && <PenButton label="Edit risk levels" onClick={onEditing} />}
      </div>
      <dl className="kv">
        {anyOn && (
          <SettingRows
            settings={AMBER_SETTINGS}
            options={options}
            onChange={onChange}
            editing={editing}
          />
        )}
        <ScenarioRow options={options} onChange={onChange} editing={editing} />
      </dl>
      {anyOn && <Legend options={options} state={state} />}
      {editing && <DoneButton onDone={onDone} />}
    </div>
  );
}

function Legend({
  options,
  state,
}: {
  readonly options: McpOptions;
  readonly state: VaultState | null;
}) {
  const amberPct = Number(options.numbers.amberSizePct) || 0;
  const amberHbar =
    state === null ? null : (Number(state.limits.HBAR.maxTrade) * amberPct) / 100;
  return (
    <p className="muted levels">
      <span className="pill GREEN">GREEN</span> full hard limits ·{" "}
      <span className="pill AMBER">AMBER</span> {amberPct}%
      {amberHbar !== null && ` (max ${amberHbar} HBAR per trade)`} ·{" "}
      <span className="pill RED">RED</span> exits to USDC only
    </p>
  );
}

function ScenarioRow({
  options,
  onChange,
  editing,
}: {
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  readonly editing: boolean;
}) {
  const scenario = DEMO_SCENARIOS.find((d) => d.id === options.demoScenario);
  return (
    <>
      <dt title="Forces a signal, for testing">Demo scenario</dt>
      <dd>
        {editing ? (
          <select
            value={options.demoScenario}
            onChange={(e) =>
              onChange({ ...options, demoScenario: e.target.value as DemoScenario })
            }
          >
            {DEMO_SCENARIOS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        ) : (
          scenario?.label
        )}
      </dd>
    </>
  );
}

function SettingRows({
  settings,
  options,
  onChange,
  editing,
}: {
  readonly settings: readonly NumberSetting[];
  readonly options: McpOptions;
  readonly onChange: (next: McpOptions) => void;
  readonly editing: boolean;
}) {
  const setNumber = (key: NumberSetting["key"], value: string): void =>
    onChange({ ...options, numbers: { ...options.numbers, [key]: value } });
  return (
    <>
      {settings.map((setting) => (
        <Fragment key={setting.key}>
          <dt title={setting.help}>{setting.label}</dt>
          <dd>
            {editing ? (
              <input
                inputMode="decimal"
                aria-label={setting.label}
                value={options.numbers[setting.key]}
                onChange={(e) => setNumber(setting.key, e.target.value)}
              />
            ) : (
              options.numbers[setting.key]
            )}{" "}
            {setting.unit}
          </dd>
        </Fragment>
      ))}
    </>
  );
}

function DoneButton({ onDone }: { readonly onDone: () => void }) {
  return (
    <div className="row">
      <button type="button" className="secondary" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
