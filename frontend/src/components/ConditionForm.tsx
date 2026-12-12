import { makeFieldUpdater } from "../lib/form";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import type { Disease } from "../api/masterClient";
import {
  applyFavoriteCondition,
  CATEGORY_LABELS,
  conditionBaseName,
  conditionDisplayName,
  emptyConditionForm,
  favoriteConditionBody,
  invalidParentIds,
  OUTCOME_OPTIONS,
  problemLabel,
  type ConditionCategory,
  type ConditionFormValues,
  type DiseaseInputMode,
  type FavoriteConditionBody,
  type OutcomeCode,
} from "../fhir/conditionHelpers";
import { isDeciduous } from "../fhir/oralExamHelpers";
import { useBulkStartDate } from "../hooks/useBulkStartDate";
import { useDefinitionOwners } from "../hooks/useDefinitionOwners";
import { ConditionDiseaseFields, type DiseaseFieldValues } from "./ConditionDiseaseFields";
import { ErrorBanner } from "./ErrorBanner";
import { DiseaseSearchModal } from "./DiseaseSearchModal";
import { FavoriteConditionEditorModal } from "./FavoriteConditionEditorModal";
import { FavoriteConditionPickerModal } from "./FavoriteConditionPickerModal";
import { ToothIcon } from "./icons/ToothIcon";
import { ToothNotation } from "./ToothNotation";
import { ToothPicker } from "./ToothPicker";

interface ConditionFormProps {
  initialValues?: ConditionFormValues;
  onSubmit: (values: ConditionFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /** 関連(親・引き継ぎ先)の候補にする、この患者の既存プロブレム。 */
  problems?: fhir4.Condition[];
  /** 編集中のプロブレム自身の id。自分と配下を候補から外すのに使う。 */
  selfId?: string;
  /**
   * オーダーセットへの登録(患者なし)。経過(開始日・終了日・転帰)とプロブレムの関連は
   * 患者のものなので出さず、開始日の検証も外す。
   */
  setMode?: boolean;
  /** 送信ボタンを出さない(オーダーセットが外から一括 submit する)。 */
  hideSubmit?: boolean;
  /** セット適用日。変わったときだけ開始日に入れる。 */
  bulkStartDate?: string;
}

type ModalState =
  | { kind: "disease" }
  | { kind: "favorite" }
  | { kind: "favorite-save"; body: FavoriteConditionBody }
  | null;

export function ConditionForm({
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  problems = [],
  selfId,
  setMode = false,
  hideSubmit = false,
  bulkStartDate,
}: ConditionFormProps) {
  const [values, setValues] = useState<ConditionFormValues>(initialValues ?? emptyConditionForm);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [pickingTeeth, setPickingTeeth] = useState(false);
  const [showDeciduous, setShowDeciduous] = useState(() => (initialValues?.teeth ?? []).some(isDeciduous));
  const teeth = values.teeth ?? [];

  const update = makeFieldUpdater(setValues);
  useBulkStartDate(bulkStartDate, (date) => update("startDate", date));
  // 「頻用登録」は保存先(院内共通・診療科・自分)に書ける人にだけ出す(administrator には出ない)。
  const { owners } = useDefinitionOwners("自分の頻用病名");
  const canSaveFavorite = owners.some((o) => o.scope !== "team" && o.canEdit);

  // フリー入力では修飾語(疑い病名を含む)と主病名を使わないので、切り替えたときに落とす。
  // 残したまま隠すと、画面に出ていない語や印が付いたまま保存されてしまう。
  function selectDiseaseMode(mode: DiseaseInputMode) {
    setValues((v) =>
      mode === "free"
        ? { ...v, diseaseMode: mode, prefixModifiers: [], postfixModifiers: [], mainDiagnosis: false }
        : { ...v, diseaseMode: mode },
    );
  }

  function handleDiseaseSelect(disease: Disease) {
    update("disease", disease);
    setModal(null);
  }

  function handleFavoriteSelect(body: FavoriteConditionBody) {
    setValues((v) => applyFavoriteCondition(v, body));
    setModal(null);
  }

  function updateDiseaseFields(patch: Partial<DiseaseFieldValues>) {
    setValues((v) => ({ ...v, ...patch }));
  }

  function openFavoriteSave() {
    const body = favoriteConditionBody(values);
    if (body) setModal({ kind: "favorite-save", body });
  }

  // 引き継ぎ先を指定したら、そのプロブレムは追わなくなるので転帰も閉じる
  // (画面上で転帰欄も変わるので、勝手に閉じられたことが見える)。
  function addSuccessor(id: string) {
    if (!id) return;
    setValues((v) => ({
      ...v,
      succeededByIds: v.succeededByIds.includes(id) ? v.succeededByIds : [...v.succeededByIds, id],
      outcome: v.outcome === "active" ? "inactive" : v.outcome,
    }));
  }

  function removeSuccessor(id: string) {
    setValues((v) => ({ ...v, succeededByIds: v.succeededByIds.filter((x) => x !== id) }));
  }

  function validate(): string | null {
    if (!conditionBaseName(values)) {
      return values.diseaseMode === "free"
        ? "病名を入力してください。"
        : "病名を選択してください。";
    }
    // 歯式と歯科の部位の修飾語(区分 9)を両方付けると部位が二重になる。
    if (teeth.length && values.prefixModifiers.some((m) => m.modifier_category?.charAt(1) === "9")) {
      return "歯式を選んだ病名には歯科の部位の修飾語を付けないでください。";
    }
    if (!setMode && !values.startDate) return "開始日は必須です。";
    if (values.endDate && values.endDate < values.startDate) {
      return "終了日は開始日以降の日付を入力してください。";
    }
    if (values.endDate && values.outcome === "active") {
      return "終了日を入力した場合は、転帰区分を軽快・治癒・中止のいずれかにしてください。";
    }
    return null;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const error = validate();
    if (error) {
      setValidationError(error);
      return;
    }
    setValidationError(null);
    onSubmit(values);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // input 上での Enter による暗黙の form submit を抑止する。
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
    }
  }

