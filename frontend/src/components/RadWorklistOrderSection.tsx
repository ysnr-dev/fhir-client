import { useMemo } from "react";
import { useRadPerformDetail } from "../api/queries";
import { orderContextSummary, orderRequester } from "../fhir/orderHeader";
import { radOrderItems, radOrderTime, summarizeRadOrder } from "../fhir/radOrderHelpers";
import { radPerformsByOrderId, splitPerformBundle } from "../fhir/radResultHelpers";
import { orderDay } from "../fhir/shared";
import { usePatientRadAdvisories } from "../hooks/useRadSafetyAdvisories";
import { AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { EnteredByRow, RegisteredAtRow } from "./OrderDetailRows";
import { RadOrderCardBody } from "./karteCardBodies/RadOrderCardBody";

// 放射線検査一覧のドロワーに出す、選んだ行のオーダー(docs/rad-backlog.md E-1 / G-3)。
// 撮影の直前に確かめるもの(患者の注意・依頼内容・依頼時に確認した警告と理由・実施情報)を、
// カルテを開かずに読めるようにする。

interface Props {
  order: fhir4.ServiceRequest;
  itemRequests: fhir4.ServiceRequest[];
  patientId: string;
  /** 実施済か。実施情報は実施済のオーダーだけ読みに行く。 */
  performed: boolean;
}

export function RadWorklistOrderSection({ order, itemRequests, patientId, performed }: Props) {
  const items = useMemo(() => radOrderItems(order, itemRequests), [order, itemRequests]);
  const advisories = usePatientRadAdvisories(patientId, items);
  const perform = useRadPerformDetail(performed ? order.id : undefined);
  const performs = useMemo(() => {
    if (!performed) return [];
    const { procedures, administrations, observations } = splitPerformBundle(perform.data?.data);
    return radPerformsByOrderId(procedures, administrations, observations).get(order.id ?? "") ?? [];
  }, [performed, perform.data, order.id]);
  const summary = summarizeRadOrder(order);

  return (
    <section className="patient-drawer__order" aria-label="オーダー">
      <AdvisoryNotice advisories={advisories} />
      <dl className="prescription-detail__common">
        <dt>撮影日時</dt>
        <dd>{[orderDay(order), radOrderTime(order)].filter(Boolean).join(" ") || "日付未定"}</dd>
        <dt>至急区分</dt>
        <dd>{summary.priorityDisplay || "-"}</dd>
        <dt>依頼科 | 依頼医師</dt>
        <dd>{orderContextSummary(orderRequester(order)) || "-"}</dd>
        <RegisteredAtRow authoredOn={order.authoredOn} />
        <EnteredByRow serviceRequestId={order.id} />
      </dl>
      <RadOrderCardBody serviceRequest={order} itemRequests={itemRequests} performs={performs} />
      <ErrorBanner error={perform.error} />
    </section>
  );
}
