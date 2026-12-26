import { useMemo, useState, type FormEvent } from "react";
import type { Medicine } from "../api/masterClient";
import { useCurrentPractitioner } from "../api/authQueries";
import { useMedicineDoseFactors } from "../api/masterQueries";
import {
  useHeldRegimenIds,
  useOrderInquiryTasks,
  useRegisterInjectionDispense,
  type InjectionWorklistRow,
} from "../api/queries";
import {
  buildInjectionDispenseBundle,
  dispenseQuantityError,
  dispenseLineDose,
  dispenseLinesFromOrder,
  injectionTaskQueryNotes,
  isSubstitutedLine,
  type InjectionDispenseLine,
} from "../fhir/injectionDispenseHelpers";
import {
  groupInjectionByRp,
  injectionComment,
  injectionDayOf,
  injectionTimesLabel,
  injectionUsageSummary,
  summarizeInjectionServiceRequest,
} from "../fhir/injectionHelpers";
import { displayName } from "../fhir/patientHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { orderContextSummary, orderRequester } from "../fhir/orderHeader";
import { cycleDayLabel, regimenOrderOf } from "../fhir/regimenOrderHelpers";
import { unscopedAdvisories } from "../fhir/advisoryHelpers";
import { useInjectionMedicineSession } from "../hooks/useInjectionMedicineSession";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryInlineMarks, AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { MedicineSearchModal } from "./MedicineSearchModal";
import { Modal } from "./Modal";
import { RegimenHeldMark } from "./RegimenDecision";
import { OrderRxInquiryNotes } from "./RxInquiryHistory";

// 注射一覧の「払出登録」。受付済のオーダーを薬剤部が払い出し、その結果を登録する。
//
// 処方の調剤登録(RxDispenseModal)と同じ考え方で、変えられるものを絞ってある:
// - 注射共通(注射日・区分・依頼科)と用法(経路・手技・速度)は医師が決めたものなので出すだけ
// - RP の構成は変えない
// - 銘柄(代替)と払出数量は変えられる。数量の既定は injectionDispenseHelpers
// - 替えた銘柄は、オーダーの画面と同じ条件(アレルギーなど)で照合する
// - 病棟への申し送り(溶解方法・遮光など)は RP ごとの払出コメントに書く
// - 疑義照会はオーダー全体への記録なので末尾に 1 欄
//
// 登録すると薬剤ごとに MedicationDispense を作り、進捗を払出済へ進める
// (組み立ては injectionDispenseHelpers)。

interface Props {
  row: InjectionWorklistRow;
  onClose: () => void;
}

export function InjectionDispenseModal({ row, onClose }: Props) {
  // 力価で出たオーダー(化学療法)を製剤数に直すため、換算マップを読んでから初期値を作る。
  const codes = useMemo(
    () => groupInjectionByRp(row.medicationRequests).flatMap((rp) => rp.medicines.map((m) => m.code)),
    [row.medicationRequests],
  );
  const conversions = useMedicineDoseFactors(codes);
  if (codes.length > 0 && conversions.isPending) {
    return (
      <Modal title="払出登録" onClose={onClose} className="modal--wide">
        <p>読み込み中...</p>
      </Modal>
    );
  }
  return (
    <InjectionDispenseForm
      row={row}
      initialLines={dispenseLinesFromOrder(row.medicationRequests, conversions.data)}
      loadError={conversions.error}
      onClose={onClose}
    />
  );
}

