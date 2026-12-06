import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { usePatient, usePatientImmunizations, useSelfOrganization } from "../api/queries";
import { ErrorBanner } from "../components/ErrorBanner";
import {
  immunizationDay,
  immunizationOccurredLabel,
  originLabel,
} from "../fhir/immunizationHelpers";
import { displayKana, displayName, genderLabel, patientNumberOf } from "../fhir/patientHelpers";
import { dateTimeLabel, nowFhirDateTime } from "../lib/dates";
import { usePrintPageTheme } from "../theme";

// 患者 1 人の予防接種の記録を紙に出す別タブ(docs/immunization-design.md §5.3)。接種済みの記録を
// 接種日の古い順に並べる。転記は出所を添え、未接種は載せない。紙面の体裁は外注検査依頼書と同じ。

export function ImmunizationRecordPrintPage() {
  const { patientId } = useParams();

  // 紙面は白地に印字するので、このタブだけライトで描く。
  usePrintPageTheme();

  const { organization: self } = useSelfOrganization();
  const patient = usePatient(patientId);
  const person = patient.data?.data;
  const history = usePatientImmunizations(patientId);
  const records = useMemo(
    () =>
      (history.data?.items ?? [])
        .filter((record) => record.status === "completed")
        .sort((a, b) => immunizationDay(a).localeCompare(immunizationDay(b))),
    [history.data],
  );
  // 印刷日時は開いた時点で固定する。
  const printedAt = useMemo(() => dateTimeLabel(nowFhirDateTime()), []);
  const pending = patient.isPending || history.isPending;
  // 患者の記録を出す紙なので、読み切れていないときは印刷させない。
  const incomplete = Boolean(history.data?.truncated);

  return (
    <div className="lab-outsource-slip">
      <style>{"@page { size: A4 portrait; margin: 12mm; }"}</style>
      <div className="karte-print__toolbar">
        <button type="button" disabled={pending || incomplete || records.length === 0} onClick={() => window.print()}>
          印刷
        </button>
        {pending && <span>読み込み中...</span>}
        {incomplete && <span>記録が多く読み切れないため印刷できません</span>}
      </div>
      <ErrorBanner error={patient.error} />
      <ErrorBanner error={history.error} />

      <div className="lab-outsource-slip__page">
        <h1 className="lab-outsource-slip__title">予防接種記録</h1>
        <dl className="lab-outsource-slip__info">
          <dt>患者番号</dt>
          <dd>{(person && patientNumberOf(person)) || "-"}</dd>
          <dt>氏名</dt>
          <dd>
            {person ? displayName(person) : "-"}
            {person && displayKana(person) && (
              <span className="lab-outsource-slip__kana">{displayKana(person)}</span>
            )}
          </dd>
          <dt>生年月日</dt>
          <dd>{person?.birthDate ?? "-"}</dd>
          <dt>性別</dt>
          <dd>{person ? genderLabel(person.gender) : "-"}</dd>
          <dt>施設</dt>
          <dd>{self?.name ?? "-"}</dd>
        </dl>

        <table className="lab-outsource-slip__table">
          <thead>
            <tr>
              <th>接種日</th>
              <th>種類</th>
              <th>回数</th>
              <th>製品</th>
              <th>製造販売業者</th>
              <th>ロット番号</th>
              <th>部位・経路・量</th>
              <th>接種者</th>
            </tr>
          </thead>
          <tbody>
            {records.map((record) => (
              <tr key={record.id}>
                <td>{immunizationOccurredLabel(record)}</td>
                <td>{record.typeName}</td>
                <td>{record.doseNumber ?? ""}</td>
                <td>{record.productName}</td>
                <td>{record.manufacturer}</td>
                <td>{record.lotNumber}</td>
                <td>
                  {[record.siteName, record.routeName, record.doseMl ? `${record.doseMl} mL` : ""]
                    .filter(Boolean)
                    .join(" ")}
                </td>
                <td>
                  {record.transcribed
                    ? `転記${originLabel(record.origin) ? `(${originLabel(record.origin)})` : ""}`
                    : (record.performer?.display ?? "")}
                </td>
              </tr>
            ))}
            {records.length === 0 && !pending && (
              <tr>
                <td colSpan={8} className="lab-outsource-slip__empty">
                  接種の記録はありません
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
