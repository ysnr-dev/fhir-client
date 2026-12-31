import { useState } from "react";
import { useOrganization, usePatientReferrals } from "../../api/queries";
import type { DocumentFormLayout, DocumentFormValues } from "../../fhir/documentFormLayout";
import { hasPartnerField, partnerFieldText, partnerFieldValues, type DocumentPartner } from "../../fhir/documentPartner";
import { organizationDisplayName } from "../../fhir/organizationHelpers";
import { practitionerDisplayName } from "../../fhir/practitionerHelpers";
import { REFERRAL_STATUS_LABEL } from "../../fhir/referralHelpers";
import { ErrorBanner } from "../ErrorBanner";
import { Modal } from "../Modal";
import { OrganizationSearchModal } from "../OrganizationSearchModal";
import { PractitionerSearchModal } from "../PractitionerSearchModal";

// 様式文書の宛先。連携先の医療機関と医師を選び、様式の宛先の項目へまとめて入れる。
// 返書の様式では、患者の紹介受から紹介元を選べる(選んだ紹介受に返書を記録する)。

export function DocumentPartnerModal({
  patientId,
  layout,
  values,
  partner,
  onApply,
  onClose,
}: {
  patientId: string;
  layout: DocumentFormLayout;
  values: DocumentFormValues;
  /** いまの宛先。 */
  partner: DocumentPartner | null;
  onApply: (partner: DocumentPartner, fieldValues: DocumentFormValues) => void;
  onClose: () => void;
}) {
  const reply = layout.referral === "reply";
  const [organizationId, setOrganizationId] = useState(partner?.organizationId ?? "");
  const [inboundId, setInboundId] = useState(partner?.inboundId ?? "");
  const [practitionerName, setPractitionerName] = useState(
    () => partnerFieldText(layout, values, "practitioner") || (partner?.practitionerName ?? ""),
  );
  const [departmentName, setDepartmentName] = useState(() => partnerFieldText(layout, values, "department"));
  const [picking, setPicking] = useState<"organization" | "practitioner" | null>(null);

  const organizationQuery = useOrganization(organizationId || undefined);
  const organization = organizationId ? organizationQuery.data?.data : undefined;
  const referrals = usePatientReferrals(reply ? patientId : undefined);
  const inbounds = (referrals.data?.rows ?? []).filter((row) => row.direction === "inbound" && row.status !== "revoked");

  function changeOrganization(id: string, practitioner: string, inbound: string) {
    // 医師と診療科は前の医療機関のものなので残さない。
    if (id !== organizationId) setDepartmentName("");
    if (id !== organizationId || practitioner) setPractitionerName(practitioner);
    setOrganizationId(id);
    setInboundId(inbound);
  }

  function handleApply() {
    if (!organization) return;
    onApply(
      {
        organizationId,
        organizationName: organizationDisplayName(organization),
        practitionerName: practitionerName.trim(),
        inboundId,
      },
      partnerFieldValues(layout, organization, { practitionerName, departmentName }),
    );
  }

  return (
    <Modal title="宛先" onClose={onClose}>
      <ErrorBanner error={organizationQuery.error ?? referrals.error} />
      <div className="document-partner">
        {reply && inbounds.length > 0 && (
          <label>
            紹介受
            <select
              value={inboundId}
              onChange={(e) => {
                const row = inbounds.find((item) => item.id === e.target.value);
                if (row) changeOrganization(row.partnerOrganizationId, row.partnerPractitionerName, row.id);
                else setInboundId("");
              }}
            >
              <option value=""></option>
              {inbounds.map((row) => (
                <option key={row.id} value={row.id}>
                  {[row.referralDate, row.partnerOrganizationName, row.partnerPractitionerName, REFERRAL_STATUS_LABEL[row.status]]
                    .filter(Boolean)
                    .join(" ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          医療機関
          <span className="referral__partner-row">
            <input type="text" value={organization ? organizationDisplayName(organization) : ""} readOnly />
            <button type="button" className="rp-card__compact-button" onClick={() => setPicking("organization")}>
              選択
            </button>
          </span>
        </label>
        {hasPartnerField(layout, "department") && (
          <label>
            診療科
            <input type="text" value={departmentName} onChange={(e) => setDepartmentName(e.target.value)} />
          </label>
        )}
        {hasPartnerField(layout, "practitioner") && (
          <label>
            医師
            <span className="referral__partner-row">
              <input type="text" value={practitionerName} onChange={(e) => setPractitionerName(e.target.value)} />
              <button
                type="button"
                className="rp-card__compact-button"
                disabled={!organizationId}
                onClick={() => setPicking("practitioner")}
              >
                選択
              </button>
            </span>
          </label>
        )}
      </div>
      <div className="plain-text-modal__actions">
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button type="button" disabled={!organization} onClick={handleApply}>
          反映
        </button>
      </div>
      {picking === "organization" && (
        <OrganizationSearchModal
          excludeSelf
          title="宛先を選択"
          onClose={() => setPicking(null)}
          onSelect={(selected) => {
            const id = selected.id ?? "";
            changeOrganization(id, "", id === organizationId ? inboundId : "");
            setPicking(null);
          }}
        />
      )}
      {picking === "practitioner" && (
        <PractitionerSearchModal
          organizationId={organizationId}
          onClose={() => setPicking(null)}
          onSelect={(practitioner) => {
            setPractitionerName(practitionerDisplayName(practitioner));
            setPicking(null);
          }}
        />
      )}
    </Modal>
  );
}
