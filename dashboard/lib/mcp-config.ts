import { useEffect, useState } from "react";

/**
 * Soft-guardrail settings for one vault: which extension MCPs feed the risk level, their
 * thresholds, and how strict AMBER is. They live in the browser (per vault) and end up as `-e`
 * flags in the install command; the guardrail MCP reads them from its environment.
 */

/** The guardrail MCP on npm (test/guardrail-mcp). */
export const MCP_PACKAGE = "hedera-guardrail-mcp";

export const EXTENSIONS = [
  { id: "news", label: "News", detail: "Hedera and crypto headlines: hacks, exploits, SEC, outages" },
  { id: "trading", label: "Trading", detail: "HBAR 1h volatility and the pool's price impact" },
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
  { key: "amberSizePct", env: "AMBER_SIZE_PCT", extension: null, label: "Size allowed at AMBER", unit: "% of hard limits", fallback: "25" },
  { key: "newsWindowHours", env: "NEWS_WINDOW_HOURS", extension: "news", label: "Headline window", unit: "hours", fallback: "6" },
  { key: "marketSevereForAmber", env: "MARKET_SEVERE_FOR_AMBER", extension: "news", label: "Severe market headlines for AMBER", unit: "headlines", fallback: "3" },
  { key: "volAmberPct", env: "VOL_AMBER_PCT", extension: "trading", label: "Volatility AMBER above", unit: "% in 1h", fallback: "3" },
  { key: "volRedPct", env: "VOL_RED_PCT", extension: "trading", label: "Volatility RED above", unit: "% in 1h", fallback: "8" },
  { key: "impactAmberPct", env: "IMPACT_AMBER_PCT", extension: "trading", label: "Price impact AMBER above", unit: "%", fallback: "1" },
  { key: "impactRedPct", env: "IMPACT_RED_PCT", extension: "trading", label: "Price impact RED above", unit: "%", fallback: "3" },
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
const ENS_SUPPLIED = new Set(["EXTENSIONS", "AMBER_SIZE_PCT", "VAULT", "SIGNER_URL"]);

/**
 * The command that installs the guardrail core MCP for one vault in Claude Code. With an ENS name,
 * the MCP reads the extensions, AMBER size, vault and signer from the name's records, so the command
 * carries only AGENT_NAME, the credentials and the settings ENS does not hold.
 */
export function installCommand(
  vault: string,
  signerUrl: string,
  credentialsFile: string,
  options: McpOptions,
  agentName: string | null = null,
): string {
  const credentials: [string, string] = ["AGENT_CREDENTIALS", `$HOME/Downloads/${credentialsFile}`];
  const env: [string, string][] =
    agentName === null
      ? [["VAULT", vault], ["SIGNER_URL", signerUrl], credentials, ...envFor(options)]
      : [["AGENT_NAME", agentName], credentials, ...envFor(options).filter(([k]) => !ENS_SUPPLIED.has(k))];
  return ["claude mcp add guardrail \\", ...env.map(([k, v]) => `  -e ${k}=${v} \\`), `  -- npx -y ${MCP_PACKAGE}`].join("\n");
}

/** A read-only extension on its own, without the core (no vault, no trading). */
export function standaloneCommand(extension: ExtensionId): string {
  return `claude mcp add guardrail-${extension} -- npx -y ${MCP_PACKAGE} ${extension}`;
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
