import { useEffect, useState } from "react";

/**
 * Soft-guardrail settings for one vault: which extension MCPs feed the risk level, their
 * thresholds, and how strict AMBER is. They live in the browser (per vault) and end up as `-e`
 * flags in the install command; the guardrail MCP reads them from its environment.
 */

/** The guardrail MCP on npm (test/guardrail-mcp). */
export const MCP_PACKAGE = "hedera-guardrail-mcp";

export const EXTENSIONS = [
  {
    id: "news",
    label: "News",
    detail: "Hedera and crypto headlines: hacks, exploits, SEC, outages",
    explain:
      "Before each trade the agent reads recent Hedera and crypto headlines and scores them for hacks, exploits, regulator actions and outages. A critical headline about Hedera itself is RED and a severe one is AMBER; market-wide bad news counts only when several headlines agree. If the news cannot be read, the signal is AMBER.",
  },
  {
    id: "trading",
    label: "Trading",
    detail: "HBAR 1h volatility and the pool's price impact",
    explain:
      "Before each trade the agent checks how far HBAR's price moved in the last hour, and how much this trade would move the pool's price. A fast market or a thin pool shrinks or blocks the trade.",
  },
] as const;
export type ExtensionId = (typeof EXTENSIONS)[number]["id"];

export const DEMO_SCENARIOS = [
  { id: "", label: "None: live data" },
  { id: "bad_news", label: "Bad news (AMBER)" },
  { id: "hack", label: "Hedera hack (RED)" },
  { id: "vol_spike", label: "Volatility spike (AMBER)" },
  { id: "crash", label: "Crash (RED)" },
] as const;
export type DemoScenario = (typeof DEMO_SCENARIOS)[number]["id"];

/** A numeric setting: its env var, the extension it belongs to (if any), and the MCP's default. */
export const NUMBER_SETTINGS = [
  { key: "amberSizePct", help: "At AMBER the agent may still trade, but only this share of the vault's per-trade and daily limits.", env: "AMBER_SIZE_PCT", extension: null, label: "Size allowed at AMBER", unit: "% of hard limits", fallback: "25" },
  { key: "newsWindowHours", help: "How far back a headline still counts. Longer is more cautious.", env: "NEWS_WINDOW_HOURS", extension: "news", label: "Headline window", unit: "hours", fallback: "6" },
  { key: "marketSevereForAmber", help: "How many severe market-wide headlines in that window turn the signal AMBER. Fewer is more cautious.", env: "MARKET_SEVERE_FOR_AMBER", extension: "news", label: "Severe market headlines for AMBER", unit: "headlines", fallback: "3" },
  { key: "volAmberPct", help: "HBAR moving more than this in one hour, up or down, turns the signal AMBER.", env: "VOL_AMBER_PCT", extension: "trading", label: "Volatility AMBER above", unit: "% in 1h", fallback: "3" },
  { key: "volRedPct", help: "HBAR moving more than this in one hour turns the signal RED.", env: "VOL_RED_PCT", extension: "trading", label: "Volatility RED above", unit: "% in 1h", fallback: "8" },
  { key: "impactAmberPct", help: "A trade that would move the pool's price by more than this is AMBER.", env: "IMPACT_AMBER_PCT", extension: "trading", label: "Price impact AMBER above", unit: "%", fallback: "1" },
  { key: "impactRedPct", help: "A trade that would move the pool's price by more than this is RED.", env: "IMPACT_RED_PCT", extension: "trading", label: "Price impact RED above", unit: "%", fallback: "3" },
] as const;
export type NumberKey = (typeof NUMBER_SETTINGS)[number]["key"];

export interface McpOptions {
  readonly extensions: readonly ExtensionId[];
  readonly demoScenario: DemoScenario;
  readonly numbers: Readonly<Record<NumberKey, string>>;
}

export const DEFAULT_OPTIONS: McpOptions = {
  extensions: ["news", "trading"],
  demoScenario: "",
  numbers: Object.fromEntries(NUMBER_SETTINGS.map((s) => [s.key, s.fallback])) as Record<NumberKey, string>,
};

const NUMBER_PATTERN = /^\d+(\.\d+)?$/;

const numbersOf = (values: Record<NumberKey, string>): Record<NumberKey, string> => values;

/** Starting points for the thresholds. "balanced" is the MCP's own defaults. */
export const PRESETS = [
  {
    id: "cautious",
    label: "Cautious",
    detail: "Reacts early. Small trades when anything looks off.",
    numbers: numbersOf({ amberSizePct: "10", newsWindowHours: "12", marketSevereForAmber: "2", volAmberPct: "2", volRedPct: "5", impactAmberPct: "0.5", impactRedPct: "2" }),
  },
  {
    id: "balanced",
    label: "Balanced",
    detail: "The defaults. A quarter of the limits at AMBER.",
    numbers: DEFAULT_OPTIONS.numbers,
  },
  {
    id: "relaxed",
    label: "Relaxed",
    detail: "Tolerates a busier market. Half of the limits at AMBER.",
    numbers: numbersOf({ amberSizePct: "50", newsWindowHours: "3", marketSevereForAmber: "5", volAmberPct: "5", volRedPct: "12", impactAmberPct: "2", impactRedPct: "5" }),
  },
] as const;
export type PresetId = (typeof PRESETS)[number]["id"];

/** The preset whose thresholds these are, or null when they were edited by hand. */
export function presetOf(options: McpOptions): PresetId | null {
  return PRESETS.find((p) => NUMBER_SETTINGS.every((s) => options.numbers[s.key].trim() === p.numbers[s.key]))?.id ?? null;
}

