import { WalletGate } from "@/components/wallet-gate";

export default function Page() {
  return (
    <main
      style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh" }}
    >
      <WalletGate />
    </main>
  );
}
