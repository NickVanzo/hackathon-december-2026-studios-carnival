"use client";

import { useState } from "react";

/** A command in a <pre>, with a button that copies it. */
export function CopyBlock({ text }: { readonly text: string }) {
  const [copied, setCopied] = useState(false);
  function copy(): void {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }
  return (
    <div className="copy-block">
      <pre>{text}</pre>
      <button type="button" className="secondary" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
