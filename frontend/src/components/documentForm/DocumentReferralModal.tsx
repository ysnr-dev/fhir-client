import { useState } from "react";
import { useSelfDepartments } from "../../api/queries";
import { departmentDisplayName } from "../../fhir/departmentHelpers";
import { outboundPlan, replyPlan, type DocumentReferralStep, type ReferralPlan } from "../../fhir/documentPartner";
import { REFERRAL_KIND_OPTIONS, REFERRAL_REPLY_KIND_OPTIONS, REFERRAL_STATUS_LABEL } from "../../fhir/referralHelpers";
import { ErrorBanner } from "../ErrorBanner";
import { Modal } from "../Modal";

// 様式文書の「作成」「確認依頼」「更新」で挟む、紹介台帳への登録の確認(docs/document-template-design.md §7.7)。
// 紹介は新しく登録するか、文書の付いていない同じ紹介先の紹介に結び付ける。返書は紹介受に記録する。

export function DocumentReferralModal({
  step,
  submitLabel,
  onConfirm,
  onClose,
}: {
  step: DocumentReferralStep;
  submitLabel: string;
  onConfirm: (plan: ReferralPlan) => void;
  onClose: () => void;
}) {
  const { mode, partner, candidates, linked, form, defaultKind } = step;
  const [plan, setPlan] = useState(step.plan);
  const [message, setMessage] = useState("");
  const departments = useSelfDepartments();
  const outbound = mode === "outbound";
  const target = candidates.find((row) => row.id === plan.referralId);
  const departmentMissing =
    plan.departmentId && !departments.departments.some((department) => department.id === plan.departmentId);

  function set(patch: Partial<ReferralPlan>) {
    setPlan((current) => ({ ...current, ...patch }));
  }

  function changeTarget(id: string) {
    const row = candidates.find((item) => item.id === id) ?? null;
    if (outbound) setPlan(outboundPlan(row, form, defaultKind));
    else if (row) setPlan(replyPlan(row, form));
  }

  function handleConfirm() {
    if (plan.register && outbound && !plan.departmentId) return setMessage("紹介元診療科を選択してください。");
    if (plan.register && outbound && plan.plannedDate && plan.plannedDate < form.date) {
      return setMessage("受診予定日は紹介日以降にしてください。");
    }
    onConfirm(plan);
  }

  return (
    <Modal title="紹介台帳" onClose={onClose}>
      <ErrorBanner error={departments.error} />
      {message && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{message}</p>
        </div>
      )}
      <div className="document-partner">
        <label className="document-partner__check">
          <input type="checkbox" checked={plan.register} onChange={(e) => set({ register: e.target.checked })} />
          {linked ? "台帳も更新" : outbound ? "台帳に登録" : "返書を記録"}
        </label>
        {plan.register && (
          <fieldset>
            <dl className="document-partner__summary">
              <dt>{outbound ? "紹介先" : "紹介元"}</dt>
              <dd>{partner.organizationName}</dd>
            </dl>
            {candidates.length > 0 && (
              <label>
                {outbound ? "登録先" : "紹介受"}
                <select value={plan.referralId} onChange={(e) => changeTarget(e.target.value)}>
                  {outbound && <option value="">新規</option>}
                  {candidates.map((row) => (
                    <option key={row.id} value={row.id}>
                      {[row.referralDate, row.kindLabel, row.partnerPractitionerName, REFERRAL_STATUS_LABEL[row.status]]
                        .filter(Boolean)
                        .join(" ")}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              区分
              <select value={plan.kind} onChange={(e) => set({ kind: e.target.value })}>
                {(outbound ? REFERRAL_KIND_OPTIONS.outbound : REFERRAL_REPLY_KIND_OPTIONS.inbound).map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.display}
                  </option>
                ))}
              </select>
            </label>
            {outbound ? (
              <>
                <label>
                  紹介先医師
                  <input
                    type="text"
                    value={plan.practitionerName}
                    onChange={(e) => set({ practitionerName: e.target.value })}
                  />
                </label>
                <label>
                  紹介元診療科
                  <select
                    value={plan.departmentId}
                    onChange={(e) => {
                      const department = departments.departments.find((item) => item.id === e.target.value);
                      set({
                        departmentId: e.target.value,
                        departmentName: department ? departmentDisplayName(department) : "",
                      });
                    }}
                  >
                    <option value=""></option>
                    {departmentMissing && <option value={plan.departmentId}>{plan.departmentName}</option>}
                    {departments.departments.map((department) => (
                      <option key={department.id} value={department.id}>
                        {departmentDisplayName(department)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  受診予定日
                  <input type="date" value={plan.plannedDate} onChange={(e) => set({ plannedDate: e.target.value })} />
                </label>
                <label>
                  紹介目的
                  <textarea rows={3} value={plan.purpose} onChange={(e) => set({ purpose: e.target.value })} />
                </label>
              </>
            ) : (
              !target?.visitDate && (
                <label>
                  受診日
                  <input type="date" value={plan.visitDate} onChange={(e) => set({ visitDate: e.target.value })} />
                </label>
              )
            )}
          </fieldset>
        )}
      </div>
      <div className="plain-text-modal__actions">
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button type="button" onClick={handleConfirm}>
          {submitLabel}
        </button>
      </div>
    </Modal>
  );
}
