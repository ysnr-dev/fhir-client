import { useState } from "react";
import { useDeleteImplant, usePatientImplants, useUpdateImplantProcedure } from "../api/queries";
import {
  implantLabel,
  implantLotLabel,
  implantRemovalLabel,
  isMriBlocking,
  MRI_SAFETY_LABELS,
  reopenImplant,
  sortImplants,
  type ImplantRecord,
} from "../fhir/implantHelpers";
import { dateTimeLabel } from "../lib/dates";
import { clearDeleteReason, stageDeleteReason } from "../lib/deleteReasonStage";
import { ErrorBanner } from "./ErrorBanner";
import { HelpTip } from "./HelpTip";
import { ImplantRemovalModal } from "./ImplantRemovalModal";
import { KarteDeleteModal } from "./KarteDeleteModal";
import { RowMenu } from "./RowMenu";

/**
 * MRI 対応の印。体内にあるものだけ、不可・不明を危険色、条件付きを注意色にする(取り出し済みは MRI の妨げにならない)。
 * 条件は既定で吹き出しに畳み、`inlineCondition` なら括弧書きで続ける
 * (カルテのカードは高さで「続き表示」を判定するので、隠れた吹き出しを置かない)。
 */
export function ImplantMriBadge({
  record,
  inlineCondition = false,
}: {
  record: Pick<ImplantRecord, "status" | "mriSafety" | "mriCondition">;
  inlineCondition?: boolean;
}) {
  const tone =
    record.status !== "in-progress"
      ? "ok"
      : isMriBlocking(record.mriSafety)
        ? "danger"
        : record.mriSafety === "conditional"
          ? "warning"
          : "ok";
  const condition = record.mriSafety === "conditional" ? record.mriCondition : "";
  return (
    <span className={`implant__mri implant__mri--${tone}`}>
      {MRI_SAFETY_LABELS[record.mriSafety]}
      {condition && (inlineCondition ? `(${condition})` : <HelpTip text={condition} />)}
    </span>
  );
}

/**
 * カルテの「植込み機器」タブ(docs/implant-device-design.md §4.4)。既定は体内にあるものだけ。
 * 行から取り出しをモーダルで書き、ケバブに編集(右ペイン)・取り出し取消・削除を畳む。
 */
export function ImplantSection({
  patientId,
  onEdit,
}: {
  patientId: string;
  /** 右ペインの編集を開く。 */
  onEdit?: (procedureId: string) => void;
}) {
  const [currentOnly, setCurrentOnly] = useState(true);
  const [removing, setRemoving] = useState<ImplantRecord | null>(null);
  const [deleting, setDeleting] = useState<ImplantRecord | null>(null);
  const { data, isLoading, error } = usePatientImplants(patientId);
  const update = useUpdateImplantProcedure();
  const remove = useDeleteImplant();

  const rows = sortImplants((data ?? []).filter((r) => !currentOnly || r.status === "in-progress"));

  // 理由はカルテのカードの削除と同じく、消す対象と一緒に置いてから消す(中継が削除の来歴に書く)。
  function handleDelete(record: ImplantRecord, reason: string) {
    setDeleting(null);
    stageDeleteReason([`Procedure/${record.id}`], reason);
    remove.mutate(record, { onSettled: clearDeleteReason });
  }

  return (
    <section className="karte-profile__section">
      <div className="karte-tabpanel__header">
        <h3>植込み機器</h3>
        <div className="karte-tabpanel__actions">
          <label className="profile-tab__toggle">
            <input type="checkbox" checked={!currentOnly} onChange={(e) => setCurrentOnly(!e.target.checked)} />
            取り出したものも表示
          </label>
        </div>
      </div>

      <ErrorBanner error={error} />
      <ErrorBanner error={update.error ?? remove.error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : rows.length === 0 ? (
        <p className="patient-table__empty">
          {currentOnly ? "体内にある植込み機器はありません。" : "植込み機器の記録がありません。"}
        </p>
      ) : (
        <ul className="regimen-adverse__list">
          {rows.map((row) => (
            <li key={row.id} className="regimen-adverse__item">
              <span className="regimen-adverse__term">{implantLabel(row)}</span>
              {row.deviceLabel && <span className="regimen-adverse__meta">{row.deviceLabel}</span>}
              <ImplantMriBadge record={row} />
              <span className="regimen-adverse__period">
                {dateTimeLabel(row.implantedAt)}
                {row.removedAt ? ` 〜 ${dateTimeLabel(row.removedAt)}` : " 〜"}
              </span>
              <span className="regimen-adverse__period">{row.reported ? "他院" : "自院"}</span>
              {row.removalReason && (
                <span className="regimen-adverse__period">
                  {[implantRemovalLabel(row.removalReason), row.removalNote].filter(Boolean).join(" ")}
                </span>
              )}
              <span className="regimen-adverse__actions">
                {row.status === "in-progress" && (
                  <button type="button" className="rp-card__compact-button" onClick={() => setRemoving(row)}>
                    取り出し
                  </button>
                )}
                <RowMenu label="操作">
                  {onEdit && (
                    <button type="button" className="row-menu__item" onClick={() => onEdit(row.id)}>
                      編集
                    </button>
                  )}
                  {row.status === "completed" && (
                    <button
                      type="button"
                      className="row-menu__item"
                      onClick={() => update.mutate(reopenImplant(row.procedure))}
                      disabled={update.isPending}
                    >
                      取り出し取消
                    </button>
                  )}
                  <button
                    type="button"
                    className="row-menu__item row-menu__item--danger"
                    onClick={() => setDeleting(row)}
                    disabled={remove.isPending}
                  >
                    削除
                  </button>
                </RowMenu>
              </span>
              {(row.manufacturer || implantLotLabel(row) || row.performer?.display) && (
                <span className="regimen-adverse__meta">
                  {[row.manufacturer, implantLotLabel(row), row.performer?.display].filter(Boolean).join(" ・ ")}
                </span>
              )}
              {row.note && <span className="regimen-adverse__note">{row.note}</span>}
            </li>
          ))}
        </ul>
      )}

      {removing && <ImplantRemovalModal record={removing} onClose={() => setRemoving(null)} />}
      {deleting && (
        <KarteDeleteModal
          title="植込み機器の削除"
          onClose={() => setDeleting(null)}
          onDelete={(reason) => handleDelete(deleting, reason)}
        />
      )}
    </section>
  );
}
