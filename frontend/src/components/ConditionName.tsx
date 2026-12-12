import { ToothNotation } from "./ToothNotation";

/** 病名の表示。歯の部位があれば病名の前に歯式を置く。 */
export function ConditionName({ summary }: { summary: { name: string; teeth: string[] } }) {
  if (!summary.teeth.length) return <>{summary.name}</>;
  return (
    <span className="condition-name">
      <ToothNotation codes={summary.teeth} />
      <span>{summary.name}</span>
    </span>
  );
}
