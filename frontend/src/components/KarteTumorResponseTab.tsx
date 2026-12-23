import { useState } from "react";
import { useDeleteTumorResponse, usePatientTumorResponses } from "../api/queries";
import { changeLabel, type TumorAssessment } from "../fhir/tumorResponseHelpers";
import { criteriaOf } from "../fhir/tumorResponseRules";
import { useIsDoctorLogin } from "../hooks/useIsDoctorLogin";
import { ErrorBanner } from "./ErrorBanner";
import { TreatmentRecordModal, type TreatmentRecordTarget } from "./TreatmentRecordModal";
import { TumorResponseBadge } from "./TumorResponseBadge";
import { TumorResponseChart } from "./TumorResponseChart";
import { TumorResponseTable } from "./TumorResponseTable";

/**
 * カルテの「治療効果」タブ(docs/tumor-response-design.md §4.1)。がんの治療の効き目を、評価のたびの病変の径と
 * 判定(CR・PR・SD・PD)で読む。系列(1 つのベースラインと比べる評価の並び)を選び、1 行の要約・径和のグラフ・追跡表を出す。
 *
 * 評価の登録・編集はタブの中のモーダルで行う(右ペインは開かない)。治療に結び付かない評価もここから入れる。
 */
export function KarteTumorResponseTab({ patientId }: { patientId: string }) {
  const { data, isLoading, error } = usePatientTumorResponses(patientId);
  const remove = useDeleteTumorResponse();
  const isDoctor = useIsDoctorLogin();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [modal, setModal] = useState<TreatmentRecordTarget | null>(null);

  const seriesList = data ?? [];
  const series = seriesList.find((one) => one.key === selectedKey) ?? seriesList[0];
  const latest = series?.latest;

  function handleDelete(assessment: TumorAssessment) {
    if (!window.confirm(`${assessment.date} の評価を削除します。よろしいですか？`)) return;
    remove.mutate(assessment);
  }

  return (
    <section className="karte-profile__section tumor-response">
      <div className="karte-tabpanel__header">
        <h3>治療効果</h3>
        <div className="karte-tabpanel__actions">
          {seriesList.length > 1 && (
            <select value={series?.key ?? ""} aria-label="系列" onChange={(e) => setSelectedKey(e.target.value)}>
              {seriesList.map((one) => (
                <option key={one.key} value={one.key}>
                  {one.label}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="rp-card__compact-button"
            disabled={!isDoctor}
            title={isDoctor ? undefined : "評価は医師が登録します"}
            onClick={() => setModal({ kind: "tumor-response", seriesKey: series?.key })}
          >
            評価
          </button>
        </div>
      </div>

      <ErrorBanner error={error ?? remove.error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : !series ? (
        <p className="patient-table__empty">治療効果の評価はありません。</p>
      ) : (
        <>
          <dl className="tumor-response__summary">
            {seriesList.length === 1 && (
              <div>
                <dt>系列</dt>
                <dd>{series.label}</dd>
              </div>
            )}
            <div>
              <dt>最新</dt>
              <dd>
                {latest?.assessment.response ? (
                  <>
                    <TumorResponseBadge response={latest.assessment.response} criteria={latest.assessment.criteria} />
                    <span className="tumor-response__sub">{latest.assessment.date}</span>
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt>最良</dt>
              <dd>{series.best ? <TumorResponseBadge response={series.best} criteria={series.criteria} /> : "—"}</dd>
            </div>
            {latest?.evaluation?.sum !== null && latest?.evaluation?.sum !== undefined && (
              <div>
                <dt>{criteriaOf(series.criteria).sumLabel}</dt>
                <dd>
                  {latest.evaluation.sum} {criteriaOf(series.criteria).sumUnit}
                  {changeLabel(latest.evaluation.baselineChange) && (
                    <span className="tumor-response__sub">ベースライン比 {changeLabel(latest.evaluation.baselineChange)}</span>
                  )}
                </dd>
              </div>
            )}
            <div>
              <dt>増悪日</dt>
              <dd>{series.progressionDate || "—"}</dd>
            </div>
          </dl>
          <TumorResponseChart series={series} />
          <TumorResponseTable
            series={series}
            editable={isDoctor}
            onEdit={(assessment) => setModal({ kind: "tumor-response", assessmentId: assessment.id })}
            onDelete={handleDelete}
          />
        </>
      )}

      {modal && <TreatmentRecordModal patientId={patientId} target={modal} onClose={() => setModal(null)} />}
    </section>
  );
}
