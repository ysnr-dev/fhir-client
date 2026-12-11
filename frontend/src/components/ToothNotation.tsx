import { Fragment } from "react";
import {
  RANGE_MARK,
  SEGMENT_SEPARATOR,
  toothNotationGroups,
  toothNotationLabel,
  type JawNotation,
  type ToothNotationSegment,
} from "../fhir/toothNotation";

type Column = "right" | "midline" | "left";

/** その顎のその列に横線を引くか。正中の列は、両側に字があって線をつなぐとき。 */
function lined(jaw: JawNotation, column: Column): boolean {
  if (column === "midline") return jaw.right.length > 0 && jaw.left.length > 0;
  return jaw[column].length > 0;
}

function Segments({ segments }: { segments: ToothNotationSegment[] }) {
  return segments.map((segment, segmentIndex) => (
    <Fragment key={segmentIndex}>
      {segmentIndex > 0 && <span className="tooth-notation__separator">{SEGMENT_SEPARATOR}</span>}
      {segment.map((text, index) => (
        <Tooth key={index} text={text} />
      ))}
    </Fragment>
  ));
}

/** 1 区切りの中の 1 本(または範囲)。正中をまたぐ範囲の「−」は正中の線に接するよう寄せる。 */
function Tooth({ text }: { text: string }) {
  if (text.endsWith("+")) {
    return (
      <span>
        {text.slice(0, -1)}
        <span className="tooth-notation__extra">+</span>
      </span>
    );
  }
  if (text.length > 1 && text.endsWith(RANGE_MARK)) {
    return (
      <span>
        {text.slice(0, -1)}
        <span className="tooth-notation__midline-mark">{RANGE_MARK}</span>
      </span>
    );
  }
  if (text.length > 1 && text.startsWith(RANGE_MARK)) {
    return (
      <span>
        <span className="tooth-notation__midline-mark">{RANGE_MARK}</span>
        {text.slice(1)}
      </span>
    );
  }
  return <span>{text}</span>;
}

/**
 * 歯の部位を象限の線で表す(765┘ └12 7┐ ┌7)。4 本以上続く歯は 7−4┘、正中をまたいで続く歯は 4−│−4。
 * 上下の顎にまたがると十字の 2 段になる。右・正中・左の 3 列で、正中の列が縦線。
 * 横線は上顎の段があればその下端に(下顎だけの列も同じ高さにそろえる)、下顎だけなら下顎の字の上に引く。
 */
export function ToothNotation({ codes }: { codes: string[] }) {
  const groups = toothNotationGroups(codes);
  const jaws = (["upper", "lower"] as const).filter((jaw) => groups[jaw].right.length + groups[jaw].left.length > 0);
  if (!jaws.length) return null;
  const label = toothNotationLabel(codes);
  const hasUpper = jaws.includes("upper");
  const hasLower = jaws.includes("lower");

  return (
    <span className="tooth-notation" role="img" aria-label={label} title={label}>
      {jaws.flatMap((jaw) => {
        const notation = groups[jaw];
        return (["right", "midline", "left"] as const).map((column) => {
          const classes = ["tooth-notation__cell", `tooth-notation__cell--${column}`];
          if (jaw === "upper") {
            if (lined(notation, column) || (hasLower && lined(groups.lower, column))) classes.push("has-bottom");
          } else if (!hasUpper && lined(notation, column)) {
            classes.push("has-top");
          }
          if (column === "midline") classes.push("is-line");
          else if (notation.crossing) classes.push("is-crossing");
          return (
            <span key={`${jaw}-${column}`} className={classes.join(" ")}>
              {column !== "midline" && <Segments segments={notation[column]} />}
            </span>
          );
        });
      })}
    </span>
  );
}
