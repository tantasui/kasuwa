"use client";

import { useState } from "react";

/** A value people need to paste somewhere else, with a copy button beside it. */
export default function CopyText({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="copy-row">
      <code>{text}</code>
      <button
        type="button"
        className="btn pill-btn yellow small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          } catch {
            /* clipboard blocked: the text is selectable */
          }
        }}
      >
        {done ? "Copied" : label}
      </button>
    </span>
  );
}
