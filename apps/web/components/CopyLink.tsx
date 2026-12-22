"use client";

import { useState } from "react";

export default function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); }}>
      {copied ? "Copied" : "Copy pay link"}
    </button>
  );
}
