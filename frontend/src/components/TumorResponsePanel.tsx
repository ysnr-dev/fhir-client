import { useMemo, useState } from "react";
import {
  useExamReportDetail,
  usePatientRadiotherapyOrders,
  usePatientTumorResponses,
  useRegimenApplications,
  useSaveTumorResponse,
  useTumorResponseSourceCandidates,
} from "../api/queries";
import {
  EXAM_REPORT_CONFIGS,
  examReportDateTimeLabel,
  parseExamReportForm,
  splitExamReportBundle,
} from "../fhir/examReportHelpers";
import { summarizeRadiotherapyOrder } from "../fhir/radiotherapyOrderHelpers";
import {
  changeLabel,
  copiedLesionRows,
  criteriaChoices,
  draftResponse,
  emptyLesionRow,
  evaluateDraft,
  isNodalSite,
  LESION_ROLE_OPTIONS,
  lesionRowNotices,
  lesionSiteDisplay,
  seriesOfTreatment,
  TUMOR_LESION_SITES,
  tumorResponseFormOf,
  validateTumorResponse,
  type LesionRowValues,
  type TumorAssessment,
  type TumorResponseFormValues,
  type TumorResponseSeries,
  type TumorResponseSource,
  type TumorResponseTreatment,
  type TumorResponseTreatmentType,
} from "../fhir/tumorResponseHelpers";
import {
  criteriaOf,
  isResponseCode,
  LESION_STATUS_LABELS,
  RESPONSE_OPTIONS,
  responseLabel,
  type CriteriaCode,
  type LesionRole,
  type LesionStatus,
} from "../fhir/tumorResponseRules";
import { useEditSnapshot } from "../hooks/useEditSnapshot";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import { today } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { FieldAlertIcon } from "./FieldAlert";
import { TrashIcon } from "./icons/TrashIcon";
import { ProblemSelect } from "./ProblemSelect";
import { TumorResponseBadge } from "./TumorResponseBadge";

// 治療効果の評価の登録・編集(TreatmentRecordModal の中身。docs/tumor-response-design.md §4.2)。
// タブ「治療効果」・レジメン詳細・放射線治療のカードから同じものを開く。評価 1 回ぶん(評価 + その時点の病変の計測)を
// まとめて保存する。計算した総合効果は提案で、医師が確定する。根拠の読影レポートを選ぶと、所見と診断を横に並べる。
// 病変の状態・径の入力欄・追加の所見(Deauville スコアなど)・選べる総合効果は、判定方式の定義から決まる。

/** 評価を開いた側の治療。新しい評価の治療の初期値になり、その治療の系列があればそこへ足す。 */
export interface TumorResponseTreatmentTarget {
  type: TumorResponseTreatmentType;
  srId: string;
}

interface TumorResponsePanelProps {
  patientId: string;
  treatment?: TumorResponseTreatmentTarget;
  /** タブで選んでいる系列。 */
  seriesKey?: string;
  /** 編集する評価。無ければ新規。 */
  assessmentId?: string;
  /** 評価を開いた読影レポート。新しい評価の根拠と評価日の初期値になる。 */
  source?: TumorResponseSourceTarget;
  onSaved: () => void;
}

export interface TumorResponseSourceTarget {
  reportId: string;
  /** 検査日。 */
  date: string;
}

const NEW_SERIES = "new";

interface TreatmentOption extends TumorResponseTreatment {
  /** 「mFOLFOX6(2026-09-03〜)」。 */
  label: string;
  /** 対象のプロブレム(レジメン適用が持つ)。 */
  problem: TumorResponseFormValues["problem"];
}

function useTreatmentOptions(patientId: string) {
  const applications = useRegimenApplications(patientId);
  const radiotherapy = usePatientRadiotherapyOrders(patientId);
  const options = useMemo((): TreatmentOption[] => {
    const regimens = (applications.data?.applications ?? []).map((application) => ({
      srId: application.id,
      type: "chemo-regimen" as const,
      name: application.name,
      label: `${application.name}(${application.startDate}〜)`,
      problem: application.problem,
    }));
    const courses = (radiotherapy.data ?? []).flatMap((order) => {
      if (!order.id) return [];
      const summary = summarizeRadiotherapyOrder(order);
      const name = `第${summary.courseNumber}コース ${summary.siteLabel}`.trim();
      return [
        {
          srId: order.id,
          type: "radiotherapy" as const,
          name,
          label: `放射線治療 ${name}${summary.startDate ? `(${summary.startDate}〜)` : ""}`,
          problem: null,
        },
      ];
    });
    return [...regimens, ...courses];
  }, [applications.data, radiotherapy.data]);
  return {
    options,
    isPending: applications.isPending || radiotherapy.isPending,
    error: applications.error ?? radiotherapy.error,
  };
}

