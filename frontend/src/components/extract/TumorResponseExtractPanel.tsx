import { useState } from "react";
import { useTumorResponseExtract } from "../../api/queries";
import {
  patientColumnsOf,
  resolvePeriod,
  type ExtractOutput,
  type ExtractPeriod,
} from "../../fhir/extractQueryHelpers";
import { compactDefinition, type TumorResponseExtractDefinition } from "../../fhir/extractRecordQuery";
import { recordCountLabel, tumorResponseRunner } from "../../fhir/extractTabRunners";
import type { BreakdownSettings } from "../../fhir/recordBreakdownHelpers";
import { recordTableCsv } from "../../fhir/recordTableHelpers";
import {
  TUMOR_RESPONSE_ROW_MODES,
  TUMOR_RESPONSE_TREATMENT_FILTERS,
  type TumorResponseRowMode,
  type TumorResponseTreatmentFilter,
} from "../../fhir/tumorResponseExtractHelpers";
import { isResponseCode, RESPONSE_OPTIONS, type ResponseCode } from "../../fhir/tumorResponseRules";
import { useExtractPatientScope, applyScopeDefinition, scopeDefinition } from "../../hooks/useExtractPatientScope";
import { useExtractRunContext } from "../../hooks/useExtractRunContext";
import { useRecordPatientAttributes } from "../../hooks/useRecordPatientAttributes";
import { useRecordTable } from "../../hooks/useRecordTable";
import { today } from "../../lib/dates";
import { downloadBlob } from "../../lib/download";
import { ErrorBanner } from "../ErrorBanner";
import { ExtractFormRow } from "./ExtractFormRow";
import { CheckGroup, PeriodFields } from "./ExtractLeafFields";
import { FolderRegisterButton } from "./FolderRegisterButton";
import { PatientColumnsField } from "./PatientColumnsField";
import { CompareRow, PatientAttributesStatus, PatientScopeProgress, PatientScopeRow, PatientScopeSummary } from "./PatientScope";
import { RecordQueryBar } from "./RecordQueryBar";
import { RecordResultNotices } from "./RecordResultNotices";
import { RecordResultTable } from "./RecordResultTable";

const DEFAULT_PERIOD: ExtractPeriod = { mode: "relative", days: 365 };

/**
 * 治療効果の抽出(docs/data-extract-design.md §26)。治療効果の評価を 1 回ごと、または系列ごと
 * (最良総合効果・増悪日・確定した奏効。件数に奏効率を添える)の表と CSV にする。患者の絞り込みはテンプレートの抽出と同じ。
 */
