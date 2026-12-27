import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useDeleteNotifiableExclusion } from "../api/queries";
import { questionnaireResponsePdfUrl, useRegisteredLayoutCanonicals } from "../api/reportsClient";
import { DateInput } from "../components/DateInput";
import { ErrorBanner } from "../components/ErrorBanner";
import { NotifiableExclusionModal } from "../components/NotifiableExclusionModal";
import { PatientKana } from "../components/PatientRowCells";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { summarizeCondition } from "../fhir/conditionHelpers";
import {
  INFECTIOUS_REPORT_STATE_LABELS,
  deadlineLabel,
  defaultInfectiousReportFrom,
  isOverdueInfectiousReport,
  type InfectiousDiseaseReportRow,
  type InfectiousReportState,
  type NotifiableDiseaseClass,
} from "../fhir/infectiousDiseaseReportHelpers";
import {
  NOTIFIABLE_DETECTION_SOURCE_LABELS,
  type NotifiableDetection,
} from "../fhir/notifiableDetectionHelpers";
import { calculateAge, displayName, genderLabel, patientNumberOf } from "../fhir/patientHelpers";
import { containedPractitionerName } from "../fhir/questionnaireResponseHelpers";
import { useInfectiousDiseaseReportRows } from "../hooks/useInfectiousDiseaseReportRows";
import { formatKarteDetail, formatKarteOpen, KARTE_DETAIL_PARAM, KARTE_OPEN_PARAM } from "../karteUrl";
import { today } from "../lib/dates";
import { useReturnLinkState } from "../returnTo";
import { LoadingSpinner } from "../components/LoadingSpinner";

// 感染症の発生届(docs/infectious-disease-report-design.md §4)。届出対象の感染症(全数把握)に当たる病名を診断日
// (病名の開始日)の期間で、検査結果(分離菌・耐性菌・感染症の陽性)を採取日の期間で並べ、発生届のテンプレートの回答で
// 届出の状況と期限を出す。行の「届出」からカルテの右ペインで発生届を書き始め、届け出ないものは「対象外」にする。

type RowSource = "condition" | "detection";

interface Filters {
  state: "" | InfectiousReportState;
  diseaseClass: "" | NotifiableDiseaseClass;
  source: "" | RowSource;
  overdueOnly: boolean;
}

const emptyFilters: Filters = { state: "", diseaseClass: "", source: "", overdueOnly: false };
const CLASSES: NotifiableDiseaseClass[] = ["一類", "二類", "三類", "四類", "五類", "新型インフルエンザ等"];

export function InfectiousDiseaseReportPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const todayValue = today();
  const from = searchParams.get("from") || defaultInfectiousReportFrom(todayValue);
  const to = searchParams.get("to") || todayValue;
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [excludingKey, setExcludingKey] = useState<string | null>(null);
  const returnLinkState = useReturnLinkState();
  const removeExclusion = useDeleteNotifiableExclusion();

  useEffect(() => {
    document.body.classList.add("page-wide");
    return () => document.body.classList.remove("page-wide");
  }, []);

  const { rows, patients: patientsById, templateUrl, loading, errors, truncated } = useInfectiousDiseaseReportRows(
    from,
    to,
    todayValue,
  );
  const visible = rows.filter(
    (row) =>
      (!filters.state || row.state === filters.state) &&
      (!filters.diseaseClass || row.disease.class === filters.diseaseClass) &&
      (!filters.source || (filters.source === "condition" ? Boolean(row.condition) : row.detections.length > 0)) &&
      (!filters.overdueOnly || isOverdueInfectiousReport(row)),
  );
  const overdueCount = visible.filter(isOverdueInfectiousReport).length;
  // 帳票レイアウトが登録されたテンプレートの回答は、行から様式の PDF を開ける。
  const pdfCanonicals = useRegisteredLayoutCanonicals(rows.flatMap((row) => row.response?.questionnaire ?? []));
  const excluding = excludingKey ? rows.find((row) => row.key === excludingKey) : undefined;
  const excludingPatient = excluding ? patientsById.get(excluding.patientId) : undefined;

  function handleRestore(row: InfectiousDiseaseReportRow) {
    if (!row.exclusion || !window.confirm("対象外の判定を取り消しますか？")) return;
    removeExclusion.mutate(row.exclusion.id);
  }

  function setRange(key: "from" | "to", value: string) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearchParams(params);
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>感染症発生届</h1>
      </div>

      <form className="patient-search-form" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label>
          診断日・採取日
          <span className="cancer-registry__range">
            <DateInput type="date" value={from} onChange={(e) => setRange("from", e.target.value)} />
            〜
            <DateInput
              type="date"
              aria-label="診断日・採取日の終わり"
              value={to}
              onChange={(e) => setRange("to", e.target.value)}
            />
          </span>
        </label>
        <label>
          類型
          <select
            value={filters.diseaseClass}
            onChange={(e) => setFilters({ ...filters, diseaseClass: e.target.value as Filters["diseaseClass"] })}
          >
            <option value="">すべて</option>
            {CLASSES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label>
          検知元
          <select
            value={filters.source}
            onChange={(e) => setFilters({ ...filters, source: e.target.value as Filters["source"] })}
          >
            <option value="">すべて</option>
            <option value="condition">病名</option>
            <option value="detection">検査結果</option>
          </select>
        </label>
        <label>
          状態
          <select
            value={filters.state}
            onChange={(e) => setFilters({ ...filters, state: e.target.value as Filters["state"] })}
          >
            <option value="">すべて</option>
            {(Object.keys(INFECTIOUS_REPORT_STATE_LABELS) as InfectiousReportState[]).map((state) => (
              <option key={state} value={state}>
                {INFECTIOUS_REPORT_STATE_LABELS[state]}
              </option>
            ))}
          </select>
        </label>
        <label>
          期限
          <select
            value={filters.overdueOnly ? "overdue" : ""}
            onChange={(e) => setFilters({ ...filters, overdueOnly: e.target.value === "overdue" })}
          >
            <option value="">すべて</option>
            <option value="overdue">期限超過</option>
          </select>
        </label>
        <div className="patient-search-form__actions">
          <button type="button" onClick={() => setFilters(emptyFilters)}>
            クリア
          </button>
        </div>
      </form>

      {errors.map((error, index) => (
        <ErrorBanner key={index} error={error} />
      ))}
      <ErrorBanner error={removeExclusion.error} />
      <TruncatedNotice show={truncated} />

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
                  <th>病名・検査結果</th>
                  <th>届出対象の感染症</th>
                  <th className="lab-worklist__compact">類型</th>
                  <th className="lab-worklist__compact">診断日</th>
                  <th className="lab-worklist__compact">届出期限</th>
                  <th className="lab-worklist__compact">期限日</th>
                  <th className="lab-worklist__compact">届出</th>
                  <th className="lab-worklist__compact">届出日</th>
                  <th className="lab-worklist__compact">記入者</th>
                  <th className="lab-worklist__compact sticky-table__fix-actions"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const patient = patientsById.get(row.patientId);
                  const overdue = isOverdueInfectiousReport(row);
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
                      <td className="infectious-report__evidence">
                        {row.condition && <div>{summarizeCondition(row.condition).name}</div>}
                        {row.detections.map((detection) => (
                          <DetectionLine
                            key={detection.observationId}
                            detection={detection}
                            patientId={row.patientId}
                            linkState={returnLinkState}
                          />
                        ))}
                      </td>
                      <td>{row.disease.name}</td>
                      <td className="lab-worklist__compact">{row.disease.class}</td>
                      <td className="lab-worklist__compact">{row.diagnosisDate || "-"}</td>
                      <td className="lab-worklist__compact">{deadlineLabel(row.disease)}</td>
                      <td className={`lab-worklist__compact${overdue ? " admission-documents__overdue" : ""}`}>
                        {row.dueDate || "-"}
                      </td>
                      <td
                        className={`lab-worklist__compact admission-documents__cell--${row.state === "written" ? "draft" : row.state}${
                          overdue ? " admission-documents__cell--overdue" : ""
                        }`}
                        title={row.state === "excluded" ? exclusionTitle(row) : undefined}
                      >
                        {INFECTIOUS_REPORT_STATE_LABELS[row.state]}
                      </td>
                      <td className="lab-worklist__compact">{row.notifiedOn}</td>
                      <td className="lab-worklist__compact">
                        {row.response ? containedPractitionerName(row.response) : ""}
                      </td>
                      <td className="master-search__actions cancer-registry__actions sticky-table__fix-actions">
                        {row.state === "excluded" ? (
                          <button type="button" onClick={() => handleRestore(row)} disabled={removeExclusion.isPending}>
                            取消
                          </button>
                        ) : (
                          <Link className="button" to={reportHref(row, templateUrl)} state={returnLinkState}>
                            {row.state === "missing" ? "届出" : "開く"}
                          </Link>
                        )}
                        {row.response?.id && pdfCanonicals.has(row.response.questionnaire ?? "") && (
                          <a className="button" href={questionnaireResponsePdfUrl(row.response.id)} target="_blank" rel="noopener">
                            PDF
                          </a>
                        )}
                        {row.state === "missing" && (
                          <button type="button" onClick={() => setExcludingKey(row.key)}>
                            対象外
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={14} className="master-search__empty">
                      {rows.length === 0 ? "届出対象の病名・検査結果はありません。" : "絞り込みに一致する行がありません。"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="order-select__muted lab-worklist__count">
            {visible.length} 件
            {overdueCount > 0 && <span className="admission-documents__overdue"> / 期限超過 {overdueCount} 件</span>}
          </p>
        </>
      )}

      {excluding && (
        <NotifiableExclusionModal
          row={excluding}
          summary={[
            excludingPatient ? `${patientNumberOf(excludingPatient)} ${displayName(excludingPatient)}` : "",
            excluding.disease.name,
            excluding.condition ? summarizeCondition(excluding.condition).name : "",
            ...excluding.detections.map(detectionText),
          ]}
          onClose={() => setExcludingKey(null)}
        />
      )}
    </div>
  );
}

