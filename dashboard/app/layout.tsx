import type { ReactNode } from "react";

export const metadata = { title: "HACKATON WITH LORENZO" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{ margin: 0, background: "#fff", color: "#000", fontFamily: "system-ui, sans-serif" }}
      >
        {children}
      </body>
    </html>
  );
}
