import { useState } from "react";
import hljs from "highlight.js/lib/core";
import json from "highlight.js/lib/languages/json";
import { CopyIcon } from "./icons/CopyIcon";

hljs.registerLanguage("json", json);

export function JsonBlock({ value }: { value: unknown }) {
  const [copyResult, setCopyResult] = useState<"copied" | "failed" | null>(null);
  const code = JSON.stringify(value, null, 2);
  const html = hljs.highlight(code, { language: "json" }).value;
  const copyLabel =
    copyResult === "copied" ? "コピーしました" : copyResult === "failed" ? "コピーに失敗しました" : "クリップボードにコピー";

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyResult("copied");
    } catch {
      setCopyResult("failed");
    }
  }

  return (
    <div className="json-block__frame">
      <pre className="json-block">
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
      <button
        type="button"
        className={`rp-card__icon-button json-block__copy${copyResult ? ` json-block__copy--${copyResult}` : ""}`}
        onClick={handleCopy}
        onBlur={() => setCopyResult(null)}
        title={copyLabel}
        aria-label={copyLabel}
      >
        <CopyIcon />
      </button>
    </div>
  );
}
