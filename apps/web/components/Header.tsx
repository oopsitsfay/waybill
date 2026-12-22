"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { REPO } from "@/lib/config";

export default function Header() {
  const path = usePathname();
  const merchant = path.startsWith("/dashboard") || path.startsWith("/invoices") || path.startsWith("/payouts");
  return (
    <header className="top">
      <Link href="/" className="brand" aria-label="Waxbill home">
        <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
          <path d="M17 1l4 3 5-1 2 5 5 2-1 5 1 4-3 4 0 5-5 1-3 4-5-1-5 1-3-4-5-1 0-5-3-4 1-4-1-5 5-2 2-5 5 1z" fill="#0b5d4b" />
          <path d="M9.5 12l3.5 10.5 4-8 4 8L24.5 12" fill="none" stroke="#fbfcfb" strokeWidth="2.4" strokeLinecap="square" />
        </svg>
        Waxbill
      </Link>
      <nav aria-label="Main">
        <a href={REPO}>GitHub</a>
        {merchant ? <Link href="/dashboard">Dashboard</Link> : <Link href="/login">Sign in</Link>}
      </nav>
    </header>
  );
}
