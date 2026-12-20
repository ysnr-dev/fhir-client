import type { DrugGroup, DrugGroupEntry } from "../api/masterClient";
import { drugGroupEntriesByKind } from "../fhir/drugGroupHelpers";

/** 薬剤群の構成・除外。1 件を 1 つのチップにし、分類にはコードを添える。 */
export function DrugGroupEntryChips({ group }: { group: Pick<DrugGroup, "members" | "excludes"> }) {
  return (
    <>
      <Chips entries={group.members} />
      {group.excludes.length > 0 && (
        <div className="drug-group__excluded">
          <span className="drug-group__excluded-label">除外</span>
          <Chips entries={group.excludes} />
        </div>
      )}
    </>
  );
}

function Chips({ entries }: { entries: DrugGroupEntry[] }) {
  return (
    <>
      {drugGroupEntriesByKind(entries).map((entry) => (
        <span key={entry.code} className={`drug-group__chip drug-group__chip--${entry.kind}`}>
          {entry.name}
          {entry.kind === "class" && <span className="drug-group__chip-code">{entry.code}</span>}
        </span>
      ))}
    </>
  );
}