/** Why the settings cannot be used, or null when they are valid. Settings of a disabled extension are not checked. */
export function validateOptions(options: McpOptions): string | null {
  for (const s of NUMBER_SETTINGS) {
    const relevant = s.extension === null ? options.extensions.length > 0 : options.extensions.includes(s.extension);
    if (relevant && !NUMBER_PATTERN.test(options.numbers[s.key].trim())) {
      return `${s.label} must be a number, 0 or more.`;
    }
  }
  const n = (key: NumberKey): number => Number(options.numbers[key]);
  if (options.extensions.length > 0 && n("amberSizePct") > 100) {
    return "Size allowed at AMBER is a percentage, at most 100.";
  }
  if (options.extensions.includes("trading")) {
    if (n("volRedPct") <= n("volAmberPct")) return "Volatility RED must be above volatility AMBER.";
    if (n("impactRedPct") <= n("impactAmberPct")) return "Price impact RED must be above price impact AMBER.";
  }
  return null;
}

/** The settings that differ from the MCP's defaults, as env vars. Settings of a disabled extension are left out. */
export function envFor(options: McpOptions): [string, string][] {
  const env: [string, string][] = [["EXTENSIONS", options.extensions.length === 0 ? "none" : options.extensions.join(",")]];
  for (const s of NUMBER_SETTINGS) {
    const value = options.numbers[s.key].trim();
    const relevant = s.extension === null ? options.extensions.length > 0 : options.extensions.includes(s.extension);
    if (relevant && value !== s.fallback && NUMBER_PATTERN.test(value)) {
      env.push([s.env, value]);
    }
  }
  if (options.demoScenario !== "") {
    env.push(["DEMO_SCENARIO", options.demoScenario]);
  }
  return env;
}

/** Env vars the agent's ENS records replace when it has a name (see test/guardrail-mcp/src/ens.ts). */
const ENS_SUPPLIED = new Set<string>(["EXTENSIONS", "VAULT", "SIGNER_URL", ...NUMBER_SETTINGS.map((s) => s.env)]);

/** Where browsers save the shares file unless the user chose another folder. */
export const DEFAULT_SHARES_FOLDER = "$HOME/Downloads";

/**
 * The thresholds that differ from the MCP's defaults, for the `guardrail.thresholds` ENS record.
 * The AMBER size has its own record, and settings of a disabled extension are left out.
 */
export function thresholdsFor(options: McpOptions): Record<string, number> {
  const thresholds: Record<string, number> = {};
  for (const s of NUMBER_SETTINGS) {
    const value = options.numbers[s.key].trim();
    if (s.extension !== null && options.extensions.includes(s.extension) && value !== s.fallback && NUMBER_PATTERN.test(value)) {
      thresholds[s.key] = Number(value);
    }
  }
  return thresholds;
}

/**
 * The command that installs the guardrail core MCP for one vault in Claude Code. With an ENS name,
 * the MCP reads the extensions, thresholds, vault and signer from the name's records, so the command
 * carries only AGENT_NAME and the shares file (plus a demo scenario, when one is set).
 *
 * @param sharesFolder - The folder the shares file was saved in, as the shell should see it.
 */
export function installCommand(
  vault: string,
  signerUrl: string,
  credentialsFile: string,
  options: McpOptions,
  agentName: string | null = null,
  sharesFolder: string = DEFAULT_SHARES_FOLDER,
): string {
  const folder = sharesFolder.trim().replace(/\/+$/, "") || DEFAULT_SHARES_FOLDER;
  const path = `${folder}/${credentialsFile}`;
  // Quoted when the folder has a space, with $HOME still expanded by the shell.
  const credentials: [string, string] = ["AGENT_SHARES", /\s/.test(path) ? `"${path}"` : path];
  const env: [string, string][] =
    agentName === null
      ? [["VAULT", vault], ["SIGNER_URL", signerUrl], credentials, ...envFor(options)]
      : [["AGENT_NAME", agentName], credentials, ...envFor(options).filter(([k]) => !ENS_SUPPLIED.has(k))];
  return ["claude mcp add guardrail \\", ...env.map(([k, v]) => `  -e ${k}=${v} \\`), `  -- npx -y ${MCP_PACKAGE}`].join("\n");
}

const storageKey = (vault: string): string => `guardrail-mcp:${vault.toLowerCase()}`;

function load(vault: string): McpOptions {
  try {
    const raw = window.localStorage.getItem(storageKey(vault));
    if (raw === null) {
      return DEFAULT_OPTIONS;
    }
    const saved = JSON.parse(raw) as Partial<McpOptions>;
    return {
      extensions: (saved.extensions ?? DEFAULT_OPTIONS.extensions).filter((e) => EXTENSIONS.some((x) => x.id === e)),
      demoScenario: DEMO_SCENARIOS.some((d) => d.id === saved.demoScenario) ? (saved.demoScenario as DemoScenario) : "",
      numbers: { ...DEFAULT_OPTIONS.numbers, ...saved.numbers },
    };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

/** Saves a vault's settings in this browser, for a vault that has just been created. */
export function saveOptions(vault: string, options: McpOptions): void {
  try {
    window.localStorage.setItem(storageKey(vault), JSON.stringify(options));
  } catch {
    // Private mode or storage full: the policy card then starts from the defaults.
  }
}

/** One vault's settings, saved in this browser. Loaded after mount, so the server render stays the default. */
export function useMcpOptions(vault: string): [McpOptions, (next: McpOptions) => void] {
  const [options, setOptions] = useState<McpOptions>(DEFAULT_OPTIONS);
  useEffect(() => {
    setOptions(load(vault));
  }, [vault]);
  function update(next: McpOptions): void {
    setOptions(next);
    try {
      window.localStorage.setItem(storageKey(vault), JSON.stringify(next));
    } catch {
      // Private mode or storage full: the settings still apply until the page is left.
    }
  }
  return [options, update];
}
