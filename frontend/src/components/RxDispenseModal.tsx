import { useMemo, useState, type FormEvent } from "react";
import type { Medicine, MedicineUsage } from "../api/masterClient";
import { useCurrentPractitioner } from "../api/authQueries";
import { useMedicineDoseFactors } from "../api/masterQueries";
import { useHeldRegimenIds, useOrderInquiryTasks, useRegisterRxDispense, type RxWorklistRow } from "../api/queries";
import { displayName } from "../fhir/patientHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { orderContextSummary, orderRequester } from "../fhir/orderHeader";
import {
  dispenseInstructionLabel,
  hasDoseCount,
  hasDoseDays,
  parsePrescriptionForm,
  rpDoseFieldLabel,
  prescriptionComment,
  summarizeServiceRequest,
  type MedicineLineValues,
  type PrescriptionFormValues,
  type RpValues,
} from "../fhir/prescriptionHelpers";
import {
  buildRxDispenseBundle,
  dispenseValuesFromOrder,
  isChangedDispenseLine,
  rxTaskQueryNotes,
} from "../fhir/rxDispenseHelpers";
import { unscopedAdvisories } from "../fhir/advisoryHelpers";
import {
  prescriptionCategoryOption,
  prescriptionCheckRpOf,
  prescriptionDispensing,
} from "../fhir/prescriptionCheckHelpers";
import { referenceIdOfType } from "../fhir/shared";
import { supplementLabel, unevenLabel } from "../fhir/supplementaryUsage";
import { presetUsageFilters } from "../fhir/usageMapping";
import { cycleDayLabel, regimenOrderOf } from "../fhir/regimenOrderHelpers";
import { useChangedMedicineSession } from "../hooks/useChangedMedicineSession";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryInlineMarks, AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { MedicineSearchModal } from "./MedicineSearchModal";
import { checkEndDate, SubstitutionBlockMark } from "./MedicineWarnings";
import { Modal } from "./Modal";
import { RegimenHeldMark } from "./RegimenDecision";
import { OrderRxInquiryNotes } from "./RxInquiryHistory";
import { UsageSearchModal } from "./UsageSearchModal";

// 処方一覧の「調剤登録」。受付済(処方箋発行済み)のオーダーを薬剤部が調剤し、
// その結果を登録する画面。
//
// 入力欄は処方オーダー登録(PrescriptionForm)と同じ組み方だが、調剤は「出された
// 処方を実際にどう出したか」の記録なので、変えられるものを絞ってある:
//
// - 処方共通(処方日・入外区分・処方区分・依頼科)は処方医が決めたものなので出すだけ
// - RP の構成(RP の数・1 RP に入る薬剤の数)は変えない。追加・削除のボタンを出さない
// - 医薬品・用量・用法・投与日数は変えられる(後発品への変更、疑義照会を受けた修正)
// - 変えた行は、処方オーダーの画面と同じ条件(アレルギーなど)で照合する
// - 疑義照会の照会と回答(処方一覧の「疑義照会」で処方医とやり取りしたもの)を末尾に出す
//
// 登録すると明細ごとに MedicationDispense を作り、進捗を調剤済へ進める
// (組み立ては rxDispenseHelpers)。

interface Props {
  row: RxWorklistRow;
  onClose: () => void;
}

type ModalState =
  | { kind: "usage"; rpIndex: number }
  | { kind: "medicine"; rpIndex: number; medIndex: number }
  | null;

export function RxDispenseModal({ row, onClose }: Props) {
  // 処方の内容をそのまま初期値にする(調剤は処方どおりに出すのが既定)。力価で出た
  // オーダー(化学療法の内服)は製剤数に直すため、換算マップを読んでから初期値を作る。
  const parsed = useMemo(
    () => parsePrescriptionForm(row.order, row.medicationRequests, { basis: "daily" }),
    [row.order, row.medicationRequests],
  );
  const codes = useMemo(
    () =>
      parsed.rps.flatMap((rp) =>
        rp.medicines.map((m) => m.medicine?.medicine_code ?? "").filter(Boolean),
      ),
    [parsed],
  );
  const conversions = useMedicineDoseFactors(codes);
  if (codes.length > 0 && conversions.isPending) {
    return (
      <Modal title="調剤登録" onClose={onClose} className="modal--wide">
        <p>読み込み中...</p>
      </Modal>
    );
  }
  return (
    <RxDispenseForm
      row={row}
      initialValues={dispenseValuesFromOrder(parsed, conversions.data)}
      loadError={conversions.error}
      onClose={onClose}
    />
  );
}

