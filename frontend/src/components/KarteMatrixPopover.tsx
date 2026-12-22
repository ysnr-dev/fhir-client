import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { KarteDayGroup, KarteTimelineItem } from "../fhir/karteTimeline";
import { useEscapeClose } from "../hooks/useEscapeClose";
import type { KarteDetailTarget } from "../karteUrl";
import { KarteTimeline } from "./KarteTimeline";
import type { RadiotherapyRecordKind } from "./TreatmentRecordModal";

// マトリックスビューのセルから開く吹き出し。そのセルのカードをタイムラインと同じ見た目・操作で出す
// (KarteTimeline をそのまま使う)。表は縦横に送る入れ物の中にあるので、body 直下へ出してセルの位置に
// 画面座標で重ねる。位置は開いた時点で決めるので、外側を送ったら閉じる。

/** 吹き出しとセルの間隔(px)。 */
const POPOVER_GAP = 6;
/** 画面の端との間隔(px)。 */
const VIEWPORT_MARGIN = 8;

interface KarteMatrixPopoverProps {
  /** 開いたセル(位置の基準)。外側クリックの判定から除く。 */
  anchor: HTMLElement;
  /** そのセルのカード(カードの載る診療日ごと)。 */
  groups: KarteDayGroup[];
  problemsById: Map<string, fhir4.Condition>;
  onEdit: (item: KarteTimelineItem) => void;
  onDo: (item: KarteTimelineItem) => void;
  onOpenDetail: (target: KarteDetailTarget) => void;
  onOpenRadiotherapyRecord: (kind: RadiotherapyRecordKind, srId: string) => void;
  onDeleted: (item: KarteTimelineItem) => void;
  onClose: () => void;
}

export function KarteMatrixPopover({
  anchor,
  groups,
  problemsById,
  onEdit,
  onDo,
  onOpenDetail,
  onOpenRadiotherapyRecord,
  onDeleted,
  onClose,
}: KarteMatrixPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<CSSProperties>({ visibility: "hidden" });
  useEscapeClose(onClose);
  const cardCount = groups.reduce((sum, group) => sum + group.items.length, 0);

  useEffect(() => {
    function inside(target: EventTarget | null): boolean {
      return target instanceof Node && Boolean(popoverRef.current?.contains(target));
    }
    function handlePointerDown(event: MouseEvent) {
      if (inside(event.target) || (event.target instanceof Node && anchor.contains(event.target))) return;
      onClose();
    }
    // 吹き出しの中(カードの一覧)を送るのは閉じない。
    function handleScroll(event: Event) {
      if (!inside(event.target)) onClose();
    }
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  // セルの下に出す。下に収まらなければ上に、どちらにも収まらなければ広い側に高さを詰めて出す。
  // 右にはみ出すなら画面の右端に寄せる。カードが増減したら(削除など)置き直す。
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;
    const cell = anchor.getBoundingClientRect();
    const size = popover.getBoundingClientRect();
    const below = window.innerHeight - cell.bottom - POPOVER_GAP - VIEWPORT_MARGIN;
    const above = cell.top - POPOVER_GAP - VIEWPORT_MARGIN;
    const placeBelow = size.height <= below || below >= above;
    const maxHeight = Math.max(120, placeBelow ? below : above);
    const height = Math.min(size.height, maxHeight);
    const top = placeBelow ? cell.bottom + POPOVER_GAP : cell.top - POPOVER_GAP - height;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(cell.left, window.innerWidth - size.width - VIEWPORT_MARGIN),
    );
    setPosition({ top, left, maxHeight });
  }, [anchor, cardCount]);

  return createPortal(
    <div ref={popoverRef} className="karte-matrix-popover" style={position} role="dialog" aria-label="カルテ">
      <KarteTimeline
        groups={groups}
        isLoading={false}
        hasMore={false}
        isFetchingMore={false}
        // 追加読み込みをしないので、再判定のトリガーも要らない。
        loadToken="matrix"
        onLoadMore={() => {}}
        onEdit={onEdit}
        onDo={onDo}
        onOpenDetail={onOpenDetail}
        onOpenRadiotherapyRecord={onOpenRadiotherapyRecord}
        onDeleted={onDeleted}
        containerRef={containerRef}
        problemsById={problemsById}
        selectedProblemIds={null}
        highlightKey={null}
        menuEscapesClipping
      />
    </div>,
    document.body,
  );
}
