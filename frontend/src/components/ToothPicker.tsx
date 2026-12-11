import { Fragment, useRef, type PointerEvent } from "react";
import { sortToothCodes, TOOTH_ROWS, toothLabel } from "../fhir/oralExamHelpers";
import { RANGE_MARK } from "../fhir/toothNotation";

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

/** 永久歯の歯種コード(象限 1 右上 / 2 左上 / 3 左下 / 4 右下)。 */
function permanentTeeth(quadrant: number, positions: number[]): string[] {
  return positions.map((position) => `10${quadrant}${position}`);
}

/** まとめて選ぶ区切り。column は永久歯の行の列(右 8〜1 が 1〜8 列、9 列目は正中の余白、左 1〜8 が 10〜17 列)。 */
interface Block {
  key: string;
  label: string;
  title: string;
  teeth: string[];
  jaw?: "upper" | "lower";
  column?: string;
}

function jawBlocks(jaw: "upper" | "lower"): Block[] {
  const [right, left] = jaw === "upper" ? [1, 2] : [4, 3];
  const [rightName, leftName, jawName] = jaw === "upper" ? ["右上", "左上", "上顎"] : ["右下", "左下", "下顎"];
  return [
    {
      key: `${jaw}-right`,
      label: `7${RANGE_MARK}4`,
      title: `${rightName}7${RANGE_MARK}4`,
      teeth: permanentTeeth(right, [7, 6, 5, 4]),
      jaw,
      column: "2 / 6",
    },
    {
      key: `${jaw}-front`,
      label: `3${RANGE_MARK}3`,
      title: `${jawName}3${RANGE_MARK}3`,
      teeth: [...permanentTeeth(right, [3, 2, 1]), ...permanentTeeth(left, [1, 2, 3])],
      jaw,
      column: "6 / 13",
    },
    {
      key: `${jaw}-left`,
      label: `4${RANGE_MARK}7`,
      title: `${leftName}4${RANGE_MARK}7`,
      teeth: permanentTeeth(left, [4, 5, 6, 7]),
      jaw,
      column: "13 / 17",
    },
  ];
}

const UPPER_BLOCKS = jawBlocks("upper");
const LOWER_BLOCKS = jawBlocks("lower");
const FULL_ARCH = [1, 2, 3, 4, 5, 6, 7];
/** 横に縦並びで置く顎ごとの区切り(上顎・全顎・下顎。どれも 7−7)。 */
function archBlock(key: string, label: string, quadrants: number[]): Block {
  return {
    key,
    label,
    title: `${label}7${RANGE_MARK}7`,
    teeth: quadrants.flatMap((quadrant) => permanentTeeth(quadrant, FULL_ARCH)),
  };
}

const ARCH_BLOCKS = [
  archBlock("upper", "上顎", [1, 2]),
  archBlock("whole", "全顎", [1, 2, 3, 4]),
  archBlock("lower", "下顎", [4, 3]),
];

interface Drag {
  /** 押した歯が未選択なら足す、選択済みなら外す。なぞった歯にも同じ操作をする。 */
  add: boolean;
  selection: Set<string>;
  last: string;
}

/**
 * 歯を押して足し外しする選択部品。押したままなぞると、通った歯をまとめて足す(外す)。
 * 歯式と同じ並び(患者の右が左)で、正中と上下顎の境に線を引く。乳歯の行は永久歯の 5〜1 番の下にそろえる。
 * 上顎の上・下顎の下に 7−4・3−3・4−7 の区切り、横に上顎・全顎・下顎(7−7)を縦に並べて置く。区切りは歯のボタンと紛れないよう、
 * 枠の無い小さな字と、対象の歯の側に引いた範囲の線で表す。区切りの歯が全部選ばれていれば外し、そうでなければ足す。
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

  // 1 行目は上顎の区切り。上顎の行のあとに上下顎の境の線を 1 行挟み、最後の行が下顎の区切り。
  const shown = TOOTH_ROWS.filter((row) => showDeciduous || !row.deciduous);
  const firstLower = shown.findIndex((row) => !row.teeth[0].upper);
  const rows = shown.map((row, index) => ({
    row,
    gridRow: index + 2 + (firstLower >= 0 && index >= firstLower ? 1 : 0),
    occlusal: index === firstLower && index > 0,
    offset: row.deciduous ? (COLUMNS - row.teeth.length) / 2 : 0,
  }));
  const lowerBlockRow = rows[rows.length - 1].gridRow + 1;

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

  const allSelected = (teeth: string[]) => teeth.every((code) => selected.includes(code));

  function toggleBlock(teeth: string[]) {
    const next = allSelected(teeth)
      ? selected.filter((code) => !teeth.includes(code))
      : [...new Set([...selected, ...teeth])];
    onChange(sortToothCodes(next));
  }

  function blockButton(block: Block, gridRow?: number) {
    const on = allSelected(block.teeth);
    const classes = ["tooth-picker__block"];
    if (block.jaw) classes.push(`tooth-picker__block--${block.jaw}`);
    if (on) classes.push("is-selected");
    return (
      <button
        key={block.key}
        type="button"
        className={classes.join(" ")}
        style={gridRow ? { gridRow, gridColumn: block.column } : undefined}
        aria-pressed={on}
        aria-label={block.title}
        title={block.title}
        onClick={() => toggleBlock(block.teeth)}
      >
        {block.label}
      </button>
    );
  }

  return (
    <div className="tooth-picker" role="group" aria-label="歯式" onPointerMove={handlePointerMove}>
      <div className="tooth-picker__grid">
        {UPPER_BLOCKS.map((block) => blockButton(block, 1))}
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
                  style={{ gridRow, gridColumn: offset + index + 1 + (def.right ? 0 : 1) }}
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
        {LOWER_BLOCKS.map((block) => blockButton(block, lowerBlockRow))}
      </div>
      <div className="tooth-picker__arches">{ARCH_BLOCKS.map((block) => blockButton(block))}</div>
    </div>
  );
}
