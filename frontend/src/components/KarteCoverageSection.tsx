import { useState } from "react";
import { useCoverages, usePatient } from "../api/queries";
import { useReceiptStatus, useRefreshReceiptPatient } from "../api/receiptQueries";
import {
  COVERAGE_TABS,
  coverageKindLabel,
  coverageKindTitle,
  coverageOverview,
  coverageStateLabel,
  type CertificateSlot,
  type CoverageCardRow,
  type CoverageKind,
  type InsuranceGroup,
} from "../fhir/coverageFormHelpers";
import { displayName, hasProvisionalNumber, patientNumberOf } from "../fhir/patientHelpers";
import { today } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { EditIcon } from "./icons/EditIcon";
import { HistoryIcon } from "./icons/HistoryIcon";
import { Modal } from "./Modal";
import { usePatientRegistration } from "../hooks/usePatientRegistration";
import { PlusIcon } from "./icons/PlusIcon";
import { TruncatedNotice } from "./TruncatedNotice";

interface KarteCoverageSectionProps {
  patientId: string;
  /** 開いているタブ(保険 / 公費 / 医療費助成 / 医療扶助)。登録・編集から戻っても同じタブを開くため、親が持つ。 */
  kind: CoverageKind;
  onKindChange: (kind: CoverageKind) => void;
  /** `parentId` は証を足す先の保険。証でないものの登録では渡さない。 */
  onCreate: (kind: CoverageKind, parentId?: string) => void;
  onEdit: (coverageId: string, kind: CoverageKind) => void;
}

/**
 * カルテのプロファイルタブに出す保険・公費の区画。
 *
 * 保険のタブでは、保険 1 件ごとに保険証のカードを横いっぱいに置き、その下にその保険の証
 * (高齢受給者証・限度額適用認定証・特定疾病療養受療証)のカードを決まった位置に並べる。
 * 証は保険者がその保険の加入者に出すもので、期限だけが別に切られる。いま使える証を表に出し、
 * 開始前・期限切れ・失効は証ごとの「履歴」に畳む。開始前の保険はいま使える保険のあとに薄く出し、
 * 使えなくなった保険は「過去の保険」の展開に畳む。
 * 公費・医療費助成・医療扶助は別の制度なのでタブを分け、1 件を横いっぱいのカード 1 枚で出す
 * (いま使えるものを先に、開始前・期限切れ・失効は薄く)。
 *
 * レセコンから取り込んだ保険はレセコンが正本で、編集で直せるのは資格確認の項目だけ。
 */
