import { shortAddress } from "@/lib/short-address";
import type { VaultReading } from "@/lib/use-vault-states";
import { entryAddress, type WalletEntry } from "@/lib/wallet-entries";

interface Props {
  readonly entries: readonly WalletEntry[];
  readonly readingOf: (vault: string) => VaultReading;
  readonly selected: number;
  readonly onSelect: (index: number) => void;
}

/** Every agent wallet with balances and status; a row shows its card and opens its funds. */
export function WalletTable({ entries, readingOf, selected, onSelect }: Props) {
  return (
    <table className="wallet-table">
      <thead>
        <tr>
          <th>Agent</th>
          <th>HBAR</th>
          <th>USDC</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry, i) => (
          <WalletRow
            key={entry.key}
            entry={entry}
            reading={entry.kind === "vault" ? readingOf(entry.vault) : null}
            selected={i === selected}
            onSelect={() => onSelect(i)}
          />
        ))}
      </tbody>
    </table>
  );
}

function WalletRow({
  entry,
  reading,
  selected,
  onSelect,
}: {
  readonly entry: WalletEntry;
  readonly reading: VaultReading | null;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const address = entryAddress(entry);
  const balances = reading?.state?.balances;
  return (
    <tr
      className={selected ? "selected" : undefined}
      title={entry.kind === "vault" ? "Deposit or withdraw" : undefined}
      onClick={onSelect}
    >
      <td>
        <button type="button" className="link" aria-pressed={selected} title={address}>
          {shortAddress(address)}
        </button>
      </td>
      <td>{balances?.HBAR ?? "—"}</td>
      <td>{balances?.USDC ?? "—"}</td>
      <td>
        <Status reading={reading} />
      </td>
    </tr>
  );
}

function Status({ reading }: { readonly reading: VaultReading | null }) {
  if (reading === null) return <span className="muted">No policy</span>;
  if (reading.error !== null) return <span className="error">Unreadable</span>;
  if (reading.state === null) return <span className="muted">…</span>;
  if (reading.state.paused) return <span className="pill RED">Paused</span>;
  return <span>Active</span>;
}
