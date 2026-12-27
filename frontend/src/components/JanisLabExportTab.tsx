import { useMemo, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useFacilitySettings, useJanisLabSource, useSelfDepartments } from "../api/queries";
import {
  DEFAULT_JANIS_SETTINGS,
  JANIS_DEPARTMENT_NAMES,
  janisFacilityCodeValid,
  janisFileContent,
  janisIdKeyValid,
  janisRows,
  type JanisRow,
} from "../fhir/janisLabHelpers";
import { displayName, patientNumberOf } from "../fhir/patientHelpers";
import { findSettingDisplay } from "../fhir/shared";
import { addMonths, today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import { useReturnLinkState } from "../returnTo";
import { DateInput } from "./DateInput";
import { ErrorBanner } from "./ErrorBanner";
import { PatientKana } from "./PatientRowCells";
import { StatTile, StatTiles } from "./StatSummary";
import { TruncatedNotice } from "./TruncatedNotice";
import { LoadingSpinner } from "./LoadingSpinner";

// JANIS 検査部門の提出ファイル(docs/janis-lab-export-design.md)。提出月の細菌検査結果を検体ごとに並べ、
// 出せる検体を 1 本の固定長テキストにする。出せない検体(中間報告・JANIS のコードでない材料など)は理由を出す。

type JanisState = "" | "out" | "excluded" | "warning";

const STATE_OPTIONS: [Exclude<JanisState, "">, string][] = [
  ["out", "出力"],
  ["excluded", "除外"],
  ["warning", "警告あり"],
];

function rowMatches(row: JanisRow, state: JanisState): boolean {
  if (state === "out") return row.result.record !== null;
  if (state === "excluded") return row.result.record === null;
  if (state === "warning") return row.result.record !== null && row.result.warnings.length > 0;
  return true;
}

export function JanisLabExportTab({
  searchParams,
  setParams,
}: {
  searchParams: URLSearchParams;
  setParams: (next: Record<string, string>, replace?: boolean) => void;
}) {
  // 提出は翌月 15 日までなので、既定は前月。
  const month = searchParams.get("month") || addMonths(today(), -1).slice(0, 7);
  const state = (searchParams.get("output") ?? "") as JanisState;
  const returnLinkState = useReturnLinkState();

  const facility = useFacilitySettings();
  const settings = facility.data?.janis ?? DEFAULT_JANIS_SETTINGS;
  const ready = janisFacilityCodeValid(settings.facility_code) && janisIdKeyValid(settings.id_key);
  const departments = useSelfDepartments();
  const source = useJanisLabSource(month, ready ? settings.id_key : "");

  const departmentsById = useMemo(
    () => new Map(departments.departments.flatMap((d) => (d.id ? [[d.id, d] as const] : []))),
    [departments.departments],
  );
  const rows = useMemo(
    () => (source.data ? janisRows(source.data, month, settings.facility_code, source.data.patientIds, departmentsById) : []),
    [source.data, month, settings.facility_code, departmentsById],
  );
  const visible = rows.filter((row) => rowMatches(row, state));
  const records = rows.flatMap((row) => row.result.record ?? []);
  const excluded = rows.length - records.length;
  const warned = rows.filter((row) => row.result.record !== null && row.result.warnings.length > 0).length;
  const truncated = Boolean(source.data?.truncated);
  const patients = source.data?.patients ?? new Map<string, fhir4.Patient>();

  function exportFile() {
    const blob = new Blob([janisFileContent(records)], { type: "text/plain" });
    downloadBlob(blob, `janis-kensa-${settings.facility_code}-${month.replace("-", "")}.txt`);
  }

  return (
    <>
      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          提出月
          <DateInput type="month" value={month} onChange={(e) => setParams({ month: e.target.value })} />
        </label>
        <label>
          状態
          <select value={state} onChange={(e) => setParams({ output: e.target.value })}>
            <option value="">すべて</option>
            {STATE_OPTIONS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="patient-search-form__actions">
          <button type="button" onClick={exportFile} disabled={!ready || truncated || records.length === 0}>
            出力
          </button>
        </div>
      </form>

      <ErrorBanner error={facility.error} />
      <ErrorBanner error={departments.error} />
      <ErrorBanner error={source.error} />
      {facility.data && !ready && (
        <p className="error-banner__line error-banner__line--error" role="status">
          医療機関コードと患者 ID の鍵が未設定です(<Link to="/facility-settings">施設設定</Link>の「JANIS 検査部門」)。
        </p>
      )}
      <TruncatedNotice show={truncated}>細菌検査結果を読み切れていないため、提出ファイルを出せません。</TruncatedNotice>

      {source.isLoading ? (
        <LoadingSpinner />
      ) : (
        <>
          <StatTiles>
            <StatTile label="検体" value={rows.length} unit="件" />
            <StatTile label="出力" value={records.length} unit="件" />
            <StatTile label="除外" value={excluded} unit="件" alert={excluded > 0} />
            <StatTile label="警告あり" value={warned} unit="件" />
          </StatTiles>
          <div className="lab-worklist-wrap sticky-table-wrap">
            <table className="lab-worklist sticky-table">
              <thead>
                <tr>
                  <th className="lab-worklist__compact">患者番号</th>
                  <th>患者</th>
                  <th className="lab-worklist__compact">提出日</th>
                  <th className="lab-worklist__compact">採取日</th>
                  <th className="lab-worklist__compact">入外</th>
                  <th className="lab-worklist__compact">診療科</th>
                  <th className="lab-worklist__compact">材料</th>
                  <th>分離菌</th>
                  <th className="lab-worklist__compact">感受性</th>
                  <th className="lab-worklist__compact">状態</th>
                  <th>内容</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const patient = patients.get(row.patientId);
                  const { values, result } = row;
                  const susceptibilities = values.isolates.reduce((n, isolate) => n + isolate.susceptibilities.length, 0);
                  return (
                    <tr key={row.report.id}>
                      <td className="lab-worklist__compact">{patient ? patientNumberOf(patient) : ""}</td>
                      <td>
                        {patient ? (
                          <>
                            <Link to={`/patients/${row.patientId}/karte?tab=micro`} state={returnLinkState}>
                              {displayName(patient)}
                            </Link>
                            <PatientKana patient={patient} />
                          </>
                        ) : (
                          row.patientId
                        )}
                      </td>
                      <td
                        className="lab-worklist__compact"
                        title={row.submittedFromCollection ? "受付の記録が無いため採取日" : undefined}
                      >
                        {row.submittedDate}
                        {row.submittedFromCollection && " *"}
                      </td>
                      <td className="lab-worklist__compact">{values.specimenDate}</td>
                      <td className="lab-worklist__compact">{values.setting ? findSettingDisplay(values.setting) : ""}</td>
                      <td className="lab-worklist__compact" title={values.departmentName || undefined}>
                        {row.departmentCode ? `${row.departmentCode} ${JANIS_DEPARTMENT_NAMES[row.departmentCode] ?? ""}` : ""}
                      </td>
                      <td className="lab-worklist__compact">
                        {values.specimenTypeCode} {values.specimenTypeName}
                      </td>
                      <td>
                        {values.isolates.length > 0
                          ? values.isolates.map((isolate) => isolate.organismName || isolate.organismCode).join("、")
                          : values.culture === "negative"
                            ? "陰性"
                            : ""}
                      </td>
                      <td className="lab-worklist__compact">{susceptibilities > 0 ? `${susceptibilities} 件` : ""}</td>
                      <td className={result.record ? "lab-worklist__compact" : "lab-worklist__compact line-drain__days--over"}>
                        {result.record ? "出力" : "除外"}
                      </td>
                      <td>
                        {[...result.errors, ...result.warnings].map((message) => (
                          <div key={message}>{message}</div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={11} className="master-search__empty">
                      {rows.length === 0 ? "提出月の細菌検査結果はありません。" : "絞り込みに一致する検体がありません。"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
