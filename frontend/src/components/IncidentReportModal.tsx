import { useState, type FormEvent } from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import type { IncidentReport } from "../api/masterClient";
import { useIncidentReportMutations } from "../api/masterQueries";
import { usePatient, usePatientsByNumber, useSelfDepartments, useWardOptions } from "../api/queries";
import { locationDisplayName } from "../fhir/locationHelpers";
import { displayName, patientNumberOf } from "../fhir/patientHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { today } from "../lib/dates";
import {
  INCIDENT_CATEGORIES,
  INCIDENT_FACTORS,
  INCIDENT_LEVELS,
  INCIDENT_OCCUPATIONS,
  INCIDENT_PLACES,
  INCIDENT_POTENTIAL_SEVERITIES,
  INCIDENT_SUBCATEGORIES,
} from "../lib/incidentReport";
import { ErrorBanner } from "./ErrorBanner";
import { TrashIcon } from "./icons/TrashIcon";
import { Modal } from "./Modal";

interface IncidentReportModalProps {
  /** null は新規の報告。 */
  report: IncidentReport | null;
  onClose: () => void;
}

// インシデントの報告・編集(docs/incident-report-design.md §3)。報告者の id はサーバーがログイン本人で埋めるので、
// ここは表示名と職種だけ送る。患者は患者番号で指す(患者のいない報告は空のまま)。
export function IncidentReportModal({ report, onClose }: IncidentReportModalProps) {
  const mutations = useIncidentReportMutations();
  const { user, practitioner } = useCurrentPractitioner();
  const wards = useWardOptions();
  const departments = useSelfDepartments();
  const [draft, setDraft] = useState({
    occurredOn: report?.occurred_on ?? today(),
    occurredTime: report?.occurred_time ?? "",
    category: report?.category ?? "",
    subcategory: report?.subcategory ?? "",
    level: report?.level ?? "",
    potentialSeverity: report?.potential_severity ?? "",
    unitRef: report?.unit_ref ?? "",
    place: report?.place ?? "",
    summary: report?.summary ?? "",
    response: report?.response ?? "",
    background: report?.background ?? "",
    factors: report?.factors ?? [],
    prevention: report?.prevention ?? "",
    occupation: report?.reporter_occupation ?? "",
  });
  // 患者番号の欄。null は触っていない(編集では報告の患者のまま)。
  const [numberInput, setNumberInput] = useState<string | null>(null);
  const savedPatient = usePatient(report?.patient_id ?? undefined);
  const number = useDebouncedValue((numberInput ?? "").trim(), 300);
  const found = usePatientsByNumber(number);

  const savedNumber = savedPatient.data ? (patientNumberOf(savedPatient.data.data) ?? "") : "";
  const typed = (numberInput ?? "").trim();
  const matched = typed && typed === number && found.data?.length === 1 ? found.data[0] : undefined;
  const patient = numberInput === null ? savedPatient.data?.data : matched;
  const patientId = numberInput === null ? (report?.patient_id ?? null) : (matched?.id ?? null);
  const patientPending = typed !== "" && (typed !== number || found.isPending);
  const patientMissing = typed !== "" && !patientPending && !matched;

  const unitOptions = [
    ...wards.wards.map((ward) => ({ ref: `Location/${ward.id}`, name: locationDisplayName(ward) })),
    ...departments.departments.map((department) => ({
      ref: `Organization/${department.id}`,
      name: department.name ?? "",
    })),
  ];
  if (report?.unit_ref && !unitOptions.some((option) => option.ref === report.unit_ref)) {
    unitOptions.push({ ref: report.unit_ref, name: report.unit_name ?? report.unit_ref });
  }
  const subcategories = INCIDENT_SUBCATEGORIES[draft.category] ?? [];
  const pending = mutations.create.isPending || mutations.update.isPending || mutations.remove.isPending;

  const reporterName = practitioner
    ? practitionerDisplayName(practitioner)
    : user?.administrator
      ? "管理者"
      : (user?.login_id ?? null);

  function toggleFactor(code: string) {
    const factors = draft.factors.includes(code)
      ? draft.factors.filter((factor) => factor !== code)
      : [...draft.factors, code];
    setDraft({ ...draft, factors });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (patientPending || patientMissing) return;

    const payload = {
      occurred_on: draft.occurredOn,
      occurred_time: draft.occurredTime || null,
      category: draft.category,
      subcategory: draft.subcategory || null,
      level: draft.level,
      potential_severity: draft.level === "0" ? draft.potentialSeverity : null,
      patient_id: patientId,
      unit_ref: draft.unitRef || null,
      unit_name: unitOptions.find((option) => option.ref === draft.unitRef)?.name ?? null,
      place: draft.place || null,
      summary: draft.summary.trim(),
      response: draft.response,
      background: draft.background,
      factors: draft.factors,
      prevention: draft.prevention,
    };
    if (report === null) {
      await mutations.create.mutateAsync({
        ...payload,
        reporter_name: reporterName,
        reporter_occupation: draft.occupation || null,
      });
    } else {
      await mutations.update.mutateAsync({ id: report.id, payload });
    }
    onClose();
  }

  async function handleDelete() {
    if (report === null || !window.confirm("この報告を取り下げますか？")) return;
    await mutations.remove.mutateAsync(report.id);
    onClose();
  }

  return (
    <Modal
      title={report === null ? "インシデント報告" : "報告を編集"}
      onClose={onClose}
      className="incident-modal"
      titleAction={
        report !== null && (
          <button
            type="button"
            className="rp-card__icon-button"
            title="報告を削除"
            aria-label="報告を削除"
            onClick={handleDelete}
            disabled={pending}
          >
            <TrashIcon />
          </button>
        )
      }
    >
      <form onSubmit={handleSubmit} className="incident-form">
        <div className="lab-order-item__fields">
          <label>
            発生日
            <input
              type="date"
              value={draft.occurredOn}
              max={today()}
              onChange={(e) => setDraft({ ...draft, occurredOn: e.target.value })}
              required
            />
          </label>
          <label>
            発生時刻
            <input
              type="time"
              value={draft.occurredTime}
              onChange={(e) => setDraft({ ...draft, occurredTime: e.target.value })}
            />
          </label>
          <label>
            発生部署
            <select value={draft.unitRef} onChange={(e) => setDraft({ ...draft, unitRef: e.target.value })}>
              <option value=""></option>
              {unitOptions.map((option) => (
                <option key={option.ref} value={option.ref}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            発生場所
            <select value={draft.place} onChange={(e) => setDraft({ ...draft, place: e.target.value })}>
              <option value=""></option>
              {INCIDENT_PLACES.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            患者番号
            <span className="incident-form__patient">
              <input
                type="text"
                className="incident-form__number"
                value={numberInput ?? savedNumber}
                onChange={(e) => setNumberInput(e.target.value)}
              />
              <span className={patientMissing ? "incident-form__patient-missing" : undefined}>
                {patient ? displayName(patient) : patientMissing ? "該当なし" : ""}
              </span>
            </span>
          </label>
        </div>

        <div className="lab-order-item__fields">
          <label>
            概要
            <select
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value, subcategory: "" })}
              required
            >
              <option value=""></option>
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
            <select value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })} required>
              <option value=""></option>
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
                required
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
          {report === null && (
            <label>
              報告者の職種
              <select value={draft.occupation} onChange={(e) => setDraft({ ...draft, occupation: e.target.value })}>
                <option value=""></option>
                {INCIDENT_OCCUPATIONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="lab-order-item__fields">
          <label className="incident-form__wide">
            事例の内容
            <textarea
              value={draft.summary}
              onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              rows={4}
              maxLength={10000}
              required
            />
          </label>
          <label className="incident-form__wide">
            行った対応
            <textarea
              value={draft.response}
              onChange={(e) => setDraft({ ...draft, response: e.target.value })}
              rows={2}
              maxLength={10000}
            />
          </label>
          <label className="incident-form__wide">
            背景・要因
            <textarea
              value={draft.background}
              onChange={(e) => setDraft({ ...draft, background: e.target.value })}
              rows={2}
              maxLength={10000}
            />
          </label>
          <fieldset className="incident-form__factors">
            <legend>発生要因</legend>
            {INCIDENT_FACTORS.map((option) => (
              <label key={option.code}>
                <input
                  type="checkbox"
                  checked={draft.factors.includes(option.code)}
                  onChange={() => toggleFactor(option.code)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <label className="incident-form__wide">
            改善策
            <textarea
              value={draft.prevention}
              onChange={(e) => setDraft({ ...draft, prevention: e.target.value })}
              rows={2}
              maxLength={10000}
            />
          </label>
        </div>

        <ErrorBanner error={mutations.create.error ?? mutations.update.error ?? mutations.remove.error} />
        <ErrorBanner error={found.error} />

        <div className="lab-order-item__actions">
          <button type="submit" disabled={pending || patientPending || patientMissing}>
            {report === null ? "報告" : "保存"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
