import { useState } from "react";
import { useImmunizationExtract } from "../../api/queries";
import type { VaccineProgram } from "../../api/masterClient";
import { useVaccineTypes } from "../../api/masterQueries";
import {
  patientColumnsOf,
  resolvePeriod,
  type ExtractOutput,
  type ExtractPeriod,
} from "../../fhir/extractQueryHelpers";
import { compactDefinition, type ImmunizationExtractDefinition } from "../../fhir/extractRecordQuery";
import { immunizationRunner, recordCountLabel } from "../../fhir/extractTabRunners";
import type { BreakdownSettings } from "../../fhir/recordBreakdownHelpers";
import { applyScopeDefinition, scopeDefinition, useExtractPatientScope } from "../../hooks/useExtractPatientScope";
import { VACCINE_PROGRAM_OPTIONS } from "../../fhir/immunizationHelpers";
import { today } from "../../lib/dates";
import { downloadBlob } from "../../lib/download";
import { ErrorBanner } from "../ErrorBanner";
import { PeriodFields } from "./ExtractLeafFields";
import { FolderRegisterButton } from "./FolderRegisterButton";
import { PatientColumnsField } from "./PatientColumnsField";
import { ExtractFormRow } from "./ExtractFormRow";
import { CompareRow, PatientAttributesStatus, PatientScopeProgress, PatientScopeRow, PatientScopeSummary } from "./PatientScope";
import { RecordQueryBar } from "./RecordQueryBar";
import { RecordResultNotices } from "./RecordResultNotices";
import { RecordResultTable } from "./RecordResultTable";
import { recordTableCsv } from "../../fhir/recordTableHelpers";
import { useExtractRunContext } from "../../hooks/useExtractRunContext";
import { useRecordPatientAttributes } from "../../hooks/useRecordPatientAttributes";
import { useRecordTable } from "../../hooks/useRecordTable";

const DEFAULT_PERIOD: ExtractPeriod = { mode: "relative", days: 30 };

/**
 * 予防接種の抽出(docs/immunization-design.md §5.6)。接種記録 1 件を 1 行にした表と CSV にする。種類は上流で、
 * 接種区分・転記の絞り込みは読み込んだ記録に対して行う。患者の絞り込みは他のタブと同じ。
 */
export function ImmunizationExtractPanel() {
  const scope = useExtractPatientScope();
  const context = useExtractRunContext();
  const extract = useImmunizationExtract();
  const typeOptions = useVaccineTypes();

  const [types, setTypes] = useState<string[]>([]);
  const [program, setProgram] = useState<VaccineProgram | "">("");
  const [includeNotDone, setIncludeNotDone] = useState(false);
  const [excludeTranscribed, setExcludeTranscribed] = useState(false);
  const [period, setPeriod] = useState<ExtractPeriod>(DEFAULT_PERIOD);
  const [output, setOutput] = useState<ExtractOutput | undefined>(undefined);
  const [breakdown, setBreakdown] = useState<BreakdownSettings>({});

  const patientColumns = patientColumnsOf(output);
  const running = scope.running || extract.running;

  async function handleRun() {
    const patientIds = await scope.resolve(period);
    if (patientIds === null) return;
    const criteria = immunizationRunner.criteria(definition, { range: resolvePeriod(period, today()), patientIds }, context);
    if (criteria) void extract.run(criteria);
  }

  const definition = compactDefinition<ImmunizationExtractDefinition>({
    schema_version: 1,
    period,
    ...scopeDefinition(scope),
    output,
    breakdown: Object.keys(breakdown).length ? breakdown : undefined,
    types: types.length ? types : undefined,
    program: program || undefined,
    include_not_done: includeNotDone || undefined,
    exclude_transcribed: excludeTranscribed || undefined,
  });
  const table = useRecordTable(immunizationRunner, extract.result, definition, context);
  const attributes = useRecordPatientAttributes(scope.ran, table?.rows);

  /** 保存した条件を入力欄に戻す(null なら初期値)。 */
  function applyDefinition(saved: ImmunizationExtractDefinition | null) {
    setTypes(saved?.types ?? []);
    setProgram(saved?.program ?? "");
    setIncludeNotDone(saved?.include_not_done ?? false);
    setExcludeTranscribed(saved?.exclude_transcribed ?? false);
    setPeriod(saved?.period ?? DEFAULT_PERIOD);
    applyScopeDefinition(scope, saved);
    setOutput(saved?.output);
    setBreakdown(saved?.breakdown ?? {});
  }

  function handleClear() {
    applyDefinition(null);
  }

  function handleCancel() {
    scope.cancel();
    extract.cancel();
  }

  return (
    <>
      <RecordQueryBar tab="immunization" current={definition} onLoad={applyDefinition} />
      <div className="extract-form">
        <ExtractFormRow label="記録">
          <PeriodFields period={period} onChange={(next) => next && setPeriod(next)} />
          <label className="extract-field">
            接種区分
            <select value={program} onChange={(e) => setProgram(e.target.value as VaccineProgram | "")}>
              <option value="">すべて</option>
              {VACCINE_PROGRAM_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
          <label className="extract-field extract-field--inline">
            <input type="checkbox" checked={includeNotDone} onChange={(e) => setIncludeNotDone(e.target.checked)} />
            未接種を含める
          </label>
          <label className="extract-field extract-field--inline">
            <input type="checkbox" checked={excludeTranscribed} onChange={(e) => setExcludeTranscribed(e.target.checked)} />
            転記を除く
          </label>
        </ExtractFormRow>
        <ExtractFormRow label="種類">
          {typeOptions.map((option) => (
            <label key={option.code} className="extract-field extract-field--inline">
              <input
                type="checkbox"
                checked={types.includes(option.code)}
                onChange={(e) =>
                  setTypes(e.target.checked ? [...types, option.code] : types.filter((code) => code !== option.code))
                }
              />
              {option.name}
            </label>
          ))}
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
            <button type="button" onClick={handleClear}>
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
                downloadBlob(recordTableCsv(table.header, patientColumns, table.rows, attributes.attributes), `immunization_${today()}.csv`)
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
            <span className="extract-results__count">{recordCountLabel(table)}</span>
            <PatientScopeSummary scope={scope} />
          </div>
          <RecordResultNotices runner={immunizationRunner} truncated={extract.result?.truncated} table={table} />
          <PatientAttributesStatus attributes={attributes} />
          <RecordResultTable
            header={table.header}
            patientAttributes={attributes.attributes}
            patientColumns={patientColumns}
            breakdown={breakdown}
            onBreakdownChange={setBreakdown}
            rows={table.rows}
            emptyLabel={table.incomplete ? "" : immunizationRunner.emptyLabel}
          />
        </section>
      )}
    </>
  );
}
