import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { CtcaeTerm, Disease, LabResultItem, Medicine, MedicineUsage } from "../api/masterClient";
import { useFormularyRankLookup, useMedicineDoseFactors, useRegimen, useRegimenMutations } from "../api/masterQueries";
import { usePractitionerOptions, useSelfDepartments } from "../api/queries";
import { regimenPublicPdfUrl } from "../api/reportsClient";
import { downloadRegimenFhirBundle } from "../fhir/regimenFhirExport";
import { DiseaseSearchModal } from "../components/DiseaseSearchModal";
import { ErrorBanner } from "../components/ErrorBanner";
import { RegimenDoseTableEditor } from "../components/RegimenDoseTableEditor";
import { RegimenGuide } from "../components/RegimenGuide";
import { CtcaeTermSearchModal } from "../components/CtcaeTermSearchModal";
import { LabResultItemSearchModal } from "../components/LabResultItemSearchModal";
import { MedicineSearchModal } from "../components/MedicineSearchModal";
import { RE_SECTIONS, RegimenEditorToc, regimenStepAnchorId } from "../components/RegimenEditorToc";
import { FormularyMark } from "../components/MedicineWarnings";
import { UsageSearchModal } from "../components/UsageSearchModal";
import { departmentCode, departmentDisplayName } from "../fhir/departmentHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { LINE_OPTIONS, METHOD_OPTIONS, ROUTE_OPTIONS, methodForRoute } from "../fhir/injectionHelpers";
import { dailyTimesOf, emptyDoseTableDraft } from "../fhir/regimenDoseTable";
import {
  CTCAE_GRADE_OPTIONS,
  REGIMEN_DOSE_BASIS_OPTIONS,
  REGIMEN_DRUG_ROLE_OPTIONS,
  REGIMEN_EMETIC_RISK_OPTIONS,
  REGIMEN_LAB_CATEGORY_OPTIONS,
  REGIMEN_PURPOSE_OPTIONS,
  REGIMEN_SETTING_OPTIONS,
  REGIMEN_STATUS_OPTIONS,
  REGIMEN_STEP_USAGE_TYPE_OPTIONS,
  cycleDaysOf,
  doseUnitSuffix,
  draftFromRegimen,
  emptyAdverseEventDraft,
  defaultDrugSettings,
  emptyDrugDraft,
  medicineRetirementNote,
  emptyLabCriterionDraft,
  labCriterionPatchOf,
  REGIMEN_EXPECTED_RESULT_OPTIONS,
  emptyRegimenDraft,
  emptyStepDraft,
  parseDays,
  operationalPayloadFromDraft,
  payloadFromDraft,
  validateRegimenDraft,
  type RegimenAdverseEventDraft,
  type RegimenDraft,
  type RegimenDrugDraft,
  type RegimenLabCriterionDraft,
  type RegimenStepDraft,
} from "../fhir/regimenHelpers";
import type { RegimenEmeticRisk, RegimenPurpose, RegimenSetting, RegimenStatus } from "../api/masterClient";
import { useValidationError } from "../hooks/useValidationError";
import { makeFieldUpdater, newDraftKey } from "../lib/form";
import { scrollIntoViewVisibly } from "../lib/scroll";
import { TrashIcon } from "../components/icons/TrashIcon";
import { moveItem } from "../lib/arrays";

// 化学療法レジメンの登録・編集。1 レジメン 1 ページで、本体と子(適応疾患・投与
// ステップ・薬剤・検査基準・副作用)をローカルの draft に持ち、「保存」で 1 リクエスト
// にまとめる。薬剤・病名・検査項目の検索モーダルを開くので、外側は <form> にしない
// (Modal は非ポータルで、入れ子の form が外側の submit を誘発する)。
// 設計は docs/chemo-regimen-design.md。

type Picker =
  | { kind: "disease" }
  | { kind: "medicine"; stepKey: number }
  | { kind: "usage"; stepKey: number }
  | { kind: "lab"; criterionKey: number }
  | { kind: "ctcae"; adverseEventKey: number }
  | null;