function InjectionDispenseForm({
  row,
  initialLines,
  loadError,
  onClose,
}: Props & { initialLines: InjectionDispenseLine[]; loadError: unknown }) {
  const { order, patient } = row;
  const register = useRegisterInjectionDispense();
  const { practitionerId, practitioner } = useCurrentPractitioner();

  const [lines, setLines] = useState<InjectionDispenseLine[]>(initialLines);
  /** RP 番号 → 払出コメント。 */
  const [comments, setComments] = useState<Map<number, string>>(new Map());
  // 疑義照会の回答の通知(照会した薬剤師あて)。払出登録で閉じる。
  const { answeredNotices } = useOrderInquiryTasks(order.id);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [changingIndex, setChangingIndex] = useState<number | null>(null);

  const checkLines = useMemo(
    () =>
      lines.map((line) => ({
        rpNumber: line.rpNumber,
        medicine: line.medicine,
        dose: dispenseLineDose(line),
        changed: isSubstitutedLine(line),
      })),
    [lines],
  );
  const { session, advisoriesOf, candidateCheck } = useInjectionMedicineSession(
    order,
    row.medicationRequests,
    checkLines,
  );
  const [confirming, setConfirming] = useState(false);

  const rps = groupInjectionByRp(row.medicationRequests);
  const summary = summarizeInjectionServiceRequest(order);
  const comment = injectionComment(order);
  const regimen = regimenOrderOf(order);
  const heldRegimenIds = useHeldRegimenIds([order]);

  const performer = useMemo(
    () => ({
      practitionerId: practitionerId ?? "",
      practitionerName: practitioner ? practitionerDisplayName(practitioner) : "",
    }),
    [practitionerId, practitioner],
  );

  function updateLine(index: number, patch: Partial<InjectionDispenseLine>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function handleMedicineSelect(medicine: Medicine) {
    if (changingIndex == null) return;
    updateLine(changingIndex, { medicine });
    setChangingIndex(null);
  }

  function validate(): string | null {
    if (lines.length === 0) return "払い出す薬剤がありません。";
    for (const line of lines) {
      const error = dispenseQuantityError(line);
      if (error) return error;
    }
    return null;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const error = validate();
    setValidationError(error);
    if (error) return;
    if (session.blocked.length > 0) {
      setValidationError(session.blocked.map((advisory) => advisory.message).join(" / "));
      return;
    }
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    save();
  }

  function save() {
    register.mutate(buildInjectionDispenseBundle(lines, order, row.task, answeredNotices, performer, comments), {
      onSuccess: onClose,
    });
  }

  // 一覧から開くので、どの患者の注射を払い出しているかを必ず頭に出す。
  const meta = [
    patient ? `${patient.identifier?.[0]?.value ?? "-"} ${displayName(patient)}` : "",
    injectionDayOf(order),
    summary.settingDisplay,
    summary.categoryDisplay,
    orderContextSummary(orderRequester(order)),
  ].filter(Boolean);

  return (
    <Modal title="払出登録" onClose={onClose} className="modal--wide">
      <form className="prescription-form" onSubmit={handleSubmit}>
        {validationError && (
          <div className="error-banner" role="alert">
            <p className="error-banner__line error-banner__line--error">{validationError}</p>
          </div>
        )}
        <ErrorBanner error={register.error ?? loadError} />

        <AdvisoryNotice advisories={unscopedAdvisories(session.advisories)} />

        <fieldset>
          <legend>注射共通</legend>
          <dl className="prescription-detail__common">
            <dt>患者 | 注射日 | 区分 | 依頼科</dt>
            <dd>{meta.join(" | ")}</dd>
            {/* 化学療法の注射は投与量が力価で出ているので、払出の前にレジメンとクールが
                読めるようにする(調剤登録と同じ。chemo-regimen-design.md §7.6 E-10)。 */}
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
            <dt>注射コメント</dt>
            <dd>{comment || "-"}</dd>
            <dt>払出者</dt>
            <dd>{performer.practitionerName || "(未設定)"}</dd>
          </dl>
        </fieldset>

        {rps.map((rp) => (
          <fieldset className="rp-card" key={rp.rpNumber}>
            <legend>{`RP${rp.rpNumber}`}</legend>
            <table className="rp-card__medicines rp-card__medicines--form injection-dispense__medicines">
              <thead>
                <tr>
                  <th>医薬品</th>
                  <th>投与量</th>
                  <th>施用回数</th>
                  <th>払出数量</th>
                  <th>単位</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) =>
                  line.rpNumber !== rp.rpNumber ? null : (
                    <tr key={index}>
                      <td>
                        <div className="rp-card__medicine-cell">
                          <button type="button" onClick={() => setChangingIndex(index)}>
                            変更
                          </button>
                          <div className="dispense-medicine">
                            <span className="rp-card__medicine-name">{line.medicine.name}</span>
                            {/* 銘柄を変えた(代替)ことがひと目で分かるよう、元の銘柄を添える。 */}
                            {isSubstitutedLine(line) && (
                              <span className="order-select__muted">{`(依頼: ${line.ordered.name})`}</span>
                            )}
                            <AdvisoryInlineMarks advisories={advisoriesOf(index)} />
                          </div>
                        </div>
                      </td>
                      <td>
                        {line.ordered.dose != null
                          ? `${line.ordered.dose}${line.ordered.unit ?? ""}`
                          : "-"}
                      </td>
                      <td>{line.times}</td>
                      <td>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          className="rp-card__dose-input"
                          value={line.quantity}
                          onChange={(e) => updateLine(index, { quantity: e.target.value })}
                        />
                      </td>
                      <td className="rp-card__medicine-unit">{line.medicine.unit_name ?? "-"}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
            <div className="karte-rp__detail">
              <span className="karte-rp__detail-label">用法:</span>
              <span className="karte-rp__usage">
                <span>{injectionUsageSummary(rp) || "-"}</span>
                {rp.times.length > 0 && (
                  <span className="karte-rp__dose">{`開始 ${injectionTimesLabel(rp.times)}`}</span>
                )}
                {rp.usageComment && (
                  <span className="karte-rp__comment">{`（${rp.usageComment}）`}</span>
                )}
              </span>
            </div>
            <div className="rp-card__comment-field">
              <label>
                払出コメント
                <input
                  type="text"
                  value={comments.get(rp.rpNumber) ?? ""}
                  onChange={(e) => setComments((prev) => new Map(prev).set(rp.rpNumber, e.target.value))}
                />
              </label>
            </div>
          </fieldset>
        ))}

        <OrderRxInquiryNotes orderId={order.id} legacyNotes={injectionTaskQueryNotes(row.task)} />

        <div className="prescription-form__submit">
          <button type="submit" disabled={register.isPending}>
            {register.isPending ? "送信中..." : "払出登録"}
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
      {changingIndex != null && (
        <MedicineSearchModal
          dosageForm="4"
          title="払い出す銘柄を選択"
          candidateCheck={candidateCheck}
          onSelect={handleMedicineSelect}
          onClose={() => setChangingIndex(null)}
        />
      )}
    </Modal>
  );
}