export function KarteCoverageSection({
  patientId,
  kind,
  onKindChange,
  onCreate,
  onEdit,
}: KarteCoverageSectionProps) {
  const status = useReceiptStatus();
  const { coverages, truncated, isLoading, error } = useCoverages(patientId);
  const refresh = useRefreshReceiptPatient();
  const patient = usePatient(patientId).data?.data;
  const registration = usePatientRegistration();
  const [confirmRegister, setConfirmRegister] = useState(false);
  const [registeredNumber, setRegisteredNumber] = useState<string | null>(null);
  // 仮番号の患者は医事会計に居ないので、取り込みの代わりに医事会計への登録を出す。
  const provisional = patient ? hasProvisionalNumber(patient) : false;

  const overview = coverageOverview(coverages, today());
  const standalone = overview.standalone[kind] ?? [];
  const empty =
    kind === "insurance"
      ? overview.insurances.length === 0 &&
        overview.pastInsurances.length === 0 &&
        overview.orphanCertificates.length === 0
      : standalone.length === 0;

  return (
    <section className="karte-profile__section">
      <div className="karte-tabpanel__header">
        <h3>保険・公費</h3>
        <div className="karte-tabpanel__actions">
          {status.data?.enabled && provisional && (
            <button type="button" disabled={registration.isPending} onClick={() => setConfirmRegister(true)}>
              {registration.isPending ? "登録中..." : "医事へ登録"}
            </button>
          )}
          {status.data?.enabled && !provisional && (
            <button
              type="button"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate(patientId)}
            >
              {refresh.isPending ? "取込中..." : "医事から取込"}
            </button>
          )}
          <button type="button" onClick={() => onCreate(kind)}>
            新規登録
          </button>
        </div>
      </div>

      <div className="order-select__tabs karte-profile__tabs" role="tablist" aria-label="保険・公費の種類">
        {COVERAGE_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={kind === tab}
            className={kind === tab ? "order-select__tab is-active" : "order-select__tab"}
            onClick={() => onKindChange(tab)}
          >
            {coverageKindLabel(tab)}
          </button>
        ))}
      </div>

      <ErrorBanner error={registration.error ?? refresh.error ?? error} />
      <TruncatedNotice show={truncated} />

      {registeredNumber && (
        <p className="connection-settings-form__success" role="status">
          医事会計に登録しました（患者番号 {registeredNumber}）
        </p>
      )}

      {refresh.data && (
        <p className="connection-settings-form__success" role="status">
          医事会計から取り込みました（保険 {refresh.data.coverages} 件
          {refresh.data.cancelled > 0 ? ` / 失効 ${refresh.data.cancelled} 件` : ""}）
        </p>
      )}

      {isLoading ? (
        <p>読み込み中...</p>
      ) : empty ? (
        <p className="patient-table__empty">登録されていません</p>
      ) : kind === "insurance" ? (
        <div className="coverage-groups">
          {overview.insurances.map((group) => (
            <InsuranceGroupCards key={group.insurance.id} group={group} onCreate={onCreate} onEdit={onEdit} />
          ))}

          {overview.orphanCertificates.length > 0 && (
            <section className="coverage-group" aria-label="保険に結び付いていない証">
              <h4 className="coverage-group__title">保険に結び付いていない証</h4>
              <div className="coverage-group__slots">
                {overview.orphanCertificates.map((row) => (
                  <CoverageCard key={row.id} row={row} onEdit={onEdit} />
                ))}
              </div>
            </section>
          )}

          {overview.pastInsurances.length > 0 && (
            <details className="coverage-groups__past">
              <summary>過去の保険（{overview.pastInsurances.length}）</summary>
              <div className="coverage-groups">
                {overview.pastInsurances.map((group) => (
                  <InsuranceGroupCards key={group.insurance.id} group={group} onCreate={onCreate} onEdit={onEdit} />
                ))}
              </div>
            </details>
          )}
        </div>
      ) : (
        <div className="coverage-groups">
          {standalone.map((row) => (
            <CoverageCard key={row.id} row={row} onEdit={onEdit} wide />
          ))}
        </div>
      )}
      {confirmRegister && patient && (
        <Modal title="医事へ登録" onClose={() => setConfirmRegister(false)}>
          <p className="receipt-patient-prompt__message">
            {displayName(patient)}（仮番号 {patientNumberOf(patient)}）を医事会計に登録し、医事会計の患者番号に付け替えます。
          </p>
          <div className="lab-order-item__actions">
            <button
              type="button"
              disabled={registration.isPending}
              onClick={() => {
                setConfirmRegister(false);
                setRegisteredNumber(null);
                registration.registerProvisional(patientId, (registered) =>
                  setRegisteredNumber(patientNumberOf(registered) ?? ""),
                );
              }}
            >
              登録
            </button>
            <button type="button" onClick={() => setConfirmRegister(false)}>
              取消
            </button>
          </div>
        </Modal>
      )}
      {registration.prompt}
    </section>
  );
}

interface CoverageCardProps {
  row: CoverageCardRow;
  onEdit: (coverageId: string, kind: CoverageKind) => void;
  /** 横いっぱいに置くカード(保険証・公費・医療費助成・医療扶助)。項目を複数の列に並べる。 */
  wide?: boolean;
  /** 保険が使えないときに、配下の証も薄く出す。 */
  muted?: boolean;
}

