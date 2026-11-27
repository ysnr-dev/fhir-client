import { makeFieldUpdater } from "../lib/form";
import { localDay } from "../lib/dates";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import type { LabOrderCandidate } from "../api/queries";
import { useDoctorOptions, usePathoOrderDetail, useSelfDepartments } from "../api/queries";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { fetchSchema } from "../api/masterClient";
import { serviceRequestsOf } from "../fhir/labOrderHelpers";
import { SETTING_OPTIONS, type LabResultSetting } from "../fhir/labResultHelpers";
import {
  EXAM_CATEGORY_OPTIONS,
  isCytologyCategory,
  pathoOrderExamCategory,
  pathoOrderItemRequests,
  pathoOrderSpecimens,
  type PathoExamCategory,
} from "../fhir/pathoOrderHelpers";
import {
  CYTO_JUDGEMENT_OPTIONS,
  REPORT_IMAGE_KIND_OPTIONS,
  REPORT_IMPORTANCE_OPTIONS,
  REPORT_STATUS_OPTIONS,
  REVISION_STATUS_OPTIONS,
  DRAFT_REPORT_STATUS,
  canSaveAsDraft,
  emptyPathoResultForm,
  emptyPathoResultSpecimen,
  filledInterpreters,
  importanceForCytoJudgement,
  isRevisingConfirmedReport,
  nextReportStatus,
  pathoReportImageRefs,
  resultSpecimenLabel,
  type PathoInterpreterValues,
  type PathoReportImportance,
  type PathoReportImageValues,
  type PathoResultFormValues,
  type PathoResultSpecimenValues,
} from "../fhir/pathoResultHelpers";
import { normalizeImageFile } from "../fhir/schemaImage";
import {
  questionnaireResponsePlainText,
  type TemplateBinding,
} from "../fhir/questionnaireResponseHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { SchemaImageGallery } from "./SchemaImageGallery";
import { SchemaPickerModal } from "./SchemaPickerModal";
import { TemplateEntryModal } from "./TemplateEntryModal";
import { TemplateTextField } from "./TemplateTextField";
import { TrashIcon } from "./icons/TrashIcon";

// ペイントモーダル(fabric.js)は重いので、開くまで読み込まない(オーダー側と同じ)。
const SchemaPaintModal = lazy(() => import("./SchemaPaintModal"));

// 病理診断レポートの入力フォーム。カルテの病理タブと病理部門一覧の双方から使う。
//
// 項目立ては JAHIS 病理診断レポート構造化記述規約 のセクションに合わせる
// (肉眼所見 / 顕微鏡所見 / 診断 / 採取法・検体処理法)。組織診の診断はテンプレート
// (シノプティックレポート。docs/patho-order-design.md §4.7)からも記入でき、回答の平文が
// 診断欄に入る。診断欄だけは検査区分で形が
// 変わり、組織診・術中迅速は自由文、細胞診は「判定 + 推定病変」になる。
//
// 検体はオーダーを選んだときに転記する。病理では 1 オーダーに複数検体があるので、
// 転記した各検体に実際の採取日を入れられるようにする(オーダー側は予定日 1 つ)。
//
// 画像(肉眼写真・鏡検写真・切り出し図)はファイルから添付するほか、シェーママスタの
// 臓器図を台紙に描くこともできる(切り出し図の想定)。規約 20-004 はレポートを本文
// セクションだけで定義していて画像を規定していないため、持ち方はこのアプリの既定
// (Binary + 拡張)に合わせている(docs/patho-order-design.md §4.5)。
//
// 診断医(最大 3 名)・重要度・確定後の訂正/追加の別・一時保存(下書き)は JAHIS 患者安全ガイド
// 病理編に合わせたもの(docs/patho-order-design.md §4.8)。新規のレポートはログイン中の医師を
// 1 人目の診断医にしておく。一時保存は診断中の割り込みで入力中の画面を閉じるためのもので、
// 入力途中でも保存できるよう報告日以外は検査しない。