  // 自分自身と自分の配下は、親にすると参照が輪になるので候補から外す。
  const excludedIds = selfId ? invalidParentIds(problems, selfId) : new Set<string>();
  const relationOptions = problems.filter((p) => p.id && !excludedIds.has(p.id));
  const problemLabelOf = (id: string) => {
    const found = problems.find((p) => p.id === id);
    return found ? problemLabel(found) : "(削除済み)";
  };

  const freeName = values.diseaseMode === "free" ? conditionDisplayName(values) : "";

  // 歯の部位。患者ごとの値なのでオーダーセットの登録では出さない。
  const teethField = setMode ? undefined : (
    <div className="condition-form__teeth">
      <span className="condition-form__teeth-label">部位</span>
      <div className="condition-form__teeth-row">
        <button
          type="button"
          className={`rp-card__compact-button oral-exam__teeth-button${pickingTeeth ? " is-active" : ""}`}
          aria-pressed={pickingTeeth}
          onClick={() => setPickingTeeth((open) => !open)}
        >
          <ToothIcon />
          歯式
        </button>
        {pickingTeeth && (
          <label className="qe-item__checkbox">
            <input
              type="checkbox"
              checked={showDeciduous}
              onChange={(e) => setShowDeciduous(e.target.checked)}
            />
            乳歯
          </label>
        )}
        <ToothNotation codes={teeth} />
      </div>
      {pickingTeeth && (
        <ToothPicker
          selected={teeth}
          onChange={(toothCodes) => update("teeth", toothCodes)}
          showDeciduous={showDeciduous}
        />
      )}
    </div>
  );