function detectionText(detection: NotifiableDetection): string {
  return [detection.date, detection.summary, detection.preliminary ? "(中間)" : ""].filter(Boolean).join(" ");
}

/** 検査結果からの検知 1 件。結果のレポートがあればカルテの結果の詳細へつなぐ。 */
function DetectionLine({
  detection,
  patientId,
  linkState,
}: {
  detection: NotifiableDetection;
  patientId: string;
  linkState: ReturnType<typeof useReturnLinkState>;
}) {
  const text = detectionText(detection);
  if (!detection.reportId) return <div>{text}</div>;
  const params = new URLSearchParams();
  params.set(
    KARTE_DETAIL_PARAM,
    formatKarteDetail({ kind: detection.source === "micro" ? "micro-result" : "lab-result", id: detection.reportId }),
  );
  return (
    <div>
      <Link
        to={`/patients/${patientId}/karte?${params.toString()}`}
        state={linkState}
        title={NOTIFIABLE_DETECTION_SOURCE_LABELS[detection.source]}
      >
        {text}
      </Link>
    </div>
  );
}

/** 対象外の判定の内容(理由・判定日・判定者・コメント)。状態のセルのツールチップに出す。 */
function exclusionTitle(row: InfectiousDiseaseReportRow): string {
  const exclusion = row.exclusion;
  if (!exclusion) return "";
  return [exclusion.reasonLabel, exclusion.judgedOn, exclusion.performerName, exclusion.note].filter(Boolean).join(" ");
}

/**
 * 行の操作の行き先。記入中・記入済・届出済はその回答の詳細を開く。未届出ならカルテで発生届を書き始め、
 * 病名があれば病名を対象プロブレムに、検査結果だけなら最初の検知の結果を回答の対象にする。
 */
function reportHref(row: InfectiousDiseaseReportRow, templateUrl: string): string {
  const params = new URLSearchParams();
  if (row.response?.id) {
    params.set(KARTE_DETAIL_PARAM, formatKarteDetail({ kind: "qr", id: row.response.id }));
  } else if (row.condition) {
    params.set(
      KARTE_OPEN_PARAM,
      formatKarteOpen({ kind: "condition-template", conditionId: row.condition.id ?? "", url: templateUrl }),
    );
  } else {
    params.set(
      KARTE_OPEN_PARAM,
      formatKarteOpen({
        kind: "observation-template",
        observationId: row.detections[0]?.observationId ?? "",
        url: templateUrl,
      }),
    );
  }
  return `/patients/${row.patientId}/karte?${params.toString()}`;
}
