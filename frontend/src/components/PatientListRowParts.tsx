import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  OUTPATIENT_ORDER_STAGE_LABELS,
  type OutpatientOrderSummary,
} from "../fhir/outpatientOrderProgressHelpers";
import type { RowPictogramSources } from "../hooks/useRowPictogramSources";
import {
  AllergyPictogramBadges,
  CautionPictogramBadges,
  InfectionPictogramBadge,
} from "./PatientPictograms";
import { OrderSummaryGuide } from "./OrderSummaryGuide";

// 外来・救急・入院の患者一覧で共用する、行の中の部品。

type RowPictogramsProps = { patientId: string } & RowPictogramSources;

/**
 * 氏名の後ろに並べる注意のピクトグラム(カルテの患者帯・病棟マップと同じもの)。
 * 表は横スクロールの入れ物に入っていて行の中では吹き出しが縁で切れるので、body 直下に出す。
 */
export function RowPictograms({
  patientId,
  flags,
  allergies,
  infections,
  cautionsByCode,
}: RowPictogramsProps) {
  if (!patientId) return null;
  return (
    <span className="outpatient__pictograms">
      <CautionPictogramBadges
        flags={flags.get(patientId) ?? []}
        cautionsByCode={cautionsByCode}
        patientId={patientId}
        size={16}
        portal
      />
      <AllergyPictogramBadges
        allergies={allergies.get(patientId) ?? []}
        patientId={patientId}
        size={16}
        portal
      />
      <InfectionPictogramBadge
        rows={infections.get(patientId) ?? []}
        patientId={patientId}
        size={16}
        portal
      />
    </span>
  );
}

/**
 * 当日オーダーの印。種別ごとに 1 文字の四角を 1 つ並べ、いちばん進んでいない段階を
 * 色と塗りで出す。種別の正式名と一件ずつの内訳はホバーで読む。
 */
export function OrderSummaryChips({ orders }: { orders: OutpatientOrderSummary[] }) {
  if (orders.length === 0) return <>-</>;
  return (
    <span className="outpatient__orders">
      {orders.map((order) => {
        const heading = `${order.kindLabel}（${OUTPATIENT_ORDER_STAGE_LABELS[order.stage]}）`;
        return (
          <span
            key={order.kind}
            className={`outpatient__order outpatient__order--${order.stage}`}
            title={[heading, ...order.details].join("\n")}
            aria-label={heading}
          >
            {order.mark}
          </span>
        );
      })}
    </span>
  );
}

/**
 * 見方のモーダルを「?」で開く列見出し。
 * 見出しは sticky で重なり順の文脈を作るので、モーダルは body 直下に出す。
 */
export function GuideHeadCell({
  label,
  guideTitle,
  renderGuide,
}: {
  label: string;
  guideTitle: string;
  renderGuide: (onClose: () => void) => ReactNode;
}) {
  const [guideOpen, setGuideOpen] = useState(false);
  return (
    <th>
      <span className="outpatient__head-with-help">
        {label}
        <button
          type="button"
          className="modal__help outpatient__head-help"
          onClick={() => setGuideOpen(true)}
          aria-label={guideTitle}
          title={guideTitle}
        >
          ?
        </button>
      </span>
      {guideOpen && createPortal(renderGuide(() => setGuideOpen(false)), document.body)}
    </th>
  );
}

/** 当日オーダーの列見出し。「?」で印の見方(OrderSummaryGuide)を開く。 */
export function OrderSummaryHeadCell() {
  return (
    <GuideHeadCell
      label="当日オーダー"
      guideTitle="当日オーダーの見方"
      renderGuide={(onClose) => <OrderSummaryGuide onClose={onClose} />}
    />
  );
}
