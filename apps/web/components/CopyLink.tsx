"use client";

import { useState } from "react";

export default function CopyLink({ url, label = "Copy pay link" }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); }}>
      {copied ? "Copied" : label}
    </button>
  );
}
