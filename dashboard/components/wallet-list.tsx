import type { WalletSummary } from "@/lib/mpc-api";

export function WalletList({ wallets }: { readonly wallets: WalletSummary[] | null }) {
  if (wallets === null) {
    return <p>Loading wallets…</p>;
  }
  if (wallets.length === 0) {
    return <p>No agent wallets yet.</p>;
  }
  return (
    <table>
      <thead>
        <tr>
          <th>Wallet ID</th>
          <th>Address</th>
          <th>Created at</th>
        </tr>
      </thead>
      <tbody>
        {wallets.map((wallet) => (
          <tr key={wallet.walletId}>
            <td>{wallet.walletId}</td>
            <td>{wallet.address}</td>
            <td>{wallet.createdAt}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
