import { Fragment, useRef, type PointerEvent } from "react";
import { sortToothCodes, TOOTH_ROWS, toothLabel } from "../fhir/oralExamHelpers";

const COLUMNS = 16;

/** 歯種コード → 歯式の行と行の中の位置。 */
const POSITIONS = new Map(
  TOOTH_ROWS.flatMap((row) => row.teeth.map((def, index) => [def.code, { row, index }] as const)),
);

/** 同じ行の 2 本の間の歯(両端を含む)。行が違えば行き先の歯だけ。 */
function teethBetween(from: string, to: string): string[] {
  const a = POSITIONS.get(from);
  const b = POSITIONS.get(to);
  if (!a || !b || a.row !== b.row) return [to];
  const [start, end] = a.index <= b.index ? [a.index, b.index] : [b.index, a.index];
  return a.row.teeth.slice(start, end + 1).map((def) => def.code);
}

interface Drag {
  /** 押した歯が未選択なら足す、選択済みなら外す。なぞった歯にも同じ操作をする。 */
  add: boolean;
  selection: Set<string>;
  last: string;
}

/**
 * 歯を押して足し外しする選択部品。押したままなぞると、通った歯をまとめて足す(外す)。
 * 歯式と同じ並び(患者の右が左)で、正中と上下顎の境に線を引く。乳歯の行は永久歯の 5〜1 番の下にそろえる。
 */
export function ToothPicker({
  selected,
  onChange,
  showDeciduous,
}: {
  selected: string[];
  onChange: (toothCodes: string[]) => void;
  showDeciduous: boolean;
}) {
  const dragRef = useRef<Drag | null>(null);

  // 上顎の行のあとに上下顎の境の線を 1 行挟む。
  const shown = TOOTH_ROWS.filter((row) => showDeciduous || !row.deciduous);
  const firstLower = shown.findIndex((row) => !row.teeth[0].upper);
  const rows = shown.map((row, index) => ({
    row,
    gridRow: index + 1 + (firstLower >= 0 && index >= firstLower ? 1 : 0),
    occlusal: index === firstLower && index > 0,
    offset: row.deciduous ? (COLUMNS - row.teeth.length) / 2 : 0,
  }));

  function paint(drag: Drag, codes: string[]) {
    for (const code of codes) {
      if (drag.add) drag.selection.add(code);
      else drag.selection.delete(code);
    }
    onChange(sortToothCodes([...drag.selection]));
  }

  function handlePointerDown(e: PointerEvent<HTMLButtonElement>, toothCode: string) {
    if (e.button !== 0) return;
    // フォーカス移動と文字選択を起こさない(クリックは発火する)。
    e.preventDefault();
    const selection = new Set(selected);
    const drag = { add: !selection.has(toothCode), selection, last: toothCode };
    dragRef.current = drag;
    paint(drag, [toothCode]);
    const end = () => {
      dragRef.current = null;
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  // タッチでは押した歯にポインタが捕捉されるので、指の下の歯は座標から引く。
  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-tooth]");
    const toothCode = target?.dataset.tooth;
    if (!toothCode || toothCode === drag.last) return;
    // 速く動かすと飛ばされる歯があるので、同じ行なら前の歯との間も埋める。
    paint(drag, teethBetween(drag.last, toothCode));
    drag.last = toothCode;
  }

  function toggle(toothCode: string) {
    const next = selected.includes(toothCode) ? selected.filter((c) => c !== toothCode) : [...selected, toothCode];
    onChange(sortToothCodes(next));
  }

  return (
    <div className="tooth-picker" role="group" aria-label="歯式" onPointerMove={handlePointerMove}>
      {rows.map(({ row, gridRow, occlusal, offset }) => (
        <Fragment key={row.key}>
          {occlusal && <div className="tooth-picker__occlusal" style={{ gridRow: gridRow - 1 }} />}
          {row.teeth.map((def, index) => {
            const on = selected.includes(def.code);
            const label = toothLabel(def.code);
            return (
              <button
                key={def.code}
                type="button"
                className={on ? "tooth-picker__tooth is-selected" : "tooth-picker__tooth"}
                style={{ gridRow, gridColumn: offset + index + 1 }}
                data-tooth={def.code}
                aria-pressed={on}
                aria-label={label}
                title={label}
                onPointerDown={(e) => handlePointerDown(e, def.code)}
                // ポインタの操作は pointerdown で済ませているので、キーボード(detail 0)の押下だけを扱う。
                onClick={(e) => e.detail === 0 && toggle(def.code)}
              >
                {def.label}
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
