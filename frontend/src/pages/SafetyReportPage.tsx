import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useFacilitySettings, useSafetyReportCandidates, useSafetyReports } from "../api/queries";
import { questionnaireResponsePdfUrl, useRegisteredLayoutCanonicals } from "../api/reportsClient";
import { DateInput } from "../components/DateInput";
import { ErrorBanner } from "../components/ErrorBanner";
import { PatientKana } from "../components/PatientRowCells";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { cancerRegistryCsv } from "../fhir/cancerRegistryHelpers";
import { calculateAge, displayName, genderLabel, patientNumberOf } from "../fhir/patientHelpers";
import { containedPractitionerName } from "../fhir/questionnaireResponseHelpers";
import {
  DEFAULT_SAFETY_REPORT,
  SAFETY_REPORT_FORM_LABELS,
  SAFETY_REPORT_SERIOUS_GRADE,
  SAFETY_REPORT_SOURCE_LABELS,
  SAFETY_REPORT_STATE_LABELS,
  defaultSafetyReportFrom,
  safetyReportCandidates,
  safetyReportRows,
  safetyReportTemplateUrl,
  type SafetyReportRow,
  type SafetyReportState,
} from "../fhir/safetyReportHelpers";
import { formatKarteDetail, formatKarteOpen, KARTE_DETAIL_PARAM, KARTE_OPEN_PARAM } from "../karteUrl";
import { csvBlob } from "../lib/csv";
import { today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import { useReturnLinkState } from "../returnTo";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 医薬品・医療機器の安全性情報報告(docs/safety-report-design.md §4)と予防接種後の副反応疑い報告(docs/immunization-design.md §6)。
// 報告の候補(有害事象の記録・薬剤アレルギー・輸血副作用・不具合で取り出した植込み機器)を発現日の期間で並べ、報告書のテンプレートの回答(候補の記録を指す)で報告の状況を出す。行の「報告」からカルテの右ペインで
// 報告書を書き始める。記録を持たない副作用の報告書(カルテのテンプレート登録から書いたもの)も行に出す。

interface Filters {
  grade: "serious" | "";
  state: "" | SafetyReportState;
}

const emptyFilters: Filters = { grade: "serious", state: "" };

export function SafetyReportPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const todayValue = today();
  const from = searchParams.get("from") || defaultSafetyReportFrom(todayValue);
  const to = searchParams.get("to") || todayValue;
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const returnLinkState = useReturnLinkState();

  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  const facility = useFacilitySettings();
  const settings = facility.data?.safety_report ?? DEFAULT_SAFETY_REPORT;
  const candidates = useSafetyReportCandidates(from, to);
  const drugReports = useSafetyReports(settings.template);
  const vaccineReports = useSafetyReports(settings.vaccine_template);
  const deviceReports = useSafetyReports(settings.device_template);
  const reports = {
    isLoading: drugReports.isLoading || vaccineReports.isLoading || deviceReports.isLoading,
    error: drugReports.error ?? vaccineReports.error ?? deviceReports.error,
    truncated: Boolean(drugReports.data?.truncated || vaccineReports.data?.truncated || deviceReports.data?.truncated),
  };
  const responses = useMemo(
    () => [
      ...(drugReports.data?.responses ?? []),
      ...(vaccineReports.data?.responses ?? []),
      ...(deviceReports.data?.responses ?? []),
    ],
    [drugReports.data, vaccineReports.data, deviceReports.data],
  );

  const rows = useMemo(
    () =>
      safetyReportRows(
        candidates.data ? safetyReportCandidates(candidates.data) : [],
        responses,
        from,
        to,
        settings,
      ),
    [candidates.data, responses, from, to, settings],
  );
  // 重篤の目安の絞り込みは報告書の無い候補だけに掛ける(書き始めた報告は重篤の目安に関わらず出す)。
  const visible = rows.filter(
    (row) =>
      (!filters.state || row.state === filters.state) &&
      (filters.grade !== "serious" || row.response || !row.candidate || row.candidate.serious),
  );
  const doneCount = visible.filter((row) => row.state === "done").length;
  // 帳票レイアウトが登録されたテンプレートの回答は、行から様式の PDF を開ける。
  const pdfCanonicals = useRegisteredLayoutCanonicals(rows.flatMap((row) => row.response?.questionnaire ?? []));
  const loading = candidates.isLoading || reports.isLoading || facility.isLoading;

  function patientOf(id: string): fhir4.Patient | undefined {
    return (
      candidates.data?.patients.get(id) ??
      drugReports.data?.patients.get(id) ??
      vaccineReports.data?.patients.get(id) ??
      deviceReports.data?.patients.get(id)
    );
  }

  function setRange(key: "from" | "to", value: string) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearchParams(params);
  }

  function exportCsv() {
    // 様式ごとに項目が違うので、報告済の回答を様式で分けて出す。
    const forms = [
      { form: "drug", questionnaires: drugReports.data?.questionnaires ?? [], name: "safety-reports" },
      { form: "vaccine", questionnaires: vaccineReports.data?.questionnaires ?? [], name: "vaccine-reports" },
      { form: "device", questionnaires: deviceReports.data?.questionnaires ?? [], name: "device-reports" },
    ] as const;
    for (const { form, questionnaires, name } of forms) {
      const done = visible
        .filter((row) => row.form === form && row.state === "done" && row.response)
        .map((row) => row.response as fhir4.QuestionnaireResponse);
      if (done.length === 0) continue;
      const { header, rows: body } = cancerRegistryCsv(questionnaires, done);
      downloadBlob(csvBlob(header, body), `${name}-${from}-${to}.csv`);
    }
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>安全性情報報告</h1>
        <div className="page__header-actions">
          <button type="button" onClick={exportCsv} disabled={doneCount === 0}>
            CSV
          </button>
        </div>
      </div>

      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          発現日
          <span className="cancer-registry__range">
            <DateInput type="date" value={from} onChange={(e) => setRange("from", e.target.value)} />
            〜
            <DateInput type="date" aria-label="発現日の終わり" value={to} onChange={(e) => setRange("to", e.target.value)} />
          </span>
        </label>
        <label>
          重症度
          <select value={filters.grade} onChange={(e) => setFilters({ ...filters, grade: e.target.value as Filters["grade"] })}>
            <option value="serious">Grade {SAFETY_REPORT_SERIOUS_GRADE} 以上・重篤度 高</option>
            <option value="">すべて</option>
          </select>
        </label>
        <label>
          状態
          <select
            value={filters.state}
            onChange={(e) => setFilters({ ...filters, state: e.target.value as Filters["state"] })}
          >
            <option value="">すべて</option>
            {(Object.keys(SAFETY_REPORT_STATE_LABELS) as SafetyReportState[]).map((state) => (
              <option key={state} value={state}>
                {SAFETY_REPORT_STATE_LABELS[state]}
              </option>
            ))}
          </select>
        </label>
        <div className="patient-search-form__actions">
          <button type="button" onClick={() => setFilters(emptyFilters)}>
            クリア
          </button>
        </div>
      </form>

      <ErrorBanner error={candidates.error} />
      <ErrorBanner error={reports.error} />
      <ErrorBanner error={facility.error} />
      <TruncatedNotice show={candidates.data?.truncated || reports.truncated} />

      {loading ? (
        <LoadingSpinner />
      ) : (
        <>
          <div className="lab-worklist-wrap sticky-table-wrap">
            <table className="lab-worklist sticky-table">
              <thead>
                <tr>
                  <th className="lab-worklist__compact">患者番号</th>
                  <th>患者</th>
                  <th className="lab-worklist__compact">性別</th>
                  <th className="lab-worklist__compact">年齢</th>
                  <th className="lab-worklist__compact">発現日</th>
                  <th className="lab-worklist__compact">区分</th>
                  <th>副作用・不具合</th>
                  <th className="lab-worklist__compact">Grade</th>
                  <th>原因</th>
                  <th className="lab-worklist__compact">回復日</th>
                  <th className="lab-worklist__compact">重篤性</th>
                  <th className="lab-worklist__compact">報告</th>
                  <th className="lab-worklist__compact">報告日</th>
                  <th className="lab-worklist__compact">記入者</th>
                  <th className="lab-worklist__compact sticky-table__fix-actions"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const patient = patientOf(row.patientId);
                  return (
                    <tr key={row.key}>
                      <td className="lab-worklist__compact">{patient ? patientNumberOf(patient) : ""}</td>
                      <td>
                        {patient ? (
                          <>
                            <Link to={`/patients/${row.patientId}/karte`} state={returnLinkState}>
                              {displayName(patient)}
                            </Link>
                            <PatientKana patient={patient} />
                          </>
                        ) : (
                          row.patientId
                        )}
                      </td>
                      <td className="lab-worklist__compact">{patient ? genderLabel(patient.gender) : ""}</td>
                      <td className="lab-worklist__compact">
                        {patient?.birthDate ? calculateAge(patient.birthDate, new Date(`${todayValue}T00:00:00`)) : ""}
                      </td>
                      <td className="lab-worklist__compact">{row.onset || "-"}</td>
                      <td className="lab-worklist__compact">
                        {row.candidate
                          ? SAFETY_REPORT_SOURCE_LABELS[row.candidate.source]
                          : SAFETY_REPORT_FORM_LABELS[row.form]}
                      </td>
                      <td>{row.eventName}</td>
                      <td className="lab-worklist__compact">{row.grade ?? "-"}</td>
                      <td>{row.treatment}</td>
                      <td className="lab-worklist__compact">{row.candidate?.resolved ?? ""}</td>
                      <td className="lab-worklist__compact">{row.seriousness}</td>
                      <td className={`lab-worklist__compact admission-documents__cell--${row.state === "written" ? "draft" : row.state}`}>
                        {SAFETY_REPORT_STATE_LABELS[row.state]}
                      </td>
                      <td className="lab-worklist__compact">{row.reportedOn}</td>
                      <td className="lab-worklist__compact">
                        {row.response ? containedPractitionerName(row.response) : ""}
                      </td>
                      <td className="master-search__actions cancer-registry__actions sticky-table__fix-actions">
                        <Link className="button" to={reportHref(row, safetyReportTemplateUrl(settings, row.form))} state={returnLinkState}>
                          {row.state === "missing" ? "報告" : "開く"}
                        </Link>
                        {row.response?.id && pdfCanonicals.has(row.response.questionnaire ?? "") && (
                          <a className="button" href={questionnaireResponsePdfUrl(row.response.id)} target="_blank" rel="noopener">
                            PDF
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={15} className="master-search__empty">
                      {rows.length === 0 ? "報告の候補と報告書はありません。" : "絞り込みに一致する行がありません。"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="order-select__muted lab-worklist__count">
            {visible.length} 件 / 報告済 {doneCount} 件
          </p>
        </>
      )}
    </div>
  );
}

/** 行の操作の行き先。未報告ならカルテで報告書を書き始め、記入中・記入済・報告済はその回答の詳細を開く。 */
function reportHref(row: SafetyReportRow, templateUrl: string): string {
  const params = new URLSearchParams();
  if (row.response?.id) {
    params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "qr", id: row.response.id }));
  } else {
    const [type, id] = (row.candidate?.reference ?? "").split("/");
    params.set(
      KARTE_OPEN_PARAM,
      formatKarteOpen(
        type === "AllergyIntolerance"
          ? { kind: "allergy-template", allergyId: id ?? "", url: templateUrl }
          : type === "Procedure"
            ? { kind: "procedure-template", procedureId: id ?? "", url: templateUrl }
            : { kind: "observation-template", observationId: id ?? "", url: templateUrl },
      ),
    );
  }
  return `/patients/${row.patientId}/karte?${params.toString()}`;
}
