import { useState } from "react";
import { useDeleteLineDrain, usePatientLineDrains, useUpdateLineDrainProcedure } from "../api/queries";
import { useLineDrainTypes } from "../api/masterQueries";
import {
  daysInsertedLabel,
  isOverWarnDays,
  lineDrainLabel,
  removalReasonLabel,
  reopenLineDrain,
  siteObservationSummary,
  sortLineDrains,
  type LineDrainRecord,
} from "../fhir/lineDrainHelpers";
import { dateTimeLabel, today } from "../lib/dates";
import { clearDeleteReason, stageDeleteReason } from "../lib/deleteReasonStage";
import { ErrorBanner } from "./ErrorBanner";
import { KarteDeleteModal } from "./KarteDeleteModal";
import { LineDrainRemovalModal } from "./LineDrainRemovalModal";
import { LineDrainSiteModal } from "./LineDrainSiteModal";
import { RowMenu } from "./RowMenu";

/**
 * カルテの「留置物」タブ(docs/line-drain-design.md §4.3)。既定は留置中だけ。
 * 行から刺入部観察と抜去をモーダルで書き、ケバブに編集(右ペイン)・抜去取消・削除を畳む。
 */
export function LineDrainSection({
  patientId,
  onEdit,
}: {
  patientId: string;
  /** 右ペインの編集を開く。 */
  onEdit?: (procedureId: string) => void;
}) {
  const [currentOnly, setCurrentOnly] = useState(true);
  const [dialog, setDialog] = useState<{ kind: "remove" | "site" | "delete"; record: LineDrainRecord } | null>(null);
  const { data, isLoading, error } = usePatientLineDrains(patientId);
  const types = useLineDrainTypes();
  const update = useUpdateLineDrainProcedure();
  const remove = useDeleteLineDrain();
  const todayValue = today();

  const rows = sortLineDrains((data ?? []).filter((r) => !currentOnly || r.status === "in-progress"));

  function handleReopen(record: LineDrainRecord) {
    update.mutate(reopenLineDrain(record.procedure));
  }

  // 理由はカルテのカードの削除と同じく、消す対象と一緒に置いてから消す(中継が削除の来歴に書く)。
  function handleDelete(record: LineDrainRecord, reason: string) {
    setDialog(null);
    stageDeleteReason([`Procedure/${record.id}`], reason);
    remove.mutate(record, { onSettled: clearDeleteReason });
  }

  return (
    <section className="karte-profile__section">
      <div className="karte-tabpanel__header">
        <h3>留置物</h3>
        <div className="karte-tabpanel__actions">
          <label className="profile-tab__toggle">
            <input type="checkbox" checked={!currentOnly} onChange={(e) => setCurrentOnly(!e.target.checked)} />
            抜去したものも表示
          </label>
        </div>
      </div>

      <ErrorBanner error={error} />
      <ErrorBanner error={update.error ?? remove.error} />

      {isLoading ? (
        <p>読み込み中...</p>
      ) : rows.length === 0 ? (
        <p className="patient-table__empty">
          {currentOnly ? "留置中のものはありません。" : "留置物の記録がありません。"}
        </p>
      ) : (
        <ul className="regimen-adverse__list">
          {rows.map((row) => {
            const latest = row.observations[0];
            const over = isOverWarnDays(row, types, todayValue);
            return (
              <li key={row.id} className="regimen-adverse__item">
                <span className="regimen-adverse__term">{lineDrainLabel(row)}</span>
                {row.deviceLabel && <span className="regimen-adverse__meta">{row.deviceLabel}</span>}
                <span className="regimen-adverse__period">
                  {dateTimeLabel(row.insertedAt)}
                  {row.removedAt ? ` 〜 ${dateTimeLabel(row.removedAt)}` : " 〜"}
                </span>
                <span className={over ? "line-drain__days line-drain__days--over" : "line-drain__days"}>
                  {daysInsertedLabel(row, todayValue)}
                </span>
                {row.removalReason && <span className="regimen-adverse__meta">{removalReasonLabel(row.removalReason)}</span>}
                <span className="regimen-adverse__actions">
                  {row.status === "in-progress" && (
                    <>
                      <button
                        type="button"
                        className="rp-card__compact-button"
                        onClick={() => setDialog({ kind: "site", record: row })}
                      >
                        観察
                      </button>
                      <button
                        type="button"
                        className="rp-card__compact-button"
                        onClick={() => setDialog({ kind: "remove", record: row })}
                      >
                        抜去
                      </button>
                    </>
                  )}
                  <RowMenu label="操作">
                    <button type="button" className="row-menu__item" onClick={() => setDialog({ kind: "site", record: row })}>
                      観察履歴
                    </button>
                    {onEdit && (
                      <button type="button" className="row-menu__item" onClick={() => onEdit(row.id)}>
                        編集
                      </button>
                    )}
                    {row.status === "completed" && (
                      <button type="button" className="row-menu__item" onClick={() => handleReopen(row)} disabled={update.isPending}>
                        抜去取消
                      </button>
                    )}
                    <button
                      type="button"
                      className="row-menu__item row-menu__item--danger"
                      onClick={() => setDialog({ kind: "delete", record: row })}
                      disabled={remove.isPending}
                    >
                      削除
                    </button>
                  </RowMenu>
                </span>
                {(row.performer?.display || row.purpose) && (
                  <span className="regimen-adverse__meta">
                    {[row.performer?.display, row.purpose].filter(Boolean).join(" ・ ")}
                  </span>
                )}
                {latest && (
                  <span className="regimen-adverse__note">
                    {`観察 ${dateTimeLabel(latest.effectiveAt)}: ${siteObservationSummary(latest)}`}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {dialog?.kind === "remove" && <LineDrainRemovalModal record={dialog.record} onClose={() => setDialog(null)} />}
      {dialog?.kind === "site" && (
        <LineDrainSiteModal
          patientId={patientId}
          // 保存のたびに読み直された最新の観察を履歴に出す。
          record={(data ?? []).find((r) => r.id === dialog.record.id) ?? dialog.record}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "delete" && (
        <KarteDeleteModal
          title="留置物の削除"
          onClose={() => setDialog(null)}
          onDelete={(reason) => handleDelete(dialog.record, reason)}
        />
      )}
    </section>
  );
}
