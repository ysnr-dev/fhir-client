import { useState } from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import type { IncidentExternalReport, IncidentReport, IncidentStatus } from "../api/masterClient";
import { useIncidentReportMutations } from "../api/masterQueries";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { today } from "../lib/dates";
import {
  INCIDENT_CATEGORIES,
  INCIDENT_EXTERNAL_LABELS,
  INCIDENT_FACTORS,
  INCIDENT_LEVELS,
  INCIDENT_OCCUPATIONS,
  INCIDENT_PLACES,
  INCIDENT_POTENTIAL_SEVERITIES,
  INCIDENT_STATUS_LABELS,
  INCIDENT_SUBCATEGORIES,
  incidentLabel,
} from "../lib/incidentReport";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

interface IncidentReviewModalProps {
  report: IncidentReport;
  /** 患者の表示(患者番号と氏名)。患者のいない報告は空。 */
  patientLabel: string;
  onClose: () => void;
}

// 医療安全管理者の確認(docs/incident-report-design.md §4)。報告の本文は読むだけで、区分とレベルの修正・
// 所見・医療事故情報の報告の状況を書く。
export function IncidentReviewModal({ report, patientLabel, onClose }: IncidentReviewModalProps) {
  const { review } = useIncidentReportMutations();
  const { user, practitioner } = useCurrentPractitioner();
  const [draft, setDraft] = useState({
    status: report.status,
    category: report.category,
    subcategory: report.subcategory ?? "",
    level: report.level,
    potentialSeverity: report.potential_severity ?? "",
    reviewNote: report.review_note,
    externalReport: report.external_report,
    externalReportedOn: report.external_reported_on ?? "",
  });
  const subcategories = INCIDENT_SUBCATEGORIES[draft.category] ?? [];
  const reviewerName = practitioner
    ? practitionerDisplayName(practitioner)
    : user?.administrator
      ? "管理者"
      : (user?.login_id ?? null);
  const invalid =
    (draft.level === "0" && !draft.potentialSeverity) ||
    (draft.externalReport === "reported" && !draft.externalReportedOn);

  async function handleSave() {
    if (invalid) return;
    await review.mutateAsync({
      id: report.id,
      payload: {
        // 状態を変えないときは送らない(確認者と確認日時を書き換えない)。
        status: draft.status === report.status ? undefined : draft.status,
        category: draft.category,
        subcategory: draft.subcategory || null,
        level: draft.level,
        potential_severity: draft.level === "0" ? draft.potentialSeverity : null,
        review_note: draft.reviewNote,
        external_report: draft.externalReport,
        external_reported_on: draft.externalReport === "reported" ? draft.externalReportedOn : null,
        reviewed_by_name: reviewerName,
      },
    });
    onClose();
  }

  const facts: [string, string][] = [
    ["発生", [report.occurred_on, report.occurred_time].filter(Boolean).join(" ")],
    ["部署", [report.unit_name, incidentLabel(INCIDENT_PLACES, report.place)].filter(Boolean).join(" / ")],
    ["患者", patientLabel],
    [
      "報告者",
      [report.reporter_name, incidentLabel(INCIDENT_OCCUPATIONS, report.reporter_occupation)].filter(Boolean).join(" / "),
    ],
    ["事例の内容", report.summary],
    ["行った対応", report.response],
    ["背景・要因", report.background],
    ["発生要因", report.factors.map((code) => incidentLabel(INCIDENT_FACTORS, code)).join("、")],
    ["改善策", report.prevention],
  ];

  return (
    <Modal title={`インシデント報告 #${report.id}`} onClose={onClose} className="incident-modal">
      <dl className="incident-review__facts">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>

      <div className="lab-order-item__fields incident-form">
        <label>
          概要
          <select
            value={draft.category}
            onChange={(e) => setDraft({ ...draft, category: e.target.value, subcategory: "" })}
          >
            {INCIDENT_CATEGORIES.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {subcategories.length > 0 && (
          <label>
            内容
            <select value={draft.subcategory} onChange={(e) => setDraft({ ...draft, subcategory: e.target.value })}>
              <option value=""></option>
              {subcategories.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          影響度レベル
          <select value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })}>
            {INCIDENT_LEVELS.map((option) => (
              <option key={option.code} value={option.code}>
                {option.code} {option.label}
              </option>
            ))}
          </select>
        </label>
        {draft.level === "0" && (
          <label>
            実施されていた場合の影響
            <select
              value={draft.potentialSeverity}
              onChange={(e) => setDraft({ ...draft, potentialSeverity: e.target.value })}
            >
              <option value=""></option>
              {INCIDENT_POTENTIAL_SEVERITIES.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          状態
          <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as IncidentStatus })}>
            {Object.entries(INCIDENT_STATUS_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          医療事故情報の報告
          <select
            value={draft.externalReport}
            onChange={(e) =>
              setDraft({
                ...draft,
                externalReport: e.target.value as IncidentExternalReport,
                externalReportedOn: e.target.value === "reported" ? draft.externalReportedOn || today() : "",
              })
            }
          >
            {Object.entries(INCIDENT_EXTERNAL_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {draft.externalReport === "reported" && (
          <label>
            報告日
            <input
              type="date"
              value={draft.externalReportedOn}
              min={report.occurred_on}
              max={today()}
              onChange={(e) => setDraft({ ...draft, externalReportedOn: e.target.value })}
            />
          </label>
        )}
        <label className="incident-form__wide">
          所見
          <textarea
            value={draft.reviewNote}
            onChange={(e) => setDraft({ ...draft, reviewNote: e.target.value })}
            rows={3}
            maxLength={10000}
          />
        </label>
      </div>

      <ErrorBanner error={review.error} />

      <div className="lab-order-item__actions">
        <button type="button" onClick={handleSave} disabled={review.isPending || invalid}>
          保存
        </button>
      </div>
    </Modal>
  );
}
