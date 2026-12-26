"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { REPO } from "@/lib/config";
import Seal from "./Seal";

export default function Header() {
  const path = usePathname();
  const merchant = ["/dashboard", "/invoices", "/payouts", "/assistant"].some((page) => path.startsWith(page));
  return (
    <header className="top">
      <Link href="/" className="brand" aria-label="Waxbill home">
        <Seal className="logo" />
        Waxbill
      </Link>
      <nav aria-label="Main">
        <a href={REPO}>GitHub</a>
        {merchant ? <Link href="/dashboard">Dashboard</Link> : <Link href="/login">Sign in</Link>}
      </nav>
    </header>
  );
}