interface PathoResultFormProps {
  /** レポートの患者。診断のテンプレート記入(初期値変数)に使う。 */
  patientId: string;
  initialValues?: PathoResultFormValues;
  onSubmit: (values: PathoResultFormValues) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /** 紐付けられる病理検査オーダー(レポートが未登録のもの)。 */
  orderCandidates: LabOrderCandidate[];
  orderCandidatesLoading: boolean;
  /** 部門一覧から開いたときの固定オーダー。指定すると選択欄を出さない。 */
  fixedOrderId?: string;
}

export function PathoResultForm({
  patientId,
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  orderCandidates,
  orderCandidatesLoading,
  fixedOrderId,
}: PathoResultFormProps) {
  const [values, setValues] = useState<PathoResultFormValues>(
    initialValues ?? emptyPathoResultForm(),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  // 画像: ファイル添付と、シェーママスタの台紙に描く 2 通りの入口を持つ。
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [schemaPickOpen, setSchemaPickOpen] = useState(false);
  const [schemaPaint, setSchemaPaint] = useState<{ name: string; background: string } | null>(null);
  // 診断のテンプレート記入(シノプティックレポート)のモーダル。
  const [diagnosisTemplateOpen, setDiagnosisTemplateOpen] = useState(false);

  const { departments } = useSelfDepartments();
  const { doctors } = useDoctorOptions();
  const { practitionerId } = useCurrentPractitioner();
  const update = makeFieldUpdater(setValues);
  const isCytology = isCytologyCategory(values.examCategory);
  const revising = isRevisingConfirmedReport(values);

  // 新規のレポートは、ログイン中の利用者が医師ならその人を 1 人目の診断医にする(一度だけ)。
  const interpreterDefaulted = useRef(Boolean(initialValues?.originalStatus));
  useEffect(() => {
    if (interpreterDefaulted.current || !practitionerId || doctors.length === 0) return;
    interpreterDefaulted.current = true;
    const self = doctors.find((doctor) => doctor.id === practitionerId);
    if (!self) return;
    setValues((v) =>
      v.interpreters.some((interpreter) => interpreter.practitionerId)
        ? v
        : {
            ...v,
            interpreters: v.interpreters.map((interpreter, i) =>
              i === 0 ? { practitionerId: practitionerId, name: practitionerDisplayName(self) } : interpreter,
            ),
          },
    );
  }, [doctors, practitionerId]);

  // 画面上でオーダーを選び直したときだけ、オーダーの検体と検査区分を転記する
  // (初期表示時の紐付け済みオーダーで、保存済みの内容を上書きしないようにする)。
  const [expandingOrderId, setExpandingOrderId] = useState(
    // 部門一覧から「そのオーダーのレポート」を新規で書くときは、開いた時点で転記する。
    fixedOrderId && !initialValues?.specimens.length ? fixedOrderId : "",
  );
  const orderDetail = usePathoOrderDetail(expandingOrderId || undefined);

  useEffect(() => {
    if (!expandingOrderId || orderDetail.isLoading) return;
    const orderId = expandingOrderId;
    setExpandingOrderId("");

    const serviceRequests = serviceRequestsOf(orderDetail.data?.data);
    const header = serviceRequests.find((sr) => sr.id === orderId);
    if (!header) return;

    const specimens = pathoOrderSpecimens(pathoOrderItemRequests(serviceRequests, orderId));
    setValues((v) => ({
      ...v,
      examCategory: pathoOrderExamCategory(header),
      specimens: specimens.map((specimen) => ({
        organCode: specimen.organCode,
        organName: specimen.organName,
        typeCode: specimen.typeCode,
        typeName: specimen.typeName,
        // 採取日の既定は採取の記録の日。記録が無ければオーダーの採取予定日。
        collectedDate:
          localDay(specimen.collectedDateTime) || localDay(header.occurrenceDateTime) || v.reportDate,
      })),
    }));
  }, [expandingOrderId, orderDetail.data, orderDetail.isLoading]);

  function handleOrderChange(orderId: string) {
    const candidate = orderCandidates.find((c) => c.id === orderId);
    setValues((v) => ({
      ...v,
      orderId,
      ...(candidate
        ? { departmentId: candidate.departmentId, departmentName: candidate.departmentName }
        : {}),
    }));
    setExpandingOrderId(orderId);
  }

  function handleInterpreterChange(index: number, practitionerIdValue: string) {
    const doctor = doctors.find((d) => d.id === practitionerIdValue);
    const next: PathoInterpreterValues = {
      practitionerId: practitionerIdValue,
      name: doctor ? practitionerDisplayName(doctor) : "",
    };
    setValues((v) => ({
      ...v,
      interpreters: v.interpreters.map((interpreter, i) => (i === index ? next : interpreter)),
    }));
  }

  // 細胞診の判定は重要度の初期値になる(悪性・悪性疑い)。判定の後で重要度を直すこともできる。
  function handleCytoJudgementChange(cytoJudgement: string) {
    setValues((v) => ({ ...v, cytoJudgement, importance: importanceForCytoJudgement(cytoJudgement) }));
  }

  function handleDepartmentChange(departmentId: string) {
    const department = departments.find((d) => d.id === departmentId);
    setValues((v) => ({ ...v, departmentId, departmentName: department?.name ?? "" }));
  }

  function updateSpecimen(index: number, patch: Partial<PathoResultSpecimenValues>) {
    setValues((v) => ({
      ...v,
      specimens: v.specimens.map((specimen, i) =>
        i === index ? { ...specimen, ...patch } : specimen,
      ),
    }));
  }

  function addImage(image: PathoReportImageValues) {
    setValues((v) => ({ ...v, images: [...v.images, image] }));
  }

  function updateImage(index: number, patch: Partial<PathoReportImageValues>) {
    setValues((v) => ({
      ...v,
      images: v.images.map((image, i) => (i === index ? { ...image, ...patch } : image)),
    }));
  }

  function removeImage(index: number) {
    setValues((v) => ({ ...v, images: v.images.filter((_, i) => i !== index) }));
  }

  // ファイルから添付。長辺 1600px に縮小して dataURL にし、登録時に Binary にする。
  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // 同じファイルを続けて選び直せるよう、読み込み前に入力を空にしておく。
    e.target.value = "";
    if (!file) return;
    try {
      const { dataUrl, contentType } = await normalizeImageFile(file);
      // 種別の既定は肉眼写真。カメラで撮るのは大半が切り出し前の肉眼像のため。
      addImage({ binaryId: "", dataUrl, contentType, kind: "gross", caption: "" });
      setValidationError(null);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : "画像を読み込めませんでした。");
    }
  }

  // シェーマ選択 → 台紙(image)を取得してペイントへ進む(オーダー側と同じ流れ)。
  async function pickSchema(schemaId: number) {
    try {
      const detail = await fetchSchema(schemaId);
      setSchemaPaint({ name: detail.name, background: detail.image });
      setSchemaPickOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : "シェーマを取得できませんでした。");
    }
  }

  function addSchemaImage(dataUrl: string) {
    if (!schemaPaint) return;
    // 台紙に描いたものは切り出し図として扱い、台紙の名前を説明の既定にする。
    addImage({
      binaryId: "",
      dataUrl,
      contentType: "image/png",
      kind: "cutup",
      caption: schemaPaint.name,
    });
    setSchemaPaint(null);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!values.reportDate) {
      setValidationError("報告日を入力してください。");
      return;
    }
    if (revising && !values.reportStatus) {
      setValidationError("報告区分(訂正報告・追加報告)を選んでください。");
      return;
    }
    const interpreterIds = filledInterpreters(values).map((interpreter) => interpreter.practitionerId);
    if (new Set(interpreterIds).size !== interpreterIds.length) {
      setValidationError("同じ診断医が重複しています。");
      return;
    }
    if (values.followUp && (!values.followUpText.trim() || !values.followUpDue)) {
      setValidationError("フォロー推奨の内容と期限を入力してください。");
      return;
    }
    // 診断は規約でレポートに必須のセクション。ただし中間報告は診断が固まる前の
    // 途中経過なので、確定する(最終・訂正・追加報告)ときだけ required にする。
    // 診断医も確定する報告には必須(誰が診断したかを残す)。
    if (nextReportStatus(values) !== "preliminary") {
      const hint = revising ? "" : "(まだなら報告区分を中間報告にしてください)";
      const hasDiagnosis = isCytology ? Boolean(values.cytoJudgement) : Boolean(values.diagnosis.trim());
      if (!hasDiagnosis) {
        setValidationError(isCytology ? `確定する報告には判定が必要です${hint}。` : `確定する報告には診断が必要です${hint}。`);
        return;
      }
      if (interpreterIds.length === 0) {
        setValidationError(`確定する報告には診断医が必要です${hint}。`);
        return;
      }
    }
    setValidationError(null);
    onSubmit(values);
  }

  function handleSaveDraft() {
    if (!values.reportDate) {
      setValidationError("報告日を入力してください。");
      return;
    }
    setValidationError(null);
    onSubmit({ ...values, reportStatus: DRAFT_REPORT_STATUS });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // input 上での Enter による暗黙の form submit を抑止する(他フォームと同じ)。
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
    }
  }

  return (
    <>
      <form className="prescription-form" onSubmit={handleSubmit} onKeyDown={handleKeyDown}>
      {validationError && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{validationError}</p>
        </div>
      )}
      <ErrorBanner error={submitError} reveal />

      <fieldset>
        <legend>報告共通</legend>
        <label>
          報告日
          <input
            type="date"
            value={values.reportDate}
            onChange={(e) => update("reportDate", e.target.value)}
          />
        </label>
        <label>
          入外区分
          <select
            value={values.setting}
            onChange={(e) => update("setting", e.target.value as LabResultSetting)}
          >
            <option value="">選択してください</option>
            {SETTING_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        <label>
          診療科
          <select
            value={values.departmentId}
            onChange={(e) => handleDepartmentChange(e.target.value)}
          >
            <option value="">選択してください</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          検査区分
          <select
            value={values.examCategory}
            onChange={(e) => update("examCategory", e.target.value as PathoExamCategory)}
          >
            {EXAM_CATEGORY_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        <label>
          報告区分
          <select
            value={values.reportStatus}
            onChange={(e) =>
              update("reportStatus", e.target.value as PathoResultFormValues["reportStatus"])
            }
          >
            {/* 確定済みのレポートは訂正か追加かを毎回選ぶ(既定を置かない)。 */}
            {revising && (
              <option value="" disabled hidden>
                選択
              </option>
            )}
            {(revising ? REVISION_STATUS_OPTIONS : REPORT_STATUS_OPTIONS).map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        {values.interpreters.map((interpreter, index) => (
          <label key={index}>
            {`診断医${index + 1}`}
            <select
              value={interpreter.practitionerId}
              onChange={(e) => handleInterpreterChange(index, e.target.value)}
            >
              <option value="">なし</option>
              {doctors.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {practitionerDisplayName(doctor)}
                </option>
              ))}
              {/* 退職などで医師の一覧から外れた診断医も、保存済みの名前で残す。 */}
              {interpreter.practitionerId &&
                !doctors.some((doctor) => doctor.id === interpreter.practitionerId) && (
                  <option value={interpreter.practitionerId}>{interpreter.name || "(氏名なし)"}</option>
                )}
            </select>
          </label>
        ))}
        {!fixedOrderId && (
          <label>
            病理検査オーダー
            <select
              value={values.orderId}
              onChange={(e) => handleOrderChange(e.target.value)}
              disabled={orderCandidatesLoading}
            >
              <option value="">紐付けなし</option>
              {orderCandidatesLoading && values.orderId && (
                <option value={values.orderId}>読み込み中...</option>
              )}
              {orderCandidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label}
                </option>
              ))}
              {/* 紐付け先のオーダーが削除されている場合に、選択が空へ化けないようにする。 */}
              {!orderCandidatesLoading &&
                values.orderId &&
                !orderCandidates.some((candidate) => candidate.id === values.orderId) && (
                  <option value={values.orderId}>(削除済みのオーダー)</option>
                )}
            </select>
          </label>
        )}
        {expandingOrderId && <p className="lab-result-form__notice">オーダーの検体を転記中...</p>}
      </fieldset>

      <fieldset>
        <legend>検体情報</legend>
        {values.specimens.length === 0 ? (
          <p className="order-select__muted">
            病理検査オーダーを選ぶと検体が転記されます。
            <button
              type="button"
              className="comment-add-button"
              onClick={() =>
                setValues((v) => ({ ...v, specimens: [emptyPathoResultSpecimen()] }))
              }
            >
              ＋検体手入力
            </button>
          </p>
        ) : (
          <table className="rp-card__medicines rp-card__medicines--patho">
            <thead>
              <tr>
                <th>№</th>
                <th>臓器・検体</th>
                <th className="rp-card__patho-date">採取日</th>
              </tr>
            </thead>
            <tbody>
              {values.specimens.map((specimen, index) => (
                <tr key={specimen.id ?? index}>
                  <td>{index + 1}</td>
                  <td>{resultSpecimenLabel(specimen)}</td>
                  <td className="rp-card__patho-date">
                    <input
                      type="date"
                      value={specimen.collectedDate}
                      aria-label={`検体${index + 1}の採取日`}
                      onChange={(e) => updateSpecimen(index, { collectedDate: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </fieldset>

      <fieldset>
        <legend>所見</legend>
        <label className="patho-long-text">
          肉眼所見
          <textarea
            rows={5}
            value={values.gross}
            onChange={(e) => update("gross", e.target.value)}
            placeholder="検体の大きさ・割面の性状など"
          />
        </label>
        <label className="patho-long-text">
          顕微鏡所見
          <textarea
            rows={8}
            value={values.microscopic}
            onChange={(e) => update("microscopic", e.target.value)}
            placeholder="組織像・細胞像"
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>診断</legend>
        <label>
          重要度
          <select
            value={values.importance}
            onChange={(e) => update("importance", e.target.value as PathoReportImportance)}
          >
            <option value="">なし</option>
            {REPORT_IMPORTANCE_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        {isCytology ? (
          <>
            <label>
              判定
              <select
                value={values.cytoJudgement}
                onChange={(e) => handleCytoJudgementChange(e.target.value)}
              >
                <option value="">選択してください</option>
                {CYTO_JUDGEMENT_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
            </label>
            <label>
              推定病変
              <input
                type="text"
                value={values.estimatedLesion}
                onChange={(e) => update("estimatedLesion", e.target.value)}
                placeholder="Papillary carcinoma など"
              />
            </label>
          </>
        ) : (
          <TemplateTextField
            label="診断"
            className="patho-long-text"
            rows={8}
            value={values.diagnosis}
            template={values.diagnosisTemplate}
            onChange={(diagnosis) => update("diagnosis", diagnosis)}
            onOpenTemplate={() => setDiagnosisTemplateOpen(true)}
            onClearTemplate={() => update("diagnosisTemplate", null)}
          />
        )}
      </fieldset>

      <fieldset>
        <legend>フォロー推奨</legend>
        <label className="exam-report-form__critical patho-result__follow-up-check">
          <input
            type="checkbox"
            checked={values.followUp}
            onChange={(e) => update("followUp", e.target.checked)}
          />
          フォロー推奨あり
        </label>
        {values.followUp && (
          <>
            <label className="exam-report-form__critical-text">
              内容
              <input
                type="text"
                value={values.followUpText}
                onChange={(e) => update("followUpText", e.target.value)}
              />
            </label>
            <label>
              期限
              <input
                type="date"
                value={values.followUpDue}
                onChange={(e) => update("followUpDue", e.target.value)}
              />
            </label>
          </>
        )}
      </fieldset>

      <fieldset>
        <legend>採取法／検体処理法</legend>
        <label className="patho-long-text">
          追加染色・検体処理
          <textarea
            rows={3}
            value={values.procedureStep}
            onChange={(e) => update("procedureStep", e.target.value)}
            placeholder="大腸 ブロックNo.10 D2-40 など"
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>画像</legend>
        <div className="patho-result__images">
          {values.images.length > 0 && (
            <SchemaImageGallery refs={pathoReportImageRefs(values.images)} />
          )}
          {values.images.map((image, index) => (
            <div className="patho-result__image-row" key={index}>
              <span className="patho-result__image-number">{index + 1}</span>
              <select
                value={image.kind}
                aria-label={`画像${index + 1}の種別`}
                onChange={(e) => updateImage(index, { kind: e.target.value })}
              >
                {REPORT_IMAGE_KIND_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.display}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={image.caption}
                aria-label={`画像${index + 1}の説明`}
                placeholder="説明(割面の陥凹病変 など)"
                onChange={(e) => updateImage(index, { caption: e.target.value })}
              />
              <button
                type="button"
                className="rp-card__icon-button"
                title={`画像${index + 1}を削除`}
                aria-label={`画像${index + 1}を削除`}
                onClick={() => removeImage(index)}
              >
                <TrashIcon />
              </button>
            </div>
          ))}
          <div className="patho-result__image-actions">
            {/* ファイル選択は input を隠してボタンから開く(他の欄と見た目を揃える)。 */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="patho-result__file-input"
              onChange={(e) => void handleFile(e)}
            />
            <button type="button" onClick={() => fileInputRef.current?.click()}>
              ＋写真添付
            </button>
            <button type="button" onClick={() => setSchemaPickOpen(true)}>
              ＋切り出し図
            </button>
          </div>
        </div>
      </fieldset>

      <div className="prescription-form__submit">
        {canSaveAsDraft(values) && (
          <button type="button" disabled={submitting} onClick={handleSaveDraft}>
            一時保存
          </button>
        )}
        <button type="submit" disabled={submitting}>
          {submitting ? "送信中..." : submitLabel}
        </button>
      </div>
      </form>

      {/* 各モーダルは独自の入力を持つため、外側フォームの子孫に置かない
          (form の入れ子は不正で、送信が外へ漏れる)。 */}
      {schemaPickOpen && (
        <SchemaPickerModal
          onSelect={(schemaId) => void pickSchema(schemaId)}
          onClose={() => setSchemaPickOpen(false)}
        />
      )}
      {schemaPaint && (
        <Suspense fallback={null}>
          <SchemaPaintModal
            title={`切り出し図: ${schemaPaint.name}`}
            backgroundDataUrl={schemaPaint.background}
            saveLabel="レポートに添付"
            onSave={addSchemaImage}
            onClose={() => setSchemaPaint(null)}
          />
        </Suspense>
      )}
      {diagnosisTemplateOpen && (
        <TemplateEntryModal
          patientId={patientId}
          draft={values.diagnosisTemplate?.draft ?? null}
          responseId={values.diagnosisTemplate?.responseId ?? null}
          onSubmit={(draft) => {
            // 保存済みの回答を再編集した場合は同じ id へ書き戻す(id は保存時に使う)。
            const binding: TemplateBinding = {
              responseId: values.diagnosisTemplate?.responseId ?? null,
              draft,
            };
            setValues((v) => ({
              ...v,
              diagnosis: questionnaireResponsePlainText(draft.questionnaire, draft.response),
              diagnosisTemplate: binding,
            }));
            setDiagnosisTemplateOpen(false);
          }}
          onClose={() => setDiagnosisTemplateOpen(false)}
        />
      )}
    </>
  );
}