  return (
    <form className="prescription-form" onSubmit={handleSubmit} onKeyDown={handleKeyDown}>
      {validationError && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={submitError} reveal />

      <fieldset>
        <legend>病名</legend>

        {/* 区分。プロブレム(POMR のプロブレムリストに載る)・既往歴(基礎データ。
            プロブレムリストには載せない)・保険病名(レセプト用)を同じ Condition で
            区分管理する。ラジオの横並びは診療記録フォームと同じ形。 */}
        <div className="clinical-note-form__mode">
          <span className="clinical-note-form__mode-legend">区分</span>
          <div className="clinical-note-form__mode-options">
            {(["billing", "problem", "past"] as const).map((category) => (
              <label className="clinical-note-form__mode-option" key={category}>
                <input
                  type="radio"
                  name="condition-category"
                  checked={values.category === category}
                  onChange={() => update("category", category as ConditionCategory)}
                />
                {CATEGORY_LABELS[category]}
              </label>
            ))}
          </div>
        </div>

        {/* 入力方法。頻用病名は保存済みの病名+修飾語の組み合わせから選ぶ(選んだ後はマスタと同じ)。
            既往歴のように具体的な傷病名が分からない場合はフリー入力を使う
            (レセプトに使うコードは付かないので、保険病名では原則マスタから選ぶ)。 */}
        <div className="clinical-note-form__mode condition-form__input-mode">
          <span className="clinical-note-form__mode-legend">入力方法</span>
          <div className="clinical-note-form__mode-options">
            {(
              [
                ["master", "病名マスタ"],
                ["favorite", "頻用病名"],
                ["free", "フリー入力"],
              ] as const
            ).map(([mode, label]) => (
              <label className="clinical-note-form__mode-option" key={mode}>
                <input
                  type="radio"
                  name="condition-disease-mode"
                  checked={values.diseaseMode === mode}
                  onChange={() => selectDiseaseMode(mode)}
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        {values.diseaseMode === "free" ? (
          <div className="condition-form__row">
            <label className="condition-form__free-text">
              病名
              <input
                type="text"
                value={values.freeText}
                maxLength={100}
                placeholder="例: 虫垂炎(詳細不明)"
                onChange={(e) => update("freeText", e.target.value)}
              />
            </label>
          </div>
        ) : (
          <div className="condition-form__row">
            <label>
              病名
              {values.disease ? (
                <span className="rp-card__usage-value">{values.disease.name}</span>
              ) : (
                <span className="rp-card__usage-value rp-card__usage-value--empty">未選択</span>
              )}
            </label>
            {values.diseaseMode === "favorite" ? (
              <button type="button" onClick={() => setModal({ kind: "favorite" })}>
                頻用病名選択
              </button>
            ) : (
              <button type="button" onClick={() => setModal({ kind: "disease" })}>
                {values.disease ? "病名変更" : "病名選択"}
              </button>
            )}
          </div>
        )}

        {/* 修飾語はマスタの病名に付けるものなので、フリー入力では出さない。 */}
        {values.diseaseMode !== "free" && (
          <ConditionDiseaseFields
            values={values}
            onChange={updateDiseaseFields}
            siteField={teethField}
            flagField={
              values.category === "billing" && !setMode ? (
                <label className="qe-item__checkbox">
                  <input
                    type="checkbox"
                    checked={values.mainDiagnosis ?? false}
                    onChange={(e) => update("mainDiagnosis", e.target.checked)}
                  />
                  主病名
                </label>
              ) : undefined
            }
            previewAction={
              canSaveFavorite && values.disease ? (
                <button type="button" className="rp-card__compact-button" onClick={openFavoriteSave}>
                  頻用登録
                </button>
              ) : undefined
            }
          />
        )}

        {values.diseaseMode === "free" && teethField}

        {freeName && (
          <p className="condition-form__preview">
            登録される病名: <strong>{freeName}</strong> (コードなし)
          </p>
        )}
      </fieldset>

      {!setMode && (
        <fieldset>
          <legend>経過</legend>
          <label>
            開始日
            <input
              type="date"
              value={values.startDate}
              onChange={(e) => update("startDate", e.target.value)}
            />
          </label>
          <label>
            終了日
            <input type="date" value={values.endDate} onChange={(e) => update("endDate", e.target.value)} />
          </label>
          <label>
            転帰区分
            <select value={values.outcome} onChange={(e) => update("outcome", e.target.value as OutcomeCode)}>
              {OUTCOME_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
      )}

      {/* プロブレム同士の関連。POMR では症状で立てたプロブレムが 1 つの診断に
          まとまったり(統合)、1 つが複数に分かれたり(分割)、下位のプロブレムが
          ぶら下がったりする。統合と分割は「引き継ぎ先」1 つで表す
          (複数の旧が同じ先を指せば統合、1 つの旧が複数を指せば分割)。 */}
      {values.category === "problem" && !setMode && (
        <fieldset>
          <legend>プロブレムの関連</legend>
          <label>
            親プロブレム
            <select value={values.parentId} onChange={(e) => update("parentId", e.target.value)}>
              <option value="">(なし)</option>
              {relationOptions.map((problem) => (
                <option key={problem.id} value={problem.id}>
                  {problemLabel(problem)}
                </option>
              ))}
            </select>
          </label>

          <div className="condition-form__row">
            <label>
              引き継ぎ先(統合・分割)
              {values.succeededByIds.length === 0 ? (
                <span className="rp-card__usage-value rp-card__usage-value--empty">なし</span>
              ) : (
                <span className="condition-form__modifiers">
                  {values.succeededByIds.map((id) => (
                    <span className="condition-form__modifier-chip" key={id}>
                      {problemLabelOf(id)}
                      <button
                        type="button"
                        aria-label={`${problemLabelOf(id)} への引き継ぎを外す`}
                        onClick={() => removeSuccessor(id)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </span>
              )}
            </label>
            <select
              value=""
              aria-label="引き継ぎ先を追加"
              onChange={(e) => addSuccessor(e.target.value)}
            >
              <option value="">+ 引き継ぎ先を追加</option>
              {relationOptions
                .filter((p) => p.id && !values.succeededByIds.includes(p.id))
                .map((problem) => (
                  <option key={problem.id} value={problem.id}>
                    {problemLabel(problem)}
                  </option>
                ))}
            </select>
          </div>
        </fieldset>
      )}

      {!hideSubmit && (
        <div className="prescription-form__submit">
          <button type="submit" disabled={submitting}>
            {submitting ? "送信中..." : submitLabel}
          </button>
        </div>
      )}

      {modal?.kind === "disease" && (
        <DiseaseSearchModal onSelect={handleDiseaseSelect} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "favorite" && (
        <FavoriteConditionPickerModal onSelect={handleFavoriteSelect} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "favorite-save" && (
        <FavoriteConditionEditorModal initialBody={modal.body} onClose={() => setModal(null)} />
      )}
    </form>
  );
}
