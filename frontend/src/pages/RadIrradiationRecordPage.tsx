import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useRadPerformRecords, useSelfOrganization } from "../api/queries";
import { ErrorBanner } from "../components/ErrorBanner";
import { calculateAge, displayKana, displayName, genderLabel } from "../fhir/patientHelpers";
import { doseValueLabel, type RadPerformRecord } from "../fhir/radDoseHelpers";
import { DOSE_FIELD_LIST } from "../fhir/radResultHelpers";
import { clockTime, dateTimeLabel, nowFhirDateTime } from "../lib/dates";
import { usePrintPageTheme } from "../theme";

// 照射録を紙に出す別タブ(docs/rad-result-design.md §8.3)。実施日 1 日ぶんの実施を 1 回 1 行で並べる。
// 診療放射線技師法が求める項目(照射を受けた者の氏名・性別・年齢、照射の年月日、照射の方法、
// 指示した医師の氏名と指示の内容)を、オーダーと実施記録から組む。医師の署名は紙の欄に受ける。
// 紙面の体裁は外注検査依頼書(lab-outsource-slip)と同じ。

/** 照射の方法。撮影内容に、撮影室・線量・造影剤を添える。 */
function methodLines(record: RadPerformRecord): string[] {
  const doses = DOSE_FIELD_LIST.filter((field) => record.doses[field.key] != null).map(
    (field) => `${field.display} ${doseValueLabel(record.doses[field.key])}${field.unit}`,
  );
  return [
    record.itemLabels.join("、"),
    record.locationName,
    doses.join(" / "),
    record.contrasts.length > 0 ? `造影剤 ${record.contrasts.join("、")}` : "",
  ].filter(Boolean);
}

/** 指示の内容。依頼病名と検査目的・特別指示(撮影項目ごとに入れたものを重複なく)。 */
function instructionLines(record: RadPerformRecord): string[] {
  const lines = record.items.flatMap((item) => [item.reasonName, item.purpose, item.remarks]);
  return [...new Set(lines.map((line) => line.trim()).filter(Boolean))];
}

function patientAge(record: RadPerformRecord): string {
  const birthDate = record.patient?.birthDate;
  if (!birthDate || !record.performedAt) return "";
  const age = calculateAge(birthDate, new Date(record.performedAt));
  return age == null ? "" : `${age}歳`;
}

export function RadIrradiationRecordPage() {
  const [searchParams] = useSearchParams();
  const date = searchParams.get("date") ?? "";

  // 紙面は白地に印字するので、このタブだけライトで描く。
  usePrintPageTheme();

  const { organization: self } = useSelfOrganization();
  // 法定の記録なので、読み切れないときは欠けたまま出さずエラーにする。
  const query = useRadPerformRecords({ from: date, to: date, complete: true }, Boolean(date));
  // 紙は時刻の早い順に並べる。
  const records = useMemo(
    () => [...(query.data?.records ?? [])].sort((a, b) => a.performedAt.localeCompare(b.performedAt)),
    [query.data],
  );
  // 印刷日時は開いた時点で固定する。
  const printedAt = useMemo(() => dateTimeLabel(nowFhirDateTime()), []);

  return (
    <div className="lab-outsource-slip">
      <style>{"@page { size: A4 landscape; margin: 12mm; }"}</style>
      <div className="karte-print__toolbar">
        <button type="button" disabled={records.length === 0} onClick={() => window.print()}>
          印刷
        </button>
        {query.isPending && <span>読み込み中...</span>}
      </div>
      <ErrorBanner error={query.error} />

      <div className="lab-outsource-slip__page">
        <h1 className="lab-outsource-slip__title">照射録</h1>
        <dl className="lab-outsource-slip__info">
          <dt>施設</dt>
          <dd>{self?.name ?? "-"}</dd>
          <dt>照射年月日</dt>
          <dd>{date || "-"}</dd>
          <dt>件数</dt>
          <dd>{`${records.length} 件`}</dd>
        </dl>

        <table className="lab-outsource-slip__table">
          <thead>
            <tr>
              <th className="lab-outsource-slip__no">No.</th>
              <th>時刻</th>
              <th>患者番号</th>
              <th>氏名</th>
              <th>性別</th>
              <th>年齢</th>
              <th>照射の方法</th>
              <th>指示の内容</th>
              <th>指示医師</th>
              <th>実施者</th>
              <th className="rad-irradiation-record__sign">医師署名</th>
            </tr>
          </thead>
          <tbody>
            {records.map((record, index) => {
              const { patient } = record;
              return (
                <tr key={record.id}>
                  <td className="lab-outsource-slip__no">{index + 1}</td>
                  <td>{record.performedAt ? clockTime(record.performedAt) : ""}</td>
                  <td>{patient?.identifier?.[0]?.value ?? ""}</td>
                  <td>
                    {patient ? displayName(patient) : ""}
                    {patient && displayKana(patient) && (
                      <span className="lab-outsource-slip__kana">{displayKana(patient)}</span>
                    )}
                  </td>
                  <td>{patient ? genderLabel(patient.gender) : ""}</td>
                  <td>{patientAge(record)}</td>
                  <td>
                    {methodLines(record).map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                    {record.retakeReasonCode && <div>再撮影あり</div>}
                  </td>
                  <td>
                    {instructionLines(record).map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </td>
                  <td>
                    {record.requesterName}
                    {record.departmentName && (
                      <span className="lab-outsource-slip__kana">{record.departmentName}</span>
                    )}
                  </td>
                  <td>{record.performerName}</td>
                  <td className="rad-irradiation-record__sign"></td>
                </tr>
              );
            })}
            {records.length === 0 && !query.isPending && (
              <tr>
                <td colSpan={11} className="lab-outsource-slip__empty">
                  この日に実施した放射線検査はありません
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="lab-outsource-slip__footer">{`印刷 ${printedAt}`}</p>
      </div>
    </div>
  );
}