export function TumorResponsePanel({
  patientId,
  treatment,
  seriesKey,
  assessmentId,
  source,
  onSaved,
}: TumorResponsePanelProps) {
  // 開いた時点の内容に固定する(保存後の読み直しでフォームの元を差し替えない)。
  const responses = useEditSnapshot(usePatientTumorResponses(patientId), assessmentId ?? NEW_SERIES);
  const treatments = useTreatmentOptions(patientId);
  // 開いた読影レポートの写し(検査日 診断)は、根拠の候補と同じものを使う。
  const candidates = useTumorResponseSourceCandidates(source ? patientId : undefined);

  if (responses.isLoading || treatments.isPending || (source && candidates.isPending)) return <p>読み込み中...</p>;
  if (!responses.data) return <ErrorBanner error={responses.error ?? treatments.error} />;

  const seriesList = responses.data;
  const existing = assessmentId
    ? seriesList.flatMap((series) => series.timepoints.map((t) => t.assessment)).find((a) => a.id === assessmentId)
    : undefined;
  if (assessmentId && !existing) return <p className="patient-table__empty">この評価は見つかりませんでした。</p>;

  return (
    <>
      <ErrorBanner error={treatments.error} />
      <SeriesChooser
        patientId={patientId}
        seriesList={seriesList}
        existing={existing}
        initialSeriesKey={
          existing?.seriesKey ??
          seriesKey ??
          (treatment ? seriesOfTreatment(seriesList, treatment.srId)?.key : undefined) ??
          // 読影レポートから開いたときは、続きの評価が多いので最新の系列を選んでおく。
          (source ? seriesList[0]?.key : undefined) ??
          NEW_SERIES
        }
        initialSource={
          source && {
            reportId: source.reportId,
            date: source.date,
            display: candidates.data?.find((c) => c.reportId === source.reportId)?.display || source.date,
          }
        }
        treatment={treatment}
        treatmentOptions={treatments.options}
        onSaved={onSaved}
      />
    </>
  );
}

/** どの系列に足すかを選ばせ、系列ごとにフォームを作り直す(病変の行が系列で決まるため)。 */
function SeriesChooser({
  patientId,
  seriesList,
  existing,
  initialSeriesKey,
  initialSource,
  treatment,
  treatmentOptions,
  onSaved,
}: {
  patientId: string;
  seriesList: TumorResponseSeries[];
  existing: TumorAssessment | undefined;
  initialSeriesKey: string;
  initialSource: InitialSource | undefined;
  treatment: TumorResponseTreatmentTarget | undefined;
  treatmentOptions: TreatmentOption[];
  onSaved: () => void;
}) {
  const [choice, setChoice] = useState(initialSeriesKey);
  const [newSeriesKey] = useState(() => crypto.randomUUID());
  const series = seriesList.find((one) => one.key === choice) ?? null;

  return (
    <div className="regimen-adverse tumor-response">
      {!existing && seriesList.length > 0 && (
        <div className="lab-order-item__fields">
          <label>
            系列
            <select value={series ? choice : NEW_SERIES} onChange={(e) => setChoice(e.target.value)}>
              {seriesList.map((one) => (
                <option key={one.key} value={one.key}>
                  {one.label}
                </option>
              ))}
              <option value={NEW_SERIES}>新規</option>
            </select>
          </label>
        </div>
      )}
      <TumorResponseForm
        key={series?.key ?? NEW_SERIES}
        patientId={patientId}
        series={series}
        seriesKey={series?.key ?? newSeriesKey}
        copySources={seriesList.filter((one) => one.key !== series?.key && one.lesions.length > 0)}
        existing={existing}
        initialSource={initialSource}
        treatment={treatment}
        treatmentOptions={treatmentOptions}
        onSaved={onSaved}
      />
    </div>
  );
}

/** 評価を開いた読影レポート(根拠の写しつき)。 */
type InitialSource = TumorResponseSource & { date: string };