function RxDispenseForm({
  row,
  initialValues,
  loadError,
  onClose,
}: Props & { initialValues: PrescriptionFormValues; loadError: unknown }) {
  const { order, patient } = row;
  const register = useRegisterRxDispense();
  const { practitionerId, practitioner } = useCurrentPractitioner();

  const [values, setValues] = useState<PrescriptionFormValues>(initialValues);
  // 変えた行の判定の元。開いているあいだに一覧が読み直されても動かさない。
  const [ordered] = useState(initialValues);
  // 疑義照会の回答の通知(照会した薬剤師あて)。調剤登録で閉じる。
  const { answeredNotices } = useOrderInquiryTasks(order.id);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [confirming, setConfirming] = useState(false);

  const checkedRps = useMemo(
    () =>
      values.rps.map((rp, rpIndex) => {
        const checked = prescriptionCheckRpOf(rp, values.doseBasis);
        return {
          ...checked,
          medicines: checked.medicines.map((line, lineIndex) => ({
            ...line,
            changed: isChangedDispenseLine(values, ordered, rpIndex, lineIndex),
          })),
        };
      }),
    [values, ordered],
  );
  // 替えた銘柄の警告と、医薬品を選ぶ画面の候補の印は同じ条件で照合する。
  const medicationCheck = {
    patientId: referenceIdOfType(order.subject?.reference, "Patient") ?? "",
    startDate: values.startDate,
    endDate: checkEndDate(values.startDate, checkedRps),
    excludeOrderId: order.id,
    dispensing: prescriptionDispensing(values.setting, values.category),
    departmentId: orderRequester(order).departmentId,
    category: prescriptionCategoryOption(values.setting, values.category),
  };
  const { session, advisoriesAt } = useChangedMedicineSession(medicationCheck, "prescription", checkedRps);

  const summary = summarizeServiceRequest(order);
  const comment = prescriptionComment(order);
  const regimen = regimenOrderOf(order);
  const heldRegimenIds = useHeldRegimenIds([order]);
  // 一般名処方(【般】〜)は外来の院外処方でだけ出せる。調剤で銘柄を選び直すときも
  // 同じ制限を掛ける(処方オーダー登録と同じ判定)。
  const allowGeneric = summary.settingCode === "outpatient" && summary.categoryCode === "external";

  const performer = useMemo(
    () => ({
      practitionerId: practitionerId ?? "",
      practitionerName: practitioner ? practitionerDisplayName(practitioner) : "",
    }),
    [practitionerId, practitioner],
  );

  function updateRp(rpIndex: number, patch: Partial<RpValues>) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) => (i === rpIndex ? { ...rp, ...patch } : rp)),
    }));
  }

  function updateMedicine(rpIndex: number, medIndex: number, patch: Partial<MedicineLineValues>) {
    setValues((v) => ({
      ...v,
      rps: v.rps.map((rp, i) =>
        i === rpIndex
          ? {
              ...rp,
              medicines: rp.medicines.map((m, j) => (j === medIndex ? { ...m, ...patch } : m)),
            }
          : rp,
      ),
    }));
  }

  function handleUsageSelect(usage: MedicineUsage) {
    if (modal?.kind !== "usage") return;
    updateRp(modal.rpIndex, { usage });
    setModal(null);
  }

  function handleMedicineSelect(medicine: Medicine) {
    if (modal?.kind !== "medicine") return;
    updateMedicine(modal.rpIndex, modal.medIndex, { medicine });
    setModal(null);
  }

  function validate(): string | null {
    for (let i = 0; i < values.rps.length; i++) {
      const rp = values.rps[i];
      const rpLabel = `RP${i + 1}`;
      if (!rp.usage) return `${rpLabel}: 用法を選択してください。`;
      if (
        hasDoseDays(rp.usage.usage_code, rp.usage.basic_usage_category) &&
        (!rp.doseDays || Number(rp.doseDays) < 1)
      ) {
        return `${rpLabel}: 投与日数を入力してください。`;
      }
      if (
        hasDoseCount(rp.usage.usage_code, rp.usage.basic_usage_category) &&
        (!rp.doseCount || Number(rp.doseCount) < 1)
      ) {
        return `${rpLabel}: 投与回数を入力してください。`;
      }
      for (const med of rp.medicines) {
        if (!med.medicine) return `${rpLabel}: 医薬品を選択してください。`;
        if (med.medicine.generic && !allowGeneric) {
          return `${rpLabel}: 一般名(${med.medicine.name})は外来の院外処方でのみ調剤できます。`;
        }
        if (!med.dose || Number(med.dose) <= 0) return `${rpLabel}: 用量を入力してください。`;
      }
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
    if (session.blocked.length > 0) {
      setValidationError(session.blocked.map((advisory) => advisory.message).join(" / "));
      return;
    }
    setValidationError(null);
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    save();
  }

  function save() {
    register.mutate(
      buildRxDispenseBundle(values, order, row.task, row.medicationRequests, answeredNotices, performer),
      { onSuccess: onClose },
    );
  }

  // 一覧から開くので、どの患者の処方を調剤しているかを必ず頭に出す。
  const meta = [
    patient ? `${patient.identifier?.[0]?.value ?? "-"} ${displayName(patient)}` : "",
    summary.date,
    summary.settingDisplay,
    summary.categoryDisplay,
    orderContextSummary(orderRequester(order)),
  ].filter(Boolean);

  return (
    <Modal title="調剤登録" onClose={onClose} className="modal--wide">
      <form className="prescription-form" onSubmit={handleSubmit}>
        {validationError && (
          <div className="error-banner" role="alert">
            <p className="error-banner__line error-banner__line--error">{validationError}</p>
          </div>
        )}
        <ErrorBanner error={register.error ?? loadError} />

        <AdvisoryNotice advisories={unscopedAdvisories(session.advisories)} />

        <fieldset>
          <legend>処方共通</legend>
          <dl className="prescription-detail__common">
            <dt>患者 | 処方日 | 区分 | 依頼科</dt>
            <dd>{meta.join(" | ")}</dd>
            {/* 化学療法の内服は投与量が力価で出ているので、調剤の前にレジメンとクールが
                読めるようにする(§7.6 E-5)。 */}
            {regimen && (
              <>
                <dt>化学療法</dt>
                <dd>
                  {`${regimen.name} ${cycleDayLabel(regimen)}`}
                  {regimen.reduction && (
                    <span className="injection-worklist__reduced" title={regimen.reduction}>
                      減量
                    </span>
                  )}
                  <RegimenHeldMark held={heldRegimenIds.has(regimen.regimenSrId)} />
                </dd>
              </>
            )}
            <dt>処方箋コメント</dt>
            <dd>{comment || "-"}</dd>
            <dt>調剤者</dt>
            <dd>{performer.practitionerName || "(未設定)"}</dd>
          </dl>
        </fieldset>

        {values.rps.map((rp, rpIndex) => (
          <fieldset className="rp-card" key={rpIndex}>
            <legend>{`RP${rpIndex + 1}`}</legend>

            <table className="rp-card__medicines rp-card__medicines--form">
              <colgroup>
                <col />
                <col style={{ width: "88px" }} />
                <col style={{ width: "60px" }} />
                <col style={{ width: "18%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>医薬品</th>
                  <th>{rpDoseFieldLabel(rp, "daily")}</th>
                  <th>単位</th>
                  <th>薬剤コメント</th>
                </tr>
              </thead>
              <tbody>
                {rp.medicines.map((med, medIndex) => (
                  <tr key={medIndex}>
                    <td>
                      <div className="rp-card__medicine-cell">
                        {/* 後発品変更不可(医療上必要・患者希望)は処方どおりの銘柄で調剤する。 */}
                        <button
                          type="button"
                          disabled={Boolean(med.substitutionBlock)}
                          title={med.substitutionBlock ? "後発品変更不可" : undefined}
                          onClick={() => setModal({ kind: "medicine", rpIndex, medIndex })}
                        >
                          変更
                        </button>
                        {med.medicine ? (
                          <div className="dispense-medicine">
                            <span className="rp-card__medicine-name">
                              {med.medicine.name}
                              <SubstitutionBlockMark block={med.substitutionBlock} />
                            </span>
                            <AdvisoryInlineMarks advisories={advisoriesAt(rpIndex, medIndex)} />
                          </div>
                        ) : (
                          <span className="rp-card__usage-value--empty">未選択</span>
                        )}
                      </div>
                      {med.unevenDoses && (
                        <div className="prescription-detail__uneven">
                          {`不均等: ${unevenLabel(med.unevenDoses, rp.usage?.usage_code, med.medicine?.unit_name)}`}
                        </div>
                      )}
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className="rp-card__dose-input"
                        value={med.dose}
                        onChange={(e) => updateMedicine(rpIndex, medIndex, { dose: e.target.value })}
                      />
                    </td>
                    <td className="rp-card__medicine-unit">{med.medicine?.unit_name ?? "-"}</td>
                    <td>
                      <input
                        type="text"
                        value={med.comment}
                        onChange={(e) =>
                          updateMedicine(rpIndex, medIndex, { comment: e.target.value })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="rp-card__usage">
              <span className="rp-card__usage-label">用法</span>
              <div className="rp-card__usage-row">
                <button
                  type="button"
                  className="rp-card__compact-button"
                  onClick={() => setModal({ kind: "usage", rpIndex })}
                >
                  用法変更
                </button>
                {rp.usage ? (
                  <span className="rp-card__usage-value">{rp.usage.usage_name}</span>
                ) : (
                  <span className="rp-card__usage-value rp-card__usage-value--empty">未選択</span>
                )}

                {hasDoseDays(rp.usage?.usage_code, rp.usage?.basic_usage_category) && (
                  <span className="rp-card__dose-count">
                    <span className="rp-card__dose-count-label">投与日数</span>
                    <input
                      type="number"
                      min="1"
                      className="rp-card__dose-count-input"
                      value={rp.doseDays}
                      onChange={(e) => updateRp(rpIndex, { doseDays: e.target.value })}
                    />
                    <span className="rp-card__dose-count-suffix">日分</span>
                  </span>
                )}
                {hasDoseCount(rp.usage?.usage_code, rp.usage?.basic_usage_category) && (
                  <span className="rp-card__dose-count">
                    <span className="rp-card__dose-count-label">投与回数</span>
                    <input
                      type="number"
                      min="1"
                      className="rp-card__dose-count-input"
                      value={rp.doseCount}
                      onChange={(e) => updateRp(rpIndex, { doseCount: e.target.value })}
                    />
                    <span className="rp-card__dose-count-suffix">回分</span>
                  </span>
                )}
              </div>
            </div>

            {rp.supplement && (
              <p className="karte-card__note">{`補足用法: ${supplementLabel(rp.supplement)}`}</p>
            )}
            {rp.usageComment && <p className="karte-card__note">{rp.usageComment}</p>}
            {rp.dispenseInstructions && rp.dispenseInstructions.length > 0 && (
              <p className="karte-card__note">{`調剤指示: ${dispenseInstructionLabel(rp.dispenseInstructions)}`}</p>
            )}
          </fieldset>
        ))}

        <OrderRxInquiryNotes orderId={order.id} legacyNotes={rxTaskQueryNotes(row.task)} />

        <div className="prescription-form__submit">
          <button type="submit" disabled={register.isPending}>
            {register.isPending ? "送信中..." : "調剤登録"}
          </button>
        </div>
      </form>

      {confirming && (
        <AdvisoryConfirmModal
          advisories={session.pending}
          submitting={register.isPending}
          onConfirm={(overrides) => {
            session.confirm(overrides);
            setConfirming(false);
            save();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
      {modal?.kind === "usage" && (
        <UsageSearchModal
          onSelect={handleUsageSelect}
          onClose={() => setModal(null)}
          initialFilters={presetUsageFilters(
            values.rps[modal.rpIndex].medicines.find((m) => m.medicine)?.medicine,
          )}
        />
      )}
      {modal?.kind === "medicine" && (
        <MedicineSearchModal
          onSelect={handleMedicineSelect}
          onClose={() => setModal(null)}
          allowGeneric={allowGeneric}
          candidateCheck={medicationCheck}
        />
      )}
    </Modal>
  );
}
