import { useMemo, useState } from "react";
import { useRadPerformRecords } from "../api/queries";
import {
  doseFieldsIn,
  doseTotals,
  doseValueLabel,
  expectsDose,
  hasDose,
} from "../fhir/radDoseHelpers";
import type { RadPerformRecord } from "../fhir/radDoseHelpers";
import { entryModalityName, orderEntries } from "../fhir/radOrderHelpers";
import { dateTimeLabel } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { StatCell, StatSection, StatTile, StatTiles } from "./StatSummary";
import { TruncatedNotice } from "./TruncatedNotice";
import { LoadingSpinner } from "./LoadingSpinner";

// 患者ごとの被曝線量の履歴(docs/rad-result-design.md §8.1)。線量を記録する検査(CT・血管撮影・
// 透視・核医学)の実施を新しい順に並べ、期間の合計を出す。線量の欄が出るのに未入力の実施も
// 並べる(記録の抜けが見えるように)。

// CTDIvol は 1 回の撮影の強さで、足しても意味を持たないので合計に出さない。
const NOT_SUMMED = new Set(["ctdivol"]);

/** 撮影内容をモダリティごとにまとめる(選んだ順のまま)。 */
function itemGroups(record: RadPerformRecord): { modality: string; names: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const entry of orderEntries(record.items)) {
    const modality = entryModalityName(entry);
    groups.set(modality, [...(groups.get(modality) ?? []), entry.item.name]);
  }
  return [...groups].map(([modality, names]) => ({ modality, names }));
}

interface Props {
  patientId: string;
}

export function KarteRadDoseTab({ patientId }: Props) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = useRadPerformRecords({ from, to, patientId });

  const records = useMemo(
    () => (query.data?.records ?? []).filter((record) => hasDose(record) || expectsDose(record)),
    [query.data],
  );
  const fields = useMemo(() => doseFieldsIn(records), [records]);
  const totals = useMemo(() => doseTotals(records), [records]);
  const recorded = records.filter(hasDose).length;

  return (
    <div className="karte-tabpanel">
      <div className="patient-search-form">
        <label>
          開始日
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          終了日
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      <ErrorBanner error={query.error} />
      <TruncatedNotice show={query.data?.truncated} />

      {query.isLoading ? (
        <LoadingSpinner />
      ) : (
        <>
          <StatTiles>
            <StatTile label="検査" value={records.length} unit="回" sub={`線量の記録 ${recorded} 回`} />
            {fields
              .filter((field) => !NOT_SUMMED.has(field.key))
              .map((field) => (
                <StatTile
                  key={field.key}
                  label={`${field.display} 合計`}
                  value={doseValueLabel(totals[field.key])}
                  unit={field.unit}
                />
              ))}
          </StatTiles>
          <StatSection>
            <table className="lab-worklist stat-table stat-table--ruled">
              <thead>
                <tr>
                  <th>実施日時</th>
                  <th>撮影内容</th>
                  <th>撮影室</th>
                  {fields.map((field, index) => (
                    <th
                      key={field.key}
                      className={index === 0 ? "stat-table__num stat-table__group-start" : "stat-table__num"}
                    >
                      {`${field.display}(${field.unit})`}
                    </th>
                  ))}
                  <th className="stat-table__group-start">造影剤</th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => (
                  <tr key={record.id}>
                    <td>{dateTimeLabel(record.performedAt)}</td>
                    <td>
                      {itemGroups(record).map((group) => (
                        <div key={group.modality}>
                          {group.modality && <div>{group.modality}</div>}
                          {group.names.map((name, index) => (
                            <div key={index}>{name}</div>
                          ))}
                        </div>
                      ))}
                      {record.items.length === 0 && "-"}
                    </td>
                    <td>{record.locationName || "-"}</td>
                    {fields.map((field, index) => (
                      <StatCell
                        key={field.key}
                        groupStart={index === 0}
                        value={doseValueLabel(record.doses[field.key])}
                      />
                    ))}
                    <td className="stat-table__group-start stat-table__text">{record.contrasts.join("、") || "-"}</td>
                  </tr>
                ))}
                {records.length === 0 && (
                  <tr>
                    <td colSpan={4 + fields.length} className="master-search__empty">
                      線量を記録する検査の実施はありません
                    </td>
                  </tr>
                )}
              </tbody>
              {records.length > 0 && fields.length > 0 && (
                <tfoot>
                  <tr>
                    <th colSpan={3}>合計</th>
                    {fields.map((field, index) => (
                      <StatCell
                        key={field.key}
                        groupStart={index === 0}
                        strong
                        value={NOT_SUMMED.has(field.key) ? "" : doseValueLabel(totals[field.key])}
                      />
                    ))}
                    <td className="stat-table__group-start"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </StatSection>
        </>
      )}
    </div>
  );
}
