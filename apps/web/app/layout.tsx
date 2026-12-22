import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Invoice Vault", description: "Invoices you can check before you pay" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, colorScheme: "light dark" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <p className="testnet">Testnet. The money here isn&apos;t real.</p>
        <main>{children}</main>
      </body>
    </html>
  );
}
