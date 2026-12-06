import { Montserrat } from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";

const montserrat = Montserrat({ subsets: ["latin"], variable: "--font-montserrat" });

export const metadata = {
  title: "Carnival Security",
  description:
    "Guardrails for AI agents that trade on Hedera: on-chain limits in a vault you own, risk checks before every swap, a threshold key and an ENS name.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={montserrat.variable}>
      <body>{children}</body>
    </html>
  );
}
