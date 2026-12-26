import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useEscapeClose } from "../hooks/useEscapeClose";
import { ChevronDownIcon } from "./icons/ChevronDownIcon";

// パネルの表示位置。下に開くと見切れる場合だけ上に開く
// (カルテのタイムラインのようにスクロール領域の中に置かれることがある)。
type Placement = "down" | "up";

// 直近のはみ出しを切る領域の左端。見つからなければビューポートの左端。
function clipLeft(element: HTMLElement): number {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflowX = getComputedStyle(node).overflowX;
    if (overflowX === "auto" || overflowX === "scroll" || overflowX === "hidden") {
      return node.getBoundingClientRect().left;
    }
  }
  return 0;
}

// 直近のスクロール領域の上下端。見つからなければビューポートを使う。
function clipBounds(element: HTMLElement): { top: number; bottom: number } {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") {
      const rect = node.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

export function RowMenu({
  label,
  children,
  escapesClipping = false,
  icon,
}: {
  label: string;
  children: ReactNode;
  /**
   * スクロール領域(overflow: auto)の中に置く場合に指定する。position: fixed に
   * 切り替えて領域の外にはみ出せるようにする。既定の absolute のままだと、
   * 領域の縁でメニューが切れてしまう。
   */
  escapesClipping?: boolean;
  /** 行の操作ではないメニューに使うアイコン。「⋮」の代わりに、メニューが開く印の山形を添えて出す。 */
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<Placement>("down");
  // 既定はトリガーの右端に揃えて左へ開く。左が足りない(トリガーが領域の左端にある)ときだけ右へ開く。
  const [alignStart, setAlignStart] = useState(false);
  // escapesClipping のときだけ使う、ビューポート基準の位置。
  const [fixedStyle, setFixedStyle] = useState<CSSProperties | undefined>(undefined);
  const ref = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<HTMLDivElement>(null);

  // 開いた直後に実寸で判定する(項目数はメニューごとに違う)。
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = ref.current;
    const items = itemsRef.current;
    if (!trigger || !items) return;
    const triggerRect = trigger.getBoundingClientRect();
    const height = items.offsetHeight + 4;
    // はみ出せるなら、収まるかどうかはビューポートで判定する。
    const bounds = escapesClipping ? { top: 0, bottom: window.innerHeight } : clipBounds(trigger);
    const fitsBelow = triggerRect.bottom + height <= bounds.bottom;
    const fitsAbove = triggerRect.top - height >= bounds.top;
    const next: Placement = !fitsBelow && fitsAbove ? "up" : "down";
    setPlacement(next);
    const left = escapesClipping ? 0 : clipLeft(trigger);
    const start = triggerRect.right - items.offsetWidth < left;
    setAlignStart(start);

    if (!escapesClipping) return;
    const horizontal: CSSProperties = start
      ? { left: triggerRect.left, right: "auto" }
      : // fixed の right はスクロールバーを除いた幅が基準なので、innerWidth ではなく clientWidth で測る。
        { right: document.documentElement.clientWidth - triggerRect.right };
    setFixedStyle(
      next === "down"
        ? { position: "fixed", top: triggerRect.bottom + 4, bottom: "auto", ...horizontal }
        : { position: "fixed", top: "auto", bottom: window.innerHeight - triggerRect.top + 4, ...horizontal },
    );
  }, [open, escapesClipping]);

  // ビューポート基準で置いているので、スクロールされると位置がずれる。追従させずに閉じる
  // (行の操作メニューは開いたまま画面を動かす使い方をしない)。capture で内側の
  // スクロール領域の分も拾う。
  useEffect(() => {
    if (!open || !escapesClipping) return;
    function close() {
      setOpen(false);
    }
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open, escapesClipping]);

  useEscapeClose(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  return (
    <div className="row-menu" ref={ref}>
      <button
        type="button"
        className={`row-menu__trigger${icon ? " row-menu__trigger--icon" : ""}`}
        aria-label={label}
        title={icon ? label : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {icon ? (
          <>
            {icon}
            <ChevronDownIcon />
          </>
        ) : (
          "⋮"
        )}
      </button>
      {open && (
        // 項目を押したら閉じる。Link は遷移で消えるが、削除は同じ行に留まるため必要。
        <div
          className={`row-menu__items${placement === "up" ? " row-menu__items--up" : ""}${
            alignStart ? " row-menu__items--start" : ""
          }${escapesClipping ? " row-menu__items--fixed" : ""}`}
          role="menu"
          ref={itemsRef}
          style={fixedStyle}
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      )}
    </div>
  );
}