export function RegimenEditorPage() {
  const { regimenId } = useParams<{ regimenId: string }>();
  const navigate = useNavigate();
  const isNew = regimenId === undefined;
  const detail = useRegimen(isNew ? null : regimenId);
  const mutations = useRegimenMutations();
  const { departments } = useSelfDepartments();
  // 承認者は practitioner の id で保存されるので、表示名は一覧から引く。
  const { practitioners } = usePractitionerOptions();

  const [draft, setDraft] = useState<RegimenDraft>(emptyRegimenDraft);
  // 読み込んだレジメンの id。同じ id の再取得(フォーカス復帰など)で入力中の draft を
  // 上書きしないよう、id が変わったときだけ draft を作り直す。
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const [validationError, setValidationError, validationErrorRef] = useValidationError();
  // サーバーが返したエラー(承認時の検証など)もバナーはフォームの先頭に出るので、
  // 入力エラーと同じく出た時点で画面内へ送る。
  const serverError = mutations.create.error ?? mutations.update.error ?? mutations.copy.error ?? mutations.remove.error;
  const serverErrorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (serverError) scrollIntoViewVisibly(serverErrorRef.current, "center");
  }, [serverError]);
  const [picker, setPicker] = useState<Picker>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const update = makeFieldUpdater(setDraft);

  // 左に目次を置くので、そのぶん本文の幅を既定より広げる。
  useEffect(() => {
    document.body.classList.add("page-wide-toc");
    return () => document.body.classList.remove("page-wide-toc");
  }, []);

  useEffect(() => {
    if (!detail.data || detail.data.id === loadedId) return;
    setDraft(draftFromRegimen(detail.data));
    setLoadedId(detail.data.id);
    // 複製で別のレジメンに移ったとき、前の画面の入力エラーを持ち越さない。
    setValidationError(null);
  }, [detail.data, loadedId, setValidationError]);

  const savedId = detail.data?.id ?? null;
  const cycleDays = cycleDaysOf(draft);
  const showDayTable = draft.steps.length > 0 && cycleDays > 0;
  // 保存済みの状態で判定する(画面で状態を変えただけでは凍結は解けない)。
  const frozen = detail.data ? detail.data.status !== "draft" : false;
  // 承認済は下書きに戻せる(まだ適用していないときだけ。判定はサーバー)。廃止は戻せない。
  const statusOptions =
    detail.data?.status === "retired" ? REGIMEN_STATUS_OPTIONS.filter((o) => o.code !== "draft") : REGIMEN_STATUS_OPTIONS;
  const approver = practitioners.find((p) => p.id === draft.approvedBy);
  const approverName = approver ? practitionerDisplayName(approver) : draft.approvedBy;

  async function handleSave() {
    // 凍結中は内容を送らないので、内容の検証もしない(直せないものを咎めても仕方ない)。
    const message = frozen ? null : validateRegimenDraft(draft);
    setValidationError(message);
    if (message) return;

    const payload = frozen ? operationalPayloadFromDraft(draft) : payloadFromDraft(draft);
    if (savedId === null) {
      const created = await mutations.create.mutateAsync(payload);
      navigate(`/regimens/${created.id}`, { replace: true });
    } else {
      const updated = await mutations.update.mutateAsync({ id: savedId, payload });
      // 採番されたコードや解決された名称を draft に戻す(行の key は作り直る)。
      setDraft(draftFromRegimen(updated));
    }
  }

  async function handleCopy() {
    if (savedId === null) return;
    const copied = await mutations.copy.mutateAsync({ id: savedId });
    navigate(`/regimens/${copied.id}`);
  }

  async function handleDelete() {
    if (savedId === null) return;
    if (!window.confirm(`${draft.name} を削除しますか？（投与内容・基準もすべて削除されます）`)) return;
    await mutations.remove.mutateAsync(savedId);
    navigate("/regimens");
  }

  function handleDepartmentChange(id: string) {
    const department = departments.find((d) => d.id === id);
    setDraft({
      ...draft,
      departmentCode: department ? departmentCode(department) : "",
      departmentName: department ? departmentDisplayName(department) : "",
    });
  }
  const selectedDepartmentId = departments.find((d) => departmentCode(d) === draft.departmentCode)?.id ?? "";

  // ---- 子の更新 ----

  function updateStep(key: number, patch: Partial<RegimenStepDraft>) {
    setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));
  }

  function updateDrug(stepKey: number, drugKey: number, patch: Partial<RegimenDrugDraft>) {
    setDraft((d) => ({
      ...d,
      steps: d.steps.map((s) =>
        s.key === stepKey
          ? { ...s, drugs: s.drugs.map((g) => (g.key === drugKey ? { ...g, ...patch } : g)) }
          : s,
      ),
    }));
  }

  function addMedicine(stepKey: number, medicine: Medicine) {
    const step = draft.steps.find((s) => s.key === stepKey);
    // 種類と算出基準の既定は薬効分類から決める(`defaultDrugSettings`)。どちらも後から直せる。
    const drug = { ...emptyDrugDraft(), ...defaultDrugSettings(medicine, step?.usageType ?? "drip") };
    drug.medicine = { code: medicine.medicine_code, name: medicine.name, unitName: medicine.unit_name ?? "" };
    drug.medicineRetirement = medicineRetirementNote(medicine);
    setDraft((d) => ({
      ...d,
      steps: d.steps.map((s) => (s.key === stepKey ? { ...s, drugs: [...s.drugs, drug] } : s)),
    }));
  }

  function updateLabCriterion(key: number, patch: Partial<RegimenLabCriterionDraft>) {
    setDraft((d) => ({
      ...d,
      labCriteria: d.labCriteria.map((c) => (c.key === key ? { ...c, ...patch } : c)),
    }));
  }

  function updateAdverseEvent(key: number, patch: Partial<RegimenAdverseEventDraft>) {
    setDraft((d) => ({
      ...d,
      adverseEvents: d.adverseEvents.map((a) => (a.key === key ? { ...a, ...patch } : a)),
    }));
  }

  const saving = mutations.create.isPending || mutations.update.isPending;
  const pickerStep = picker && "stepKey" in picker ? draft.steps.find((s) => s.key === picker.stepKey) : undefined;

  if (!isNew && detail.isPending) {
    return (
      <div className="page">
        <p>読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="page regimen-editor">
      <div className="page__header">
        <div className="page__header-title">
          <h1>{isNew ? "レジメンを追加" : "レジメンを編集"}</h1>
          <button
            type="button"
            className="modal__help"
            onClick={() => setGuideOpen(true)}
            aria-label="レジメンマスタの使い方"
            title="レジメンマスタの使い方"
          >
            ?
          </button>
        </div>
        <div className="page__header-actions">
          <Link to="/regimens" className="button">
            戻る
          </Link>
        </div>
      </div>

      <div className="qe-layout">
        <RegimenEditorToc draft={draft} showDayTable={showDayTable} />
        <div>
          {validationError && (
            <div className="error-banner" role="alert" ref={validationErrorRef}>
              <p className="error-banner__line error-banner__line--error">{validationError}</p>
            </div>
          )}
          <ErrorBanner error={detail.error} />
          <div ref={serverErrorRef}>
            <ErrorBanner error={serverError} />
          </div>

          {frozen && (
            <p className="regimen-check__summary regimen-check__summary--out">
              {detail.data?.status === "retired"
                ? "廃止のレジメンは内容を変更できません。直すときは「複製」して新しいレジメンとして作ります。"
                : "承認済のレジメンは内容を変更できません。直すときは「複製」して新しいレジメンとして作り、承認してから、こちらを廃止にします。まだ患者に適用していなければ、状態を下書きに戻して直せます。"}
            </p>
          )}
          {draft.copiedFromCode && (
            <p className="injection-scope__note">
              {`複製元: `}
              <Link to={`/regimens/${draft.copiedFromCode}`}>{draft.copiedFromCode}</Link>
            </p>
          )}

          {/* 内容(オーダーに影響するもの)は承認済・廃止で凍結する(§8.17)。 */}
          <fieldset className="regimen-editor__content" disabled={frozen}>
          {/* ---- 基本情報 ---- */}
          <section id={RE_SECTIONS.basic} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>基本情報</h3>
            </div>
            <div className="lab-order-item__fields">
              <label>
                レジメンコード
                <input
                  type="text"
                  value={draft.regimenCode}
                  onChange={(e) => update("regimenCode", e.target.value)}
                  placeholder={isNew ? "空欄なら自動採番" : undefined}
                  disabled={!isNew}
                />
              </label>
              <label>
                レジメン名
                <input
                  type="text"
                  className="regimen-editor__name"
                  value={draft.name}
                  onChange={(e) => update("name", e.target.value)}
                  placeholder="mFOLFOX6 など"
                />
              </label>
              <label>
                略称
                <input type="text" value={draft.shortName} onChange={(e) => update("shortName", e.target.value)} />
              </label>
              <label>
                カナ(検索用)
                <input type="text" value={draft.nameKana} onChange={(e) => update("nameKana", e.target.value)} />
              </label>
              <label>
                診療科
                <select value={selectedDepartmentId} onChange={(e) => handleDepartmentChange(e.target.value)}>
                  <option value="">未指定</option>
                  {draft.departmentCode && !selectedDepartmentId && (
                    <option value="">{draft.departmentName || draft.departmentCode}</option>
                  )}
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {departmentDisplayName(d)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                治療目的
                <select value={draft.purpose} onChange={(e) => update("purpose", e.target.value as RegimenPurpose | "")}>
                  <option value="">未指定</option>
                  {REGIMEN_PURPOSE_OPTIONS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                実施区分
                <select value={draft.setting} onChange={(e) => update("setting", e.target.value as RegimenSetting | "")}>
                  <option value="">未指定</option>
                  {REGIMEN_SETTING_OPTIONS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                制吐リスク
                <select
                  value={draft.emeticRisk}
                  onChange={(e) => update("emeticRisk", e.target.value as RegimenEmeticRisk | "")}
                >
                  <option value="">未指定</option>
                  {REGIMEN_EMETIC_RISK_OPTIONS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="lab-order-item__fields">
              <label>
                備考
                <input type="text" value={draft.note} onChange={(e) => update("note", e.target.value)} />
              </label>
            </div>
          </section>
          {/* ---- 適応疾患 ---- */}
          <section id={RE_SECTIONS.indications} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>適応疾患</h3>
              <button type="button" onClick={() => setPicker({ kind: "disease" })}>
                病名追加
              </button>
            </div>
            <table className="master-search__table regimen-editor__rows">
              <thead>
                <tr>
                  <th>病名</th>
                  <th className="rad-item__compact">ICD10</th>
                  <th className="rad-item__compact">管理番号</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {draft.indications.map((row) => (
                  <tr key={row.key}>
                    <td>{row.name}</td>
                    <td className="rad-item__compact">{row.icd10}</td>
                    <td className="rad-item__compact">{row.managementNumber}</td>
                    <td className="master-search__actions">
                      <button
                        type="button"
                        className="rp-card__icon-button"
                        onClick={() =>
                          update(
                            "indications",
                            draft.indications.filter((i) => i.key !== row.key),
                          )
                        }
                        title={`${row.name}を削除`}
                        aria-label={`${row.name}を削除`}
                      >
                        <TrashIcon />
                      </button>
                    </td>
                  </tr>
                ))}
                {draft.indications.length === 0 && (
                  <tr>
                    <td colSpan={4} className="master-search__empty">
                      登録がありません
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          {/* ---- スケジュール ---- */}
          <section id={RE_SECTIONS.schedule} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>スケジュール</h3>
            </div>
            <div className="lab-order-item__fields">
              <label>
                投与期間(日)
                <input
                  type="number"
                  min="0"
                  value={draft.treatmentDays}
                  onChange={(e) => update("treatmentDays", e.target.value)}
                />
              </label>
              <label>
                休薬期間(日)
                <input type="number" min="0" value={draft.restDays} onChange={(e) => update("restDays", e.target.value)} />
              </label>
              <div className="regimen-editor__derived">
                1 クール
                <strong>{cycleDays > 0 ? `${cycleDays} 日` : "—"}</strong>
              </div>
              <label>
                予定クール数
                <input
                  type="number"
                  min="1"
                  value={draft.plannedCycles}
                  onChange={(e) => update("plannedCycles", e.target.value)}
                  placeholder="空欄なら継続"
                />
              </label>
            </div>
          </section>

          {/* ---- 投与内容 ---- */}
          <section id={RE_SECTIONS.steps} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>投与内容</h3>
            </div>
            {draft.steps.map((step, index) => (
              <StepCard
                key={step.key}
                step={step}
                index={index}
                count={draft.steps.length}
                onChange={(patch) => updateStep(step.key, patch)}
                onDrugChange={(drugKey, patch) => updateDrug(step.key, drugKey, patch)}
                onRemoveDrug={(drugKey) =>
                  updateStep(step.key, { drugs: step.drugs.filter((g) => g.key !== drugKey) })
                }
                onAddMedicine={() => setPicker({ kind: "medicine", stepKey: step.key })}
                onPickUsage={() => setPicker({ kind: "usage", stepKey: step.key })}
                onMove={(delta) => update("steps", moveItem(draft.steps, index, delta))}
                onRemove={() =>
                  update(
                    "steps",
                    draft.steps.filter((s) => s.key !== step.key),
                  )
                }
              />
            ))}
            <div className="lab-order-item__actions">
              <button type="button" onClick={() => update("steps", [...draft.steps, emptyStepDraft("drip")])}>
                ＋ 注射のステップ
              </button>
              <button type="button" onClick={() => update("steps", [...draft.steps, emptyStepDraft("oral")])}>
                ＋ 内服のステップ
              </button>
            </div>
          </section>

          {/* ---- Day 表 ---- */}
          {showDayTable && <DayTable steps={draft.steps} cycleDays={cycleDays} />}

          {/* ---- 適応基準 ---- */}
          <section id={RE_SECTIONS.criteria} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>適応基準(検査結果値)</h3>
              <button type="button" onClick={() => update("labCriteria", [...draft.labCriteria, emptyLabCriterionDraft()])}>
                検査基準追加
              </button>
            </div>
            <div className="lab-order-item__table-wrap">
              <table className="master-search__table regimen-editor__rows">
                <thead>
                  <tr>
                    <th className="rad-item__compact">区分</th>
                    <th>検査項目・備考</th>
                    <th className="rad-item__compact">項目コード・分析物</th>
                    <th className="rad-item__compact">単位</th>
                    <th className="rad-item__compact">下限・上限</th>
                    <th className="rad-item__compact">定性</th>
                    <th className="rad-item__compact">有効日数</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {draft.labCriteria.map((row) => (
                    <tr key={row.key}>
                      <td className="rad-item__compact">
                        <select
                          className="regimen-editor__category-input"
                          value={row.category}
                          onChange={(e) =>
                            updateLabCriterion(row.key, {
                              category: e.target.value as RegimenLabCriterionDraft["category"],
                            })
                          }
                        >
                          {REGIMEN_LAB_CATEGORY_OPTIONS.map((o) => (
                            <option key={o.code} value={o.code}>
                              {o.display}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="regimen-editor__pick">
                          <input
                            type="text"
                            value={row.itemName}
                            onChange={(e) => updateLabCriterion(row.key, { itemName: e.target.value })}
                            placeholder="好中球数 / CCr など"
                          />
                          <button
                            type="button"
                            className="rp-card__compact-button"
                            onClick={() => setPicker({ kind: "lab", criterionKey: row.key })}
                          >
                            選択
                          </button>
                        </div>
                        <input
                          type="text"
                          className="regimen-editor__second-input"
                          value={row.note}
                          onChange={(e) => updateLabCriterion(row.key, { note: e.target.value })}
                          placeholder="備考"
                          aria-label="備考"
                        />
                      </td>
                      <td className="rad-item__compact">
                        <input
                          type="text"
                          className="regimen-editor__item-code-input"
                          value={row.resultItemCode}
                          onChange={(e) => updateLabCriterion(row.key, { resultItemCode: e.target.value })}
                          placeholder="項目コード"
                          aria-label="項目コード"
                        />
                        <input
                          type="text"
                          className="regimen-editor__item-code-input regimen-editor__second-input"
                          value={row.analyteCode}
                          onChange={(e) => updateLabCriterion(row.key, { analyteCode: e.target.value })}
                          placeholder="JLAC11"
                          aria-label="分析物"
                        />
                      </td>
                      <td className="rad-item__compact">
                        <input
                          type="text"
                          className="regimen-editor__unit-input"
                          value={row.unit}
                          onChange={(e) => updateLabCriterion(row.key, { unit: e.target.value })}
                        />
                      </td>
                      <td className="rad-item__compact">
                        <input
                          type="number"
                          step="any"
                          className="regimen-editor__num-input"
                          value={row.lowerLimit}
                          onChange={(e) => updateLabCriterion(row.key, { lowerLimit: e.target.value })}
                          placeholder="下限"
                          aria-label="下限"
                        />
                        <input
                          type="number"
                          step="any"
                          className="regimen-editor__num-input regimen-editor__second-input"
                          value={row.upperLimit}
                          onChange={(e) => updateLabCriterion(row.key, { upperLimit: e.target.value })}
                          placeholder="上限"
                          aria-label="上限"
                        />
                      </td>
                      <td className="rad-item__compact">
                        <select
                          className="regimen-editor__unit-input"
                          value={row.expectedResult}
                          onChange={(e) =>
                            updateLabCriterion(row.key, {
                              expectedResult: e.target.value as RegimenLabCriterionDraft["expectedResult"],
                            })
                          }
                        >
                          <option value="">-</option>
                          {REGIMEN_EXPECTED_RESULT_OPTIONS.map((o) => (
                            <option key={o.code} value={o.code}>
                              {o.display}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="rad-item__compact">
                        <input
                          type="number"
                          min={1}
                          className="regimen-editor__unit-input"
                          value={row.validDays}
                          onChange={(e) => updateLabCriterion(row.key, { validDays: e.target.value })}
                          placeholder="7"
                        />
                      </td>
                      <td className="master-search__actions">
                        <button
                          type="button"
                          className="rp-card__icon-button"
                          onClick={() =>
                            update(
                              "labCriteria",
                              draft.labCriteria.filter((c) => c.key !== row.key),
                            )
                          }
                          title="検査値の基準を削除"
                          aria-label="検査値の基準を削除"
                        >
                          <TrashIcon />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {draft.labCriteria.length === 0 && (
                    <tr>
                      <td colSpan={8} className="master-search__empty">
                        登録がありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="regimen-editor__texts">
              <label>
                適応の補足
                <textarea
                  rows={3}
                  value={draft.indicationNote}
                  onChange={(e) => update("indicationNote", e.target.value)}
                />
              </label>
              <label>
                中止基準
                <textarea
                  rows={3}
                  value={draft.discontinuationCriteria}
                  onChange={(e) => update("discontinuationCriteria", e.target.value)}
                />
              </label>
              <label>
                減量基準
                <textarea
                  rows={3}
                  value={draft.doseReductionCriteria}
                  onChange={(e) => update("doseReductionCriteria", e.target.value)}
                />
              </label>
            </div>
          </section>

          {/* ---- 副作用 ---- */}
          <section id={RE_SECTIONS.adverseEvents} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>副作用</h3>
              <button
                type="button"
                onClick={() => update("adverseEvents", [...draft.adverseEvents, emptyAdverseEventDraft()])}
              >
                副作用追加
              </button>
            </div>
            <table className="master-search__table regimen-editor__rows">
              <thead>
                <tr>
                  <th>用語(CTCAE)</th>
                  <th className="rad-item__compact">Grade</th>
                  <th>対処</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {draft.adverseEvents.map((row) => (
                  <tr key={row.key}>
                    <td>
                      <div className="regimen-editor__with-picker">
                        <input
                          type="text"
                          value={row.term}
                          onChange={(e) => updateAdverseEvent(row.key, { term: e.target.value })}
                          placeholder="末梢性感覚ニューロパチー など"
                        />
                        <button
                          type="button"
                          className="rp-card__compact-button"
                          onClick={() => setPicker({ kind: "ctcae", adverseEventKey: row.key })}
                        >
                          選択
                        </button>
                      </div>
                    </td>
                    <td className="rad-item__compact">
                      <select value={row.grade} onChange={(e) => updateAdverseEvent(row.key, { grade: e.target.value })}>
                        <option value="">—</option>
                        {CTCAE_GRADE_OPTIONS.map((g) => (
                          <option key={g} value={g}>
                            Grade {g}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="text"
                        value={row.note}
                        onChange={(e) => updateAdverseEvent(row.key, { note: e.target.value })}
                      />
                    </td>
                    <td className="master-search__actions">
                      <button
                        type="button"
                        className="rp-card__icon-button"
                        onClick={() =>
                          update(
                            "adverseEvents",
                            draft.adverseEvents.filter((a) => a.key !== row.key),
                          )
                        }
                        title="有害事象を削除"
                        aria-label="有害事象を削除"
                      >
                        <TrashIcon />
                      </button>
                    </td>
                  </tr>
                ))}
                {draft.adverseEvents.length === 0 && (
                  <tr>
                    <td colSpan={4} className="master-search__empty">
                      登録がありません
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          {/* ---- 参考文献 ---- */}
          <section id={RE_SECTIONS.references} className="lab-order-item__section lab-order-item__section--tail">
            <div className="lab-order-item__section-head">
              <h3>参考文献</h3>
            </div>
            <div className="regimen-editor__texts">
              <label>
                <textarea
                  rows={3}
                  value={draft.referencesNote}
                  onChange={(e) => update("referencesNote", e.target.value)}
                  placeholder="論文・ガイドライン・添付文書など(1 行 1 件)"
                />
              </label>
            </div>
          </section>

          </fieldset>

          {/* ---- 運用(凍結中も動かせる。使うのをやめる・並び順を変える操作) ---- */}
          <section id={RE_SECTIONS.operation} className="lab-order-item__section">
            <div className="lab-order-item__section-head">
              <h3>運用</h3>
            </div>
            <div className="lab-order-item__fields">
              <label>
                状態
                <select value={draft.status} onChange={(e) => update("status", e.target.value as RegimenStatus)}>
                  {statusOptions.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </label>
              {/* 承認日・承認者はサーバーが入れる(承認した人と日を後から書き換えさせない)。 */}
              <div className="regimen-editor__derived">
                承認
                <strong>{draft.approvedOn ? `${draft.approvedOn}${approverName ? ` / ${approverName}` : ""}` : "—"}</strong>
              </div>
              <label>
                有効開始日
                <input type="date" value={draft.validFrom} onChange={(e) => update("validFrom", e.target.value)} />
              </label>
              <label>
                有効終了日
                <input type="date" value={draft.validTo} onChange={(e) => update("validTo", e.target.value)} />
              </label>
              <label>
                表示順
                <input
                  type="number"
                  value={draft.displayOrder}
                  onChange={(e) => update("displayOrder", e.target.value)}
                />
              </label>
            </div>
          </section>

          <div className="lab-order-item__actions regimen-editor__footer">
            <button type="button" onClick={handleSave} disabled={saving}>
              保存
            </button>
            {savedId !== null && (
              <>
                <button type="button" onClick={handleCopy} disabled={mutations.copy.isPending}>
                  複製
                </button>
                {/* 外部公開用の帳票は、保存済みの承認済レジメンだけ。 */}
                {detail.data?.status === "approved" && (
                  <button type="button" onClick={() => window.open(regimenPublicPdfUrl(savedId), "_blank", "noopener")}>
                    公開用PDF
                  </button>
                )}
                {/* 保存済みの内容を FHIR(PlanDefinition + ActivityDefinition)で書き出す。 */}
                {detail.data && (
                  <button type="button" onClick={() => downloadRegimenFhirBundle(detail.data)}>
                    FHIR出力
                  </button>
                )}
                {/* 削除できるのは下書きだけ(承認済・廃止は施設の記録で、適用が指している)。 */}
                {!frozen && (
                  <button type="button" onClick={handleDelete} disabled={mutations.remove.isPending}>
                    削除
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {picker?.kind === "disease" && (
        <DiseaseSearchModal
          onSelect={(disease: Disease) => {
            setPicker(null);
            if (draft.indications.some((i) => i.managementNumber === disease.management_number)) return;
            update("indications", [
              ...draft.indications,
              {
                key: newDraftKey(),
                managementNumber: disease.management_number,
                name: disease.name,
                icd10: disease.icd10_2013 ?? "",
              },
            ]);
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {picker?.kind === "medicine" && (
        <MedicineSearchModal
          title={pickerStep?.usageType === "oral" ? "内服薬を選択" : "注射薬を選択"}
          dosageForm={pickerStep?.usageType === "oral" ? "1" : "4"}
          formularyPick={{ dosageForm: pickerStep?.usageType === "oral" ? "1" : "4" }}
          onSelect={(medicine: Medicine) => {
            setPicker(null);
            addMedicine(picker.stepKey, medicine);
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {picker?.kind === "usage" && (
        <UsageSearchModal
          initialFilters={{ basicUsageCategory: "内服" }}
          onSelect={(usage: MedicineUsage) => {
            setPicker(null);
            updateStep(picker.stepKey, { usage: { code: usage.usage_code, name: usage.usage_name } });
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {picker?.kind === "ctcae" && (
        <CtcaeTermSearchModal
          onSelect={(term: CtcaeTerm) => {
            setPicker(null);
            updateAdverseEvent(picker.adverseEventKey, { term: term.term_ja });
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {picker?.kind === "lab" && (
        <LabResultItemSearchModal
          onSelect={(item: LabResultItem) => {
            setPicker(null);
            updateLabCriterion(picker.criterionKey, labCriterionPatchOf(item));
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {guideOpen && <RegimenGuide onClose={() => setGuideOpen(false)} />}
    </div>
  );
}

// ---- 投与ステップ ----

interface StepCardProps {
  step: RegimenStepDraft;
  index: number;
  count: number;
  onChange: (patch: Partial<RegimenStepDraft>) => void;
  onDrugChange: (drugKey: number, patch: Partial<RegimenDrugDraft>) => void;
  onRemoveDrug: (drugKey: number) => void;
  onAddMedicine: () => void;
  onPickUsage: () => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}

function StepCard({
  step,
  index,
  count,
  onChange,
  onDrugChange,
  onRemoveDrug,
  onAddMedicine,
  onPickUsage,
  onMove,
  onRemove,
}: StepCardProps) {
  const oral = step.usageType === "oral";
  const drip = step.usageType === "drip";
  // 薬剤はコードと名称しか持たないので、フォーミュラリの順位は群の一覧から引く。
  const formularyRank = useFormularyRankLookup();
  // 適用画面は基準の単位で換算行を引くので、単位は換算マスタにあるものから選ばせる。
  const conversions = useMedicineDoseFactors(step.drugs.flatMap((d) => (d.medicine ? [d.medicine.code] : [])));

  function handleUsageTypeChange(usageType: RegimenStepDraft["usageType"]) {
    const patch: Partial<RegimenStepDraft> = { usageType };
    if (usageType === "oral") {
      patch.routeCode = "";
      patch.methodCode = "";
      patch.lineCode = "";
    } else if (!step.routeCode) {
      patch.routeCode = "IV";
    }
    // 用量表は 1 日の回数が決まる内服でしか使えない。
    if (usageType !== "oral") {
      patch.drugs = step.drugs.map((d) => (d.doseBasis === "table" ? { ...d, doseBasis: "bsa" } : d));
    }
    onChange(patch);
  }

  return (
    <section id={regimenStepAnchorId(step.key)} className="regimen-step">
      <div className="regimen-step__head">
        {/* 番号は見出し欄のラベル位置に置き、投与日・用法種別のラベルと高さを揃える。 */}
        <label className="regimen-step__field regimen-step__name-field">
          {index + 1}
          <input
            type="text"
            className="regimen-step__name"
            value={step.name}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="見出し(前投薬 / オキサリプラチン など)"
          />
        </label>
        <label className="regimen-step__field">
          投与日
          <input
            type="text"
            className="regimen-step__days"
            value={step.daysText}
            onChange={(e) => onChange({ daysText: e.target.value })}
            placeholder="1, 8, 15"
          />
        </label>
        <label className="regimen-step__field">
          用法種別
          <select
            value={step.usageType}
            onChange={(e) => handleUsageTypeChange(e.target.value as RegimenStepDraft["usageType"])}
          >
            {REGIMEN_STEP_USAGE_TYPE_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        <span className="regimen-step__tools">
          <button
            type="button"
            className="rp-card__icon-button"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            title="上へ"
            aria-label="上へ"
          >
            ↑
          </button>
          <button
            type="button"
            className="rp-card__icon-button"
            onClick={() => onMove(1)}
            disabled={index === count - 1}
            title="下へ"
            aria-label="下へ"
          >
            ↓
          </button>
          <button
            type="button"
            className="rp-card__icon-button"
            onClick={onRemove}
            title="ステップを削除"
            aria-label="ステップを削除"
          >
            <TrashIcon />
          </button>
        </span>
      </div>

      <table className="master-search__table regimen-editor__rows regimen-step__drugs">
        {/* 医薬品名は長く、他の入力欄と同じ行に置くと必ず折り返す。薬剤 1 件を
            2 行(1 行目 = 医薬品名、2 行目 = 種類ほかの入力)に分け、行の組は
            tbody で括って区切りを見せる。 */}
        <thead>
          <tr>
            <th className="rad-item__compact">種類</th>
            <th className="rad-item__compact">算出基準</th>
            <th className="rad-item__compact">基準値</th>
            <th className="rad-item__compact">単位</th>
            <th className="rad-item__compact">上限値</th>
            <th>コメント</th>
            <th></th>
          </tr>
        </thead>
        {step.drugs.map((drug) => (
          <tbody key={drug.key} className="regimen-drug">
            <tr className="regimen-drug__name">
              <td colSpan={7}>
                {drug.medicine?.name}
                {drug.medicine?.unitName && (
                  <span className="lab-order-item__code">（{drug.medicine.unitName}）</span>
                )}
                {drug.medicine && (
                  <FormularyMark
                    medicine={{ formulary_rank: formularyRank(drug.medicine.code) }}
                  />
                )}
                {/* 削除・経過措置の薬剤は承認できない(§8.17)。選んだ時点で気付けるように印を出す。 */}
                {drug.medicineRetirement && (
                  <span className="injection-worklist__reduced" title="承認できません。現行の医薬品に差し替えてください">
                    {drug.medicineRetirement}
                  </span>
                )}
              </td>
            </tr>
            <tr>
              <td className="rad-item__compact">
                <select
                  value={drug.drugRole}
                  onChange={(e) => onDrugChange(drug.key, { drugRole: e.target.value as RegimenDrugDraft["drugRole"] })}
                >
                  {REGIMEN_DRUG_ROLE_OPTIONS.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </td>
              <td className="rad-item__compact">
                <select
                  value={drug.doseBasis}
                  onChange={(e) => {
                    const doseBasis = e.target.value as RegimenDrugDraft["doseBasis"];
                    onDrugChange(drug.key, {
                      doseBasis,
                      // 製剤単位に切り替えたら単位は薬価算定単位、それ以外は mg を既定にする。
                      doseUnit:
                        doseBasis === "unit"
                          ? (drug.medicine?.unitName ?? "")
                          : drug.doseBasis === "unit"
                            ? "mg"
                            : drug.doseUnit,
                      ...(doseBasis === "table" && drug.doseTable.length === 0
                        ? { doseTable: emptyDoseTableDraft() }
                        : {}),
                    });
                  }}
                >
                  {REGIMEN_DOSE_BASIS_OPTIONS.filter((o) => oral || o.code !== "table").map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.display}
                    </option>
                  ))}
                </select>
              </td>
              <td className="rad-item__compact">
                {drug.doseBasis !== "table" && (
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="regimen-editor__num-input"
                    value={drug.doseValue}
                    onChange={(e) => onDrugChange(drug.key, { doseValue: e.target.value })}
                  />
                )}
              </td>
              <td className="rad-item__compact">
                <DoseUnitInput
                  value={drug.doseUnit}
                  // 製剤単位が基準なら単位は薬価算定単位そのもので、換算を通らない。
                  units={
                    drug.doseBasis === "unit" || !drug.medicine
                      ? undefined
                      : conversions.data?.factors.get(drug.medicine.code)
                  }
                  onChange={(doseUnit) => onDrugChange(drug.key, { doseUnit })}
                />
                <span className="regimen-editor__suffix">{doseUnitSuffix(drug.doseBasis, drug.doseUnit)}</span>
              </td>
              <td className="rad-item__compact">
                {drug.doseBasis !== "table" && (
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="regimen-editor__num-input"
                    value={drug.doseMax}
                    onChange={(e) => onDrugChange(drug.key, { doseMax: e.target.value })}
                  />
                )}
              </td>
              <td>
                <input
                  type="text"
                  value={drug.note}
                  onChange={(e) => onDrugChange(drug.key, { note: e.target.value })}
                />
              </td>
              <td className="master-search__actions">
                <button
                  type="button"
                  className="rp-card__icon-button"
                  onClick={() => onRemoveDrug(drug.key)}
                  title="薬剤を削除"
                  aria-label="薬剤を削除"
                >
                  <TrashIcon />
                </button>
              </td>
            </tr>
            {drug.doseBasis === "table" && (
              <tr>
                <td colSpan={7}>
                  <RegimenDoseTableEditor
                    levels={drug.doseTable}
                    unit={drug.doseUnit}
                    times={dailyTimesOf(step.usage?.code)}
                    factor={
                      (drug.medicine && conversions.data?.factors.get(drug.medicine.code)?.get(drug.doseUnit)) || null
                    }
                    packUnit={drug.medicine?.unitName ?? ""}
                    onChange={(doseTable) => onDrugChange(drug.key, { doseTable })}
                  />
                </td>
              </tr>
            )}
          </tbody>
        ))}
        {step.drugs.length === 0 && (
          <tbody>
            <tr>
              <td colSpan={7} className="master-search__empty">
                薬剤がありません
              </td>
            </tr>
          </tbody>
        )}
      </table>
      <div className="lab-order-item__actions">
        <button type="button" className="rp-card__compact-button" onClick={onAddMedicine}>
          ＋ 医薬品
        </button>
      </div>
      {/* 用法は処方・注射のオーダー画面と同じく医薬品の下に置く。 */}
      {!oral && (
        <div className="injection-usage regimen-step__usage">
        {!oral && (
          <>
            <label>
              投与経路
              <select
                value={step.routeCode}
                onChange={(e) =>
                  onChange({
                    routeCode: e.target.value,
                    methodCode: methodForRoute(e.target.value, step.methodCode),
                  })
                }
              >
                <option value="">未指定</option>
                {ROUTE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              手技
              <select value={step.methodCode} onChange={(e) => onChange({ methodCode: e.target.value })}>
                <option value="">未指定</option>
                {METHOD_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              ライン
              <select value={step.lineCode} onChange={(e) => onChange({ lineCode: e.target.value })}>
                <option value="">未指定</option>
                {LINE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {drip && (
          <>
            <label>
              点滴時間(分)
              <input
                type="number"
                min="1"
                value={step.infusionMinutes}
                onChange={(e) => onChange({ infusionMinutes: e.target.value })}
              />
            </label>
            <label>
              投与速度(mL/h)
              <input
                type="number"
                min="0"
                step="0.1"
                value={step.rate}
                onChange={(e) => onChange({ rate: e.target.value })}
                placeholder="指定時のみ"
              />
            </label>
          </>
        )}
        {!oral && (
          <label>
            器材
            <input
              type="text"
              value={step.deviceNote}
              onChange={(e) => onChange({ deviceNote: e.target.value })}
              placeholder="インラインフィルター / 遮光 など"
            />
          </label>
        )}
        </div>
      )}
      {oral && (
        <div className="rp-card__usage regimen-step__oral-usage">
          <span className="rp-card__usage-label">用法</span>
          <div className="rp-card__usage-row">
            <button type="button" className="rp-card__compact-button" onClick={onPickUsage}>
              {step.usage ? "用法変更" : "用法選択"}
            </button>
            {step.usage ? (
              <span className="rp-card__usage-value">{step.usage.name || step.usage.code}</span>
            ) : (
              <span className="rp-card__usage-value rp-card__usage-value--empty">未選択</span>
            )}
            <span className="rp-card__dose-count">
              <span className="rp-card__dose-count-label">投与日数</span>
              <input
                type="number"
                min="1"
                className="rp-card__dose-count-input"
                value={step.doseDays}
                onChange={(e) => onChange({ doseDays: e.target.value })}
              />
              <span className="rp-card__dose-count-suffix">日分</span>
            </span>
          </div>
        </div>
      )}
      <label className="regimen-step__note-field">
        投与時注意
        <input
          type="text"
          value={step.note}
          onChange={(e) => onChange({ note: e.target.value })}
          placeholder="血管外漏出注意 / 冷感刺激を避ける など"
        />
      </label>
    </section>
  );
}

// ---- Day 表 ----

// 1 クールの各日にどのステップが入るかを ● で示す(入力確認用、保存しない)。
// 内服は開始相対日から投与日数ぶんを連続で塗る。
/**
 * 基準の単位。換算マスタに行がある薬剤はその入力単位から選ぶ。保存済みの値が
 * 換算に無ければ(綴り違いなど)書き換えずに選択肢に残し、承認の検証で止める。
 * 換算行が 1 行も無い薬剤は自由入力(下書きを作れるように)。
 */
function DoseUnitInput({
  value,
  units,
  onChange,
}: {
  value: string;
  units: Map<string, number> | undefined;
  onChange: (value: string) => void;
}) {
  if (!units || units.size === 0) {
    return (
      <input
        type="text"
        className="regimen-editor__unit-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  const options = [...units.keys()];
  if (value && !units.has(value)) options.unshift(value);
  return (
    <select className="regimen-editor__unit-input" value={value} onChange={(e) => onChange(e.target.value)}>
      {!value && <option value=""></option>}
      {options.map((unit) => (
        <option key={unit} value={unit}>
          {unit}
        </option>
      ))}
    </select>
  );
}

function DayTable({ steps, cycleDays }: { steps: RegimenStepDraft[]; cycleDays: number }) {
  const days = Array.from({ length: cycleDays }, (_, i) => i + 1);
  const marks = steps.map((step) => {
    const set = new Set<number>();
    for (const d of parseDays(step.daysText)) {
      if (!Number.isInteger(d) || d < 1) continue;
      const span = step.usageType === "oral" ? Math.max(1, Number(step.doseDays) || 1) : 1;
      for (let i = 0; i < span; i += 1) set.add(d + i);
    }
    return set;
  });

  return (
    <section id={RE_SECTIONS.dayTable} className="lab-order-item__section">
      <div className="lab-order-item__section-head">
        <h3>Day 表</h3>
      </div>
      <div className="lab-order-item__table-wrap">
        <table className="master-search__table regimen-day-table">
          <thead>
            <tr>
              <th>ステップ</th>
              {days.map((d) => (
                <th key={d} className="regimen-day-table__day">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {steps.map((step, i) => (
              <tr key={step.key}>
                {/* 薬剤名まで出すと横に長く、日の列が押し出される。名前だけにする。 */}
                <td className="regimen-day-table__label">
                  {i + 1}. {step.name}
                </td>
                {days.map((d) => (
                  <td
                    key={d}
                    className={`regimen-day-table__day${marks[i].has(d) ? " regimen-day-table__day--on" : ""}`}
                  >
                    {marks[i].has(d) ? "●" : ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