/** 証 1 枚のカード。見出しに種類、その下に項目名と値の対を並べる。 */
function CoverageCard({ row, onEdit, wide = false, muted = false }: CoverageCardProps) {
  const [showPast, setShowPast] = useState(false);
  const stateLabel = coverageStateLabel(row.state);
  const primary = row.items.filter((item) => item.primary);
  const details = row.items.filter((item) => !item.primary && !item.past);
  const past = row.items.filter((item) => item.past);
  const classes = [
    "coverage-card",
    wide ? "coverage-card--wide" : "",
    row.state !== "current" || muted ? "coverage-card--muted" : "",
  ];

  return (
    <article className={classes.filter(Boolean).join(" ")} aria-label={coverageKindTitle(row.kind)}>
      <header className="coverage-card__header">
        <h5 className="coverage-card__kind">{coverageKindTitle(row.kind)}</h5>
        {stateLabel && <span className="coverage-card__state">{stateLabel}</span>}
        {row.imported && <span className="profile-list__origin">医事会計</span>}
        <button
          type="button"
          className="rp-card__icon-button coverage-icon-button coverage-card__action"
          onClick={() => onEdit(row.id, row.kind)}
          title={`${coverageKindTitle(row.kind)}を編集`}
          aria-label={`${coverageKindTitle(row.kind)}を編集`}
        >
          <EditIcon />
        </button>
      </header>

      {(row.name || primary.length > 0) && (
        <p className="coverage-card__headline">
          {row.name && <span>{row.name}</span>}
          {primary.map((item) => (
            <span key={item.label}>
              <span className="coverage-card__headline-label">{item.label}</span>
              {item.value}
            </span>
          ))}
        </p>
      )}

      <dl className="coverage-card__items">
        {[...details, ...(showPast ? past : [])].map((item, index) => (
          <div
            key={index}
            className={[
              "coverage-card__item",
              item.full ? "coverage-card__item--full" : "",
              item.past ? "coverage-card__item--past" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>

      {past.length > 0 && (
        <div className="coverage-card__footer">
          <button
            type="button"
            className="rp-card__icon-button coverage-icon-button coverage-icon-button--count"
            aria-expanded={showPast}
            onClick={() => setShowPast((v) => !v)}
            title="期限切れの医療券・調剤券"
            aria-label={`期限切れの医療券・調剤券（${past.length}件）`}
          >
            <HistoryIcon />
            {past.length}
          </button>
        </div>
      )}
    </article>
  );
}

interface InsuranceGroupCardsProps {
  group: InsuranceGroup;
  onCreate: (kind: CoverageKind, parentId?: string) => void;
  onEdit: (coverageId: string, kind: CoverageKind) => void;
}

/** 保険 1 件のまとまり。保険証のカードの下に、証の置き場を種類ごとに並べる。 */
function InsuranceGroupCards({ group, onCreate, onEdit }: InsuranceGroupCardsProps) {
  const { insurance, slots } = group;
  const unusable = insurance.state !== "current";

  return (
    <section className="coverage-group" aria-label={insurance.name}>
      <CoverageCard row={insurance} onEdit={onEdit} wide />
      <div className="coverage-group__slots">
        {slots.map((slot) => (
          <CertificateSlotCards
            key={slot.kind}
            slot={slot}
            muted={unusable}
            onCreate={() => onCreate(slot.kind, insurance.id)}
            onEdit={onEdit}
          />
        ))}
      </div>
    </section>
  );
}

interface CertificateSlotCardsProps {
  slot: CertificateSlot;
  muted: boolean;
  onCreate: () => void;
  onEdit: (coverageId: string, kind: CoverageKind) => void;
}

/**
 * ある種類の証の置き場。使える証のカード(無ければ未登録のカード)と、
 * 次の証の登録、期限切れ・失効の履歴を持つ。
 */
function CertificateSlotCards({ slot, muted, onCreate, onEdit }: CertificateSlotCardsProps) {
  const [showPast, setShowPast] = useState(false);

  return (
    <div className="coverage-slot">
      <div className="coverage-slot__current">
        {slot.current.length === 0 ? (
          <article
            className={muted ? "coverage-card coverage-card--muted" : "coverage-card"}
            aria-label={coverageKindTitle(slot.kind)}
          >
            <header className="coverage-card__header">
              <h5 className="coverage-card__kind">{coverageKindTitle(slot.kind)}</h5>
            </header>
            <p className="coverage-card__empty">未登録</p>
          </article>
        ) : (
          slot.current.map((row) => <CoverageCard key={row.id} row={row} onEdit={onEdit} muted={muted} />)
        )}
      </div>

      <div className="coverage-slot__actions">
        <button
          type="button"
          className="rp-card__icon-button coverage-icon-button"
          onClick={onCreate}
          title={`${coverageKindTitle(slot.kind)}を追加`}
          aria-label={`${coverageKindTitle(slot.kind)}を追加`}
        >
          <PlusIcon />
        </button>
        {slot.past.length > 0 && (
          <button
            type="button"
            className="rp-card__icon-button coverage-icon-button coverage-icon-button--count"
            aria-expanded={showPast}
            onClick={() => setShowPast((v) => !v)}
            title={`${coverageKindTitle(slot.kind)}の履歴`}
            aria-label={`${coverageKindTitle(slot.kind)}の履歴（${slot.past.length}件）`}
          >
            <HistoryIcon />
            {slot.past.length}
          </button>
        )}
      </div>

      <div className="coverage-slot__past">
        {showPast &&
          slot.past.map((row) => <CoverageCard key={row.id} row={row} onEdit={onEdit} muted={muted} />)}
      </div>
    </div>
  );
}
