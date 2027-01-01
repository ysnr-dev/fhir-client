import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useCardExpanded } from "../karteCardExpansion";
import { foldAtLine, type Fold, type LineBox } from "../lib/foldLines";

// 上限を少し超えるだけなら畳まない(「続き表示」のボタンの分で、畳んでもほとんど低くならない)。
const FOLD_SLACK_PX = 40;

// カードの本文。1 件の高さが伸びすぎないよう、上限を超えるものだけ行の切れ目で折りたたむ。
export function KarteCollapsibleBody({
  cardKey,
  maxHeight,
  children,
}: {
  /** カードの開閉を覚えるキー(karteItemKey)。 */
  cardKey: string;
  maxHeight: number;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useCardExpanded(cardKey);
  const [fold, setFold] = useState<Fold | null>(null);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = () => {
      const next =
        content.offsetHeight > maxHeight + FOLD_SLACK_PX ? foldAtLine(lineBoxes(content), maxHeight) : null;
      setFold((current) =>
        current?.height === next?.height && current?.hiddenLines === next?.hiddenLines ? current : next,
      );
    };
    measure();
    // 画像の読み込みや折り返しで高さが後から変わる。
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [maxHeight]);

  return (
    <>
      <div className="karte-card__body" style={fold && !expanded ? { maxHeight: fold.height } : undefined}>
        <div ref={contentRef}>{children}</div>
      </div>
      {fold && (
        <button
          type="button"
          className="karte-card__toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "折りたたむ" : `続き表示(あと ${fold.hiddenLines} 行)`}
        </button>
      )}
    </>
  );
}

// 本文に描かれている文字と画像の箱。位置は本文の上端から測る。
function lineBoxes(content: HTMLElement): LineBox[] {
  const origin = content.getBoundingClientRect().top;
  const boxes: LineBox[] = [];
  const add = (rect: DOMRect) => {
    if (rect.height > 0) boxes.push({ top: rect.top - origin, bottom: rect.bottom - origin });
  };
  const range = document.createRange();
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) add(rect);
  }
  for (const image of content.querySelectorAll("img")) add(image.getBoundingClientRect());
  return boxes;
}