export function TumorResponseExtractPanel() {
  const scope = useExtractPatientScope();
  const context = useExtractRunContext();
  const extract = useTumorResponseExtract();

  const [period, setPeriod] = useState<ExtractPeriod>(DEFAULT_PERIOD);
  const [treatmentType, setTreatmentType] = useState<TumorResponseTreatmentFilter | "">("");
  const [responses, setResponses] = useState<ResponseCode[]>([]);
  const [mode, setMode] = useState<TumorResponseRowMode>("assessment");
  const [output, setOutput] = useState<ExtractOutput | undefined>(undefined);
  const [breakdown, setBreakdown] = useState<BreakdownSettings>({});

  const patientColumns = patientColumnsOf(output);
  const running = scope.running || extract.running;

  const definition = compactDefinition<TumorResponseExtractDefinition>({
    schema_version: 1,
    period,
    ...scopeDefinition(scope),
    output,
    breakdown: Object.keys(breakdown).length ? breakdown : undefined,
    treatment_type: treatmentType || undefined,
    responses,
    mode,
  });
  const table = useRecordTable(tumorResponseRunner, extract.result, definition, context);
  const attributes = useRecordPatientAttributes(scope.ran, table?.rows);

  async function handleRun() {
    const patientIds = await scope.resolve(period);
    if (patientIds === null) return;
    const criteria = tumorResponseRunner.criteria(definition, { range: resolvePeriod(period, today()), patientIds }, context);
    if (criteria) void extract.run(criteria);
  }

  /** 保存した条件を入力欄に戻す(null なら初期値)。 */
  function applyDefinition(saved: TumorResponseExtractDefinition | null) {
    setPeriod(saved?.period ?? DEFAULT_PERIOD);
    setTreatmentType(saved?.treatment_type ?? "");
    setResponses(saved?.responses ?? []);
    applyScopeDefinition(scope, saved);
    setMode(saved?.mode ?? "assessment");
    setOutput(saved?.output);
    setBreakdown(saved?.breakdown ?? {});
  }

  function handleCancel() {
    scope.cancel();
    extract.cancel();
  }

  return (
    <>
      <RecordQueryBar tab="tumor-response" current={definition} onLoad={applyDefinition} />
      <div className="extract-form">
        <ExtractFormRow label="記録">
          <label className="extract-field">
            行
            <select value={mode} onChange={(e) => setMode(e.target.value as TumorResponseRowMode)}>
              {TUMOR_RESPONSE_ROW_MODES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="extract-field">
            治療
            <select
              value={treatmentType}
              onChange={(e) => setTreatmentType(e.target.value as TumorResponseTreatmentFilter | "")}
            >
              <option value="">すべて</option>
              {TUMOR_RESPONSE_TREATMENT_FILTERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <PeriodFields period={period} onChange={(next) => next && setPeriod(next)} />
          <CheckGroup
            label={mode === "series" ? "最良総合効果" : "総合効果"}
            options={RESPONSE_OPTIONS.map((option) => ({ value: option.code, label: option.label }))}
            values={responses}
            onChange={(values) => setResponses(values.filter(isResponseCode))}
          />
        </ExtractFormRow>
        <PatientScopeRow scope={scope} />
        <CompareRow scope={scope} />
        <ExtractFormRow label="表" help="実行し直さなくても結果に反映します。">
          <PatientColumnsField
            value={patientColumns}
            selected={Boolean(output?.patient_columns?.length)}
            onChange={(patient_columns) => setOutput(patient_columns.length ? { patient_columns } : undefined)}
          />
        </ExtractFormRow>
      </div>

      <ErrorBanner error={scope.listError} />

      <div className="data-extract__actions">
        {running ? (
          <button type="button" onClick={handleCancel}>
            中止
          </button>
        ) : (
          <>
            <button type="button" onClick={() => void handleRun()}>
              実行
            </button>
            <button type="button" onClick={() => applyDefinition(null)}>
              クリア
            </button>
          </>
        )}
        <PatientScopeProgress scope={scope} />
        {extract.running && <span className="order-select__muted">実行中</span>}
        {table && (
          <span className="data-extract__exports">
            <FolderRegisterButton patientIds={table.rows.map((r) => r.patient.patientId)} />
            <button
              type="button"
              disabled={table.rows.length === 0}
              onClick={() =>
                downloadBlob(recordTableCsv(table.header, patientColumns, table.rows, attributes.attributes), `tumor_response_${today()}.csv`)
              }
            >
              CSV
            </button>
          </span>
        )}
      </div>

      <ErrorBanner error={scope.error ?? extract.error} />
      {table && (
        <section className="extract-results">
          <div className="extract-results__summary">
            <span className="extract-results__count">
              {[recordCountLabel(table), table.headline].filter(Boolean).join(" ")}
            </span>
            <PatientScopeSummary scope={scope} />
          </div>
          <RecordResultNotices runner={tumorResponseRunner} truncated={extract.result?.truncated} table={table} />
          <PatientAttributesStatus attributes={attributes} />
          <RecordResultTable
            header={table.header}
            patientAttributes={attributes.attributes}
            patientColumns={patientColumns}
            breakdown={breakdown}
            onBreakdownChange={setBreakdown}
            rows={table.rows}
            emptyLabel={table.incomplete ? "" : tumorResponseRunner.emptyLabel}
          />
        </section>
      )}
    </>
  );
}