function TumorResponseForm({
  patientId,
  series,
  seriesKey,
  copySources,
  existing,
  initialSource,
  treatment,
  treatmentOptions,
  onSaved,
}: {
  patientId: string;
  series: TumorResponseSeries | null;
  seriesKey: string;
  /** 病変を写せるほかの系列。 */
  copySources: TumorResponseSeries[];
  existing: TumorAssessment | undefined;
  initialSource: InitialSource | undefined;
  treatment: TumorResponseTreatmentTarget | undefined;
  treatmentOptions: TreatmentOption[];
  onSaved: () => void;
}) {
  const save = useSaveTumorResponse();
  const problemOptions = useProblemOptions(patientId);
  const sourceCandidates = useTumorResponseSourceCandidates(patientId);
  const [validationError, setValidationError, validationErrorRef] = useValidationError();

  /** 新しい評価の初期値。治療・病名・判定方式は、開いた側の治療と系列の直近の評価から引き継ぐ。 */
  function initialValues(criteria?: CriteriaCode): TumorResponseFormValues {
    const last = series?.timepoints.at(-1)?.assessment;
    const opened = treatmentOptions.find((option) => option.srId === treatment?.srId);
    const defaults: TumorResponseTreatment[] = opened
      ? [{ srId: opened.srId, type: opened.type, name: opened.name }]
      : (last?.treatments ?? []);
    return tumorResponseFormOf({
      series,
      existing,
      date: initialSource?.date || today(),
      criteria: criteria ?? last?.criteria ?? "recist-1.1",
      treatments: defaults,
      problem: last?.problem ?? opened?.problem ?? null,
      sources: initialSource ? [{ reportId: initialSource.reportId, display: initialSource.display }] : undefined,
    });
  }
  const [values, setValues] = useState<TumorResponseFormValues>(() => initialValues());

  const draft = useMemo(() => evaluateDraft(values, series, existing), [values, series, existing]);
  const notices = useMemo(
    () => lesionRowNotices(values.lesions, draft.baseline, values.criteria),
    [values.lesions, draft.baseline, values.criteria],
  );
  const criteria = criteriaOf(values.criteria);
  const measured = criteria.measured;
  const evaluation = draft.evaluation;
  const suggested = draft.baseline ? null : (evaluation?.overall ?? null);
  const response = draftResponse(values, draft);
  const overridden = Boolean(measured && suggested && response && response !== suggested);

  function update<K extends keyof TumorResponseFormValues>(key: K, value: TumorResponseFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  function updateRow(rowId: string, patch: Partial<LesionRowValues>) {
    setValues((v) => ({ ...v, lesions: v.lesions.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)) }));
  }

  function changeRole(row: LesionRowValues, role: LesionRole) {
    updateRow(row.rowId, { role, status: criteria.statuses[role][0], longest: "", short: "" });
  }

  function changeCriteria(criteria: CriteriaCode) {
    // 病変の行と所見は判定方式で決まる(臨床判断は病変を持たない)。
    setValues((v) => ({ ...v, criteria, response: "", findings: {}, lesions: initialValues(criteria).lesions }));
  }

  function toggleTreatment(option: TreatmentOption, on: boolean) {
    update(
      "treatments",
      on
        ? [...values.treatments, { srId: option.srId, type: option.type, name: option.name }]
        : values.treatments.filter((t) => t.srId !== option.srId),
    );
  }

  function handleSubmit() {
    const message = validateTumorResponse(values, draft, series, existing);
    setValidationError(message);
    if (message) return;
    save.mutate({ patientId, seriesKey, series, values, draft, existing }, { onSuccess: onSaved });
  }

  // 選んである治療が候補に無い(読めなかった・削除された)ときも、外せるように並べる。
  const treatmentChoices: TreatmentOption[] = [
    ...treatmentOptions,
    ...values.treatments
      .filter((t) => !treatmentOptions.some((option) => option.srId === t.srId))
      .map((t) => ({ ...t, label: t.name, problem: null })),
  ];
  const sourceOptions = (sourceCandidates.data ?? []).filter(
    (candidate) => !values.sources.some((source) => source.reportId === candidate.reportId),
  );
  const responseOptions = RESPONSE_OPTIONS.filter(
    (option) =>
      option.code === response ||
      (criteria.responses.includes(option.code) && (option.code !== "non-CR-non-PD" || suggested === "non-CR-non-PD")),
  );
  const findingFields = measured && !draft.baseline ? criteria.findings : [];

  const copyable = measured && draft.baseline && !existing ? copySources : [];

  return (
    <div className={values.sources.length > 0 ? "tumor-response__layout" : undefined}>
      <div>
        {validationError && (
          <div className="error-banner" role="alert" ref={validationErrorRef}>
            <p className="error-banner__line error-banner__line--error">{validationError}</p>
          </div>
        )}
        <ErrorBanner error={save.error ?? sourceCandidates.error} />

        <fieldset className="regimen-apply__fields">
          <legend>{measured ? (draft.baseline ? "評価(ベースライン)" : "評価(効果判定)") : "評価"}</legend>
          <div className="lab-order-item__fields">
            <label>
              評価日
              <input type="date" value={values.date} onChange={(e) => update("date", e.target.value)} />
            </label>
            <label>
              判定方式
              <select
                value={values.criteria}
                disabled={Boolean(existing)}
                onChange={(e) => changeCriteria(criteriaOf(e.target.value).code)}
              >
                {criteriaChoices(existing ? null : series).map((choice) => (
                  <option key={choice.code} value={choice.code}>
                    {choice.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              病名
              <ProblemSelect value={values.problem} options={problemOptions} onChange={(problem) => update("problem", problem)} />
            </label>
          </div>

          {treatmentChoices.length > 0 && (
            <div className="tumor-response__group">
              <span className="tumor-response__group-label">治療</span>
              <div className="tumor-response__checks">
                {treatmentChoices.map((option) => (
                  <label key={option.srId} className="profile-tab__toggle">
                    <input
                      type="checkbox"
                      checked={values.treatments.some((t) => t.srId === option.srId)}
                      onChange={(e) => toggleTreatment(option, e.target.checked)}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="tumor-response__group">
            <ul className="regimen-adverse__list regimen-adverse__list--compact tumor-response__sources">
              {values.sources.map((source) => (
                <li key={source.reportId} className="regimen-adverse__item">
                  <span className="regimen-adverse__term">{source.display || "読影レポート"}</span>
                  <span className="regimen-adverse__actions">
                    <button
                      type="button"
                      className="rp-card__icon-button"
                      title="読影レポートを削除"
                      aria-label="読影レポートを削除"
                      onClick={() => update("sources", values.sources.filter((s) => s.reportId !== source.reportId))}
                    >
                      <TrashIcon />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="lab-order-item__fields">
              <label>
                根拠
                <select
                  value=""
                  aria-label="根拠の読影レポート"
                  disabled={sourceOptions.length === 0}
                  onChange={(e) => {
                    const picked = sourceOptions.find((candidate) => candidate.reportId === e.target.value);
                    if (picked) update("sources", [...values.sources, picked]);
                  }}
                >
                  <option value=""></option>
                  {sourceOptions.map((candidate) => (
                    <option key={candidate.reportId} value={candidate.reportId}>
                      {candidate.display}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </fieldset>

        {measured && (
          <fieldset className="regimen-apply__fields">
            <legend>病変</legend>
            {copyable.length > 0 && (
              <div className="lab-order-item__fields">
                <label>
                  複写元
                  <select
                    value=""
                    onChange={(e) => {
                      const picked = copyable.find((one) => one.key === e.target.value);
                      if (picked) {
                        update("lesions", [...values.lesions, ...copiedLesionRows(picked, values.lesions, values.criteria)]);
                      }
                    }}
                  >
                    <option value=""></option>
                    {copyable.map((one) => (
                      <option key={one.key} value={one.key}>
                        {one.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {values.lesions.length > 0 && (
              <table className="master-search__table tumor-response__lesions">
                <thead>
                  <tr>
                    <th className="rad-item__compact">区分</th>
                    <th className="rad-item__compact">部位</th>
                    <th>名前</th>
                    <th className="rad-item__compact">
                      {criteria.diameterNote ? `長径(${criteria.diameterNote}) mm` : "長径 mm"}
                    </th>
                    <th className="rad-item__compact">短径 mm</th>
                    <th className="rad-item__compact">状態</th>
                    {!draft.baseline && <th className="rad-item__compact">前回</th>}
                    <th className="rad-item__compact"></th>
                  </tr>
                </thead>
                <tbody>
                  {values.lesions.map((row) => (
                    <LesionRow
                      key={row.rowId}
                      row={row}
                      statuses={criteria.statuses[row.role]}
                      product={criteria.measure === "product"}
                      notice={notices.get(row.rowId)}
                      showPrevious={!draft.baseline}
                      onChange={(patch) => updateRow(row.rowId, patch)}
                      onChangeRole={(role) => changeRole(row, role)}
                      onRemove={() => update("lesions", values.lesions.filter((r) => r.rowId !== row.rowId))}
                    />
                  ))}
                </tbody>
              </table>
            )}
            <div className="lab-order-item__actions">
              {LESION_ROLE_OPTIONS.filter((option) => (draft.baseline ? option.value !== "new" : true)).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="rp-card__compact-button"
                  onClick={() => update("lesions", [...values.lesions, emptyLesionRow(option.value, values.criteria)])}
                >
                  {option.label}追加
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="regimen-apply__fields">
          <legend>判定</legend>
          {findingFields.length > 0 && (
            <div className="lab-order-item__fields">
              {findingFields.map((finding) => (
                <label key={finding.code}>
                  {finding.label}
                  <select
                    value={values.findings[finding.code] ?? ""}
                    onChange={(e) => update("findings", { ...values.findings, [finding.code]: e.target.value })}
                  >
                    <option value=""></option>
                    {finding.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          {measured && evaluation && (
            <dl className="regimen-detail__summary tumor-response__calc">
              <dt>{criteria.sumLabel}</dt>
              <dd>
                {evaluation.sum === null ? "—" : `${evaluation.sum} ${criteria.sumUnit}`}
                {!evaluation.sumComplete && <span className="regimen-detail__since">一部のみ</span>}
              </dd>
              {!draft.baseline && (
                <>
                  <dt>ベースライン比</dt>
                  <dd>{changeLabel(evaluation.baselineChange) || "—"}</dd>
                  <dt>最小値比</dt>
                  <dd>{changeLabel(evaluation.nadirChange) || "—"}</dd>
                  <dt>標的</dt>
                  <dd>{responseLabel(evaluation.target, values.criteria) || "—"}</dd>
                  <dt>非標的</dt>
                  <dd>{responseLabel(evaluation.nonTarget, values.criteria) || "—"}</dd>
                  <dt>新病変</dt>
                  <dd>
                    {evaluation.newLesion ? "あり" : "なし"}
                    {evaluation.newLesionSum !== null && (
                      <span className="regimen-detail__since">径和 {evaluation.newLesionSum} mm</span>
                    )}
                  </dd>
                  <dt>計算</dt>
                  <dd>
                    {suggested ? <TumorResponseBadge response={suggested} criteria={values.criteria} /> : "—"}
                    {evaluation.basis && <span className="regimen-detail__since">{evaluation.basis}</span>}
                  </dd>
                </>
              )}
            </dl>
          )}
          <div className="lab-order-item__fields">
            {!draft.baseline && (
              <label>
                総合効果
                <select
                  value={response}
                  onChange={(e) => update("response", isResponseCode(e.target.value) ? e.target.value : "")}
                >
                  {!suggested && <option value=""></option>}
                  {responseOptions.map((option) => (
                    <option key={option.code} value={option.code}>
                      {responseLabel(option.code, values.criteria)} {option.display}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {overridden && (
              <label className="regimen-apply__reason">
                理由
                <input type="text" value={values.reason} onChange={(e) => update("reason", e.target.value)} />
              </label>
            )}
            <label className="regimen-apply__reason">
              コメント
              <input type="text" value={values.note} onChange={(e) => update("note", e.target.value)} />
            </label>
          </div>
        </fieldset>

        <div className="lab-order-item__actions">
          <button type="button" onClick={handleSubmit} disabled={save.isPending}>
            {existing ? "更新" : "登録"}
          </button>
        </div>
      </div>
      {values.sources.length > 0 && (
        <aside className="tumor-response__reports" aria-label="根拠の読影レポート">
          {values.sources.map((source) => (
            <SourceReport key={source.reportId} source={source} />
          ))}
        </aside>
      )}
    </div>
  );
}

/** 根拠の読影レポートの所見と診断。径を読みながら入力できるよう、フォームの横に並べる。 */
function SourceReport({ source }: { source: TumorResponseSource }) {
  const config = EXAM_REPORT_CONFIGS.rad;
  const detail = useExamReportDetail(source.reportId);
  const { report, observations } = splitExamReportBundle(config, detail.data?.data);
  const values = report ? parseExamReportForm(config, report, observations) : null;

  return (
    <section className="tumor-response__report">
      <h4>
        {values
          ? [examReportDateTimeLabel(values.effectiveDateTime), values.examText].filter(Boolean).join(" ")
          : source.display || config.labels.report}
      </h4>
      <ErrorBanner error={detail.error} />
      {detail.isLoading ? (
        <p>読み込み中...</p>
      ) : (
        values && (
          <dl>
            <dt>所見</dt>
            <dd className="exam-report-detail__text">{values.findings || "-"}</dd>
            <dt>{config.labels.conclusion}</dt>
            <dd className="exam-report-detail__text">{values.conclusion || "-"}</dd>
          </dl>
        )
      )}
    </section>
  );
}

function LesionRow({
  row,
  statuses,
  product,
  notice,
  showPrevious,
  onChange,
  onChangeRole,
  onRemove,
}: {
  row: LesionRowValues;
  /** その区分で選べる状態(判定方式で決まる)。 */
  statuses: readonly LesionStatus[];
  /** 二方向の判定方式(長径と短径の積を数える)。 */
  product: boolean;
  notice: string | undefined;
  showPrevious: boolean;
  onChange: (patch: Partial<LesionRowValues>) => void;
  onChangeRole: (role: LesionRole) => void;
  onRemove: () => void;
}) {
  const roleLabel = LESION_ROLE_OPTIONS.find((option) => option.value === row.role)?.label ?? "";
  const sized = row.status === "measured";
  // 径の欄は、径を測る状態を選べる区分にだけ出す(標的と、iRECIST の新病変)。
  const sizable = statuses.includes("measured");
  const nodal = isNodalSite(row.site) && !product;
  const label = row.name || lesionSiteDisplay(row.site) || roleLabel;

  return (
    <tr>
      <td className="rad-item__compact">
        {row.carried || row.locked ? (
          `${roleLabel}${row.number > 0 ? ` ${row.number}` : ""}`
        ) : (
          <select value={row.role} aria-label="区分" onChange={(e) => onChangeRole(e.target.value as LesionRole)}>
            {LESION_ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
        {notice && <FieldAlertIcon message={notice} />}
      </td>
      <td className="rad-item__compact">
        {row.carried ? (
          lesionSiteDisplay(row.site)
        ) : (
          <select value={row.site} aria-label="部位" onChange={(e) => onChange({ site: e.target.value })}>
            <option value=""></option>
            {TUMOR_LESION_SITES.map((site) => (
              <option key={site.code} value={site.code}>
                {site.display}
              </option>
            ))}
          </select>
        )}
      </td>
      <td>
        {row.carried ? (
          row.name
        ) : (
          <input type="text" value={row.name} aria-label="名前" onChange={(e) => onChange({ name: e.target.value })} />
        )}
      </td>
      <td className="rad-item__compact">
        {sizable && (
          <input
            type="number"
            className="tumor-response__mm"
            min={0}
            step="any"
            value={row.longest}
            disabled={!sized}
            aria-label={`${label} 長径`}
            onChange={(e) => onChange({ longest: e.target.value })}
          />
        )}
      </td>
      <td className="rad-item__compact">
        {sizable && (
          <input
            type="number"
            className="tumor-response__mm"
            min={0}
            step="any"
            value={row.short}
            disabled={!sized}
            aria-label={`${label} 短径${nodal ? "(径和に入る径)" : ""}`}
            onChange={(e) => onChange({ short: e.target.value })}
          />
        )}
      </td>
      <td className="rad-item__compact">
        <select value={row.status} aria-label={`${label} 状態`} onChange={(e) => onChange({ status: e.target.value as LesionStatus })}>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {LESION_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </td>
      {showPrevious && <td className="rad-item__compact tumor-response__previous">{row.previous}</td>}
      <td className="rad-item__compact">
        {!row.carried && !row.locked && (
          <button
            type="button"
            className="rp-card__icon-button"
            title={`${label}を削除`}
            aria-label={`${label}を削除`}
            onClick={onRemove}
          >
            <TrashIcon />
          </button>
        )}
      </td>
    </tr>
  );
}
