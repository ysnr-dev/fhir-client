import { toothNotationGroups, toothNotationLabel } from "../fhir/toothNotation";

type Side = "right" | "left";
type Jaw = "upper" | "lower";

/**
 * 歯の部位を象限の線で表す(765┘ └12 7┐ ┌7)。上下の顎にまたがると十字の 2 段になる。
 * 横線は上顎の歯の下(上顎が無ければ下顎の歯の上)、縦線は正中の 1 本。
 */
export function ToothNotation({ codes }: { codes: string[] }) {
  const groups = toothNotationGroups(codes);
  const teeth = (jaw: Jaw, side: Side) => groups[`${jaw}${side === "right" ? "Right" : "Left"}`];
  const jaws = (["upper", "lower"] as const).filter((jaw) => teeth(jaw, "right").length + teeth(jaw, "left").length);
  const sides = (["right", "left"] as const).filter((side) => teeth("upper", side).length + teeth("lower", side).length);
  if (!jaws.length) return null;
  const label = toothNotationLabel(codes);

  return (
    <span
      className="tooth-notation"
      style={{ gridTemplateColumns: `repeat(${sides.length}, auto)` }}
      role="img"
      aria-label={label}
      title={label}
    >
      {jaws.flatMap((jaw) =>
        sides.map((side) => {
          const labels = teeth(jaw, side);
          const classes = ["tooth-notation__cell", `tooth-notation__cell--${side}`];
          if (labels.length) {
            if (jaw === "upper") classes.push("has-bottom");
            else if (!teeth("upper", side).length) classes.push("has-top");
            if (side === "right") classes.push("has-right");
            else if (!teeth(jaw, "right").length) classes.push("has-left");
          }
          return (
            <span key={`${jaw}-${side}`} className={classes.join(" ")}>
              {labels.map((text, index) =>
                text.endsWith("+") ? (
                  <span key={index}>
                    {text.slice(0, -1)}
                    <span className="tooth-notation__extra">+</span>
                  </span>
                ) : (
                  <span key={index}>{text}</span>
                ),
              )}
            </span>
          );
        }),
      )}
    </span>
  );
}
