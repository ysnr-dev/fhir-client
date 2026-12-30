import { useState } from "react";
import { useDeleteRegimenCycle, useUpdateRegimenStatus } from "../api/queries";
import { regimenPlanPdfUrl, regimenSchedulePdfUrl } from "../api/reportsClient";
import { adverseEventLabel, adverseEventsOf, type AdverseEventRecord } from "../fhir/adverseEventHelpers";
import {
  canDeleteCycle,
  cycleOrdersOf,
  cycleProgressOf,
  cycleStartDates,
  cycleWithheldOf,
  discontinuationReasonLabel,
  isDayOrderDone,
  nextCycleOf,
  regimenStatusLabel,
  withheldText,
  type CycleProgress,
  type RegimenApplication,
  type RegimenDayOrder,
} from "../fhir/regimenOrderHelpers";
import { latestResponseOfTreatment, tumorResponseSummary, type TumorResponseSeries } from "../fhir/tumorResponseHelpers";
import { useIsDoctorLogin } from "../hooks/useIsDoctorLogin";
import { today } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { RegimenCompleteModal, RegimenRevokeModal } from "./RegimenPanels";
import { TumorResponseBadge } from "./TumorResponseBadge";

// カルテ左ペイン「化学療法」の「レジメン詳細」ビュー。適用 1 件の中身
// (何を・いつから・どの体格で出したか、クールがどこまで進んだか)を読む。
//
// 暦と同じ左ペインに置くのは、どちらも「その適用を読む」ための面だから。次クールの登録・
// 投与日・有害事象・治療効果はタブのモーダル、適用の編集は右ペインで開き、ここには入口だけ置く。
// 状態を変える操作(休止 / 再開 / 完了 / 中止)はフォームを持たないのでここに置く(§7.6 C-1 / C-2)。
// 帳票(クールごとの実施計画書・患者向けのスケジュール表)は PDF を新しいタブで開く(§8.25)。

interface RegimenDetailViewProps {
  application: RegimenApplication;
  header: fhir4.ServiceRequest;
  orders: RegimenDayOrder[];
  error?: unknown;
  /** 投与日を暦から開くのと同じ導線(投与日のモーダル)。 */
  onOpenDay: (date: string) => void;
  /** 次クールの登録をモーダルで開く。 */
  onAddCycle: () => void;
  /** 患者の有害事象(適用で絞る前)。 */
  adverseEvents: AdverseEventRecord[];
  /** クールの有害事象の記録をモーダルで開く。 */
  onOpenAdverseEvents: (cycle: number) => void;
  /** 患者の治療効果の評価(系列ごと。適用で絞る前)。 */
  tumorResponses: TumorResponseSeries[];
  /** この適用の治療効果の評価をモーダルで開く。 */
  onOpenTumorResponse: () => void;
  /** 適用の編集(予定クール数・入外区分・プロブレム・コメント)を右ペインで開く。 */
  onEditHeader: () => void;
}

function openPdf(url: string) {
  window.open(url, "_blank", "noopener");
}

function progressLabel(p: CycleProgress | undefined): string {
  if (!p) return "";
  if (p.done) return "完了";
  if (p.skipped) return "中止";
  if (p.completed > 0) return `${p.completed}/${p.total} 実施`;
  return "予定";
}

export function RegimenDetailView({
  application,
  header,
  orders,
  error,
  onOpenDay,
  onAddCycle,
  adverseEvents,
  onOpenAdverseEvents,
  tumorResponses,
  onOpenTumorResponse,
  onEditHeader,
}: RegimenDetailViewProps) {
  const isDoctor = useIsDoctorLogin();
  const response = latestResponseOfTreatment(tumorResponses, application.id);
  const updateStatus = useUpdateRegimenStatus();
  const deleteCycle = useDeleteRegimenCycle();
  const [revoking, setRevoking] = useState(false);
  const [completing, setCompleting] = useState(false);

  const starts = cycleStartDates(orders);
  const progress = cycleProgressOf(orders);
  const cycles = Array.from(starts.keys()).sort((a, b) => a - b);
  const next = nextCycleOf(application, orders);
  const active = application.status === "active";
  const held = application.status === "on-hold";
  const reachedPlanned = application.plannedCycles !== null && next.cycle > application.plannedCycles;

  function handleHold(hold: boolean) {
    updateStatus.mutate({ header, status: hold ? "on-hold" : "active" });
  }

  /** クールごと取り消す(§7.6 C-7)。誤って登録したクールを暦から消すための操作。 */
  function handleDeleteCycle(cycle: number) {
    const targets = cycleOrdersOf(orders, cycle);
    const dates = Array.from(new Set(targets.map((o) => o.date))).sort();
    const message = `第 ${cycle} クール(${dates.length} 日分・${targets.length} 件)を取り消します。\nオーダーは削除され、化学療法室の予約も取り消します。よろしいですか？`;
    if (!window.confirm(message)) return;
    deleteCycle.mutate(targets);
  }

  return (
    <div className="regimen-detail">
      <ErrorBanner error={error ?? updateStatus.error ?? deleteCycle.error} />
      <dl className="regimen-detail__summary">
        <dt>レジメン</dt>
        <dd>
          {application.name}
          <span className="lab-order-item__code">（{application.code}）</span>
        </dd>
        <dt>状態</dt>
        <dd>
          <span className={`regimen-status regimen-status--${application.status}`}>
            {regimenStatusLabel(application.status)}
          </span>
          {application.completedOn && <span className="regimen-detail__since">{application.completedOn}</span>}
          {application.discontinuation?.date && (
            <span className="regimen-detail__since">{application.discontinuation.date}</span>
          )}
        </dd>
        <dt>開始日</dt>
        <dd>{application.startDate}</dd>
        <dt>クール</dt>
        <dd>
          {application.cycleDays > 0 ? `${application.cycleDays} 日/クール` : "—"}
          {application.plannedCycles !== null ? ` · 予定 ${application.plannedCycles} クール` : " · 継続"}
        </dd>
        <dt>体格</dt>
        <dd>
          {[
            application.height !== null ? `身長 ${application.height} cm` : "",
            application.weight !== null ? `体重 ${application.weight} kg` : "",
            application.bsa !== null ? `体表面積 ${application.bsa} m²` : "",
          ]
            .filter(Boolean)
            .join(" / ") || "—"}
        </dd>
        <dt>治療効果</dt>
        <dd className="regimen-detail__response">
          {response?.timepoint.assessment.response ? (
            <>
              <TumorResponseBadge
                response={response.timepoint.assessment.response}
                criteria={response.timepoint.assessment.criteria}
              />
              <span className="regimen-detail__since">
                {response.timepoint.assessment.date}
                {response.timepoint.evaluation?.baselineChange !== null &&
                response.timepoint.evaluation?.baselineChange !== undefined
                  ? ` ${tumorResponseSummary(response.timepoint).replace(/^[^(]*/, "")}`
                  : ""}
              </span>
            </>
          ) : (
            "—"
          )}
          <button
            type="button"
            className="rp-card__compact-button"
            disabled={!isDoctor}
            title={isDoctor ? undefined : "評価は医師が登録します"}
            onClick={onOpenTumorResponse}
          >
            評価
          </button>
        </dd>
        {application.problem && (
          <>
            <dt>プロブレム</dt>
            <dd>{application.problem.display}</dd>
          </>
        )}
        {application.comment && (
          <>
            <dt>コメント</dt>
            <dd>{application.comment}</dd>
          </>
        )}
        {application.discontinuation && (
          <>
            <dt>中止理由</dt>
            <dd>
              {discontinuationReasonLabel(application.discontinuation.reason)}
              {application.discontinuation.note && (
                <span className="regimen-detail__since">{application.discontinuation.note}</span>
              )}
              {application.discontinuation.evidence && (
                <span className="regimen-detail__since">根拠 {application.discontinuation.evidence.display}</span>
              )}
            </dd>
          </>
        )}
      </dl>

      <table className="master-search__table regimen-detail__cycles">
        <thead>
          <tr>
            <th className="rad-item__compact">クール</th>
            <th className="rad-item__compact">Day 1</th>
            <th className="rad-item__compact">進捗</th>
            <th>投与日</th>
            <th>有害事象</th>
            <th className="rad-item__compact"></th>
          </tr>
        </thead>
        <tbody>
          {cycles.map((cycle) => {
            const own = orders.filter((o) => o.ref.cycle === cycle);
            const dates = Array.from(new Set(own.map((o) => o.date))).sort();
            const p = progress.get(cycle);
            const { drugs: withheldDrugs, reason: withheldReason } = cycleWithheldOf(orders, cycle);
            return (
              <tr key={cycle}>
                <td className="rad-item__compact">第 {cycle} クール</td>
                <td className="rad-item__compact">{starts.get(cycle)}</td>
                <td className={`rad-item__compact regimen-detail__progress${p?.done ? " regimen-detail__progress--done" : ""}`}>
                  {progressLabel(p)}
                </td>
                <td>
                  <div className="regimen-detail__days">
                  {dates.map((date) => {
                    const ofDay = own.filter((o) => o.date === date);
                    const cls = ofDay.every((o) => o.status === "cancelled")
                      ? " regimen-detail__day--cancelled"
                      : ofDay.every((o) => isDayOrderDone(o, today()))
                        ? " regimen-detail__day--completed"
                        : "";
                    return (
                      <button
                        key={date}
                        type="button"
                        className={`regimen-detail__day${cls}`}
                        onClick={() => onOpenDay(date)}
                        title={`${date} のオーダーを開く`}
                      >
                        {date.slice(5).replace("-", "/")}
                      </button>
                    );
                  })}
                  {withheldDrugs.length > 0 && (
                    <span className="injection-worklist__reduced">
                      {`休薬: ${withheldText(withheldDrugs, withheldReason)}`}
                    </span>
                  )}
                  </div>
                </td>
                {/* td 自体を flex にすると table-cell でなくなり罫線がズレるので、中に箱を置く
                    (投与日の列も同じ)。 */}
                <td>
                  <div className="regimen-detail__adverse">
                  {adverseEventsOf(adverseEvents, application.id, cycle).map((ae) => (
                    <span
                      key={ae.id}
                      className={`regimen-adverse__grade regimen-adverse__grade--${ae.grade}`}
                      title={ae.note}
                    >
                      {adverseEventLabel(ae)}
                      {!ae.resolved && <span className="regimen-adverse__ongoing">継続</span>}
                    </span>
                  ))}
                  <button
                    type="button"
                    className="rp-card__compact-button"
                    onClick={() => onOpenAdverseEvents(cycle)}
                    title={`第 ${cycle} クールの有害事象を記録`}
                  >
                    記録
                  </button>
                  </div>
                </td>
                {/* 取り消せるのは部門が動き出していないクールだけ。実施・受付・払出が
                    あるクールは日ごとの中止を使う(記録が宙に浮くため)。 */}
                <td className="rad-item__compact">
                  <div className="regimen-detail__row-actions">
                  <button
                    type="button"
                    className="rp-card__compact-button"
                    onClick={() => openPdf(regimenPlanPdfUrl(application.id, cycle))}
                    title={`第 ${cycle} クールの実施計画書を開く`}
                  >
                    計画書
                  </button>
                  {(active || held) && canDeleteCycle(own) && (
                    <button
                      type="button"
                      className="rp-card__compact-button"
                      onClick={() => handleDeleteCycle(cycle)}
                      disabled={deleteCycle.isPending}
                      title={`第 ${cycle} クールのオーダーを削除する`}
                    >
                      取消
                    </button>
                  )}
                  </div>
                </td>
              </tr>
            );
          })}
          {cycles.length === 0 && (
            <tr>
              <td colSpan={6} className="master-search__empty">
                登録されたクールがありません
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {(active || held || cycles.length > 0) && (
        <div className="lab-order-item__actions">
          {active && (
            <button
              type="button"
              onClick={onAddCycle}
              disabled={reachedPlanned}
              title={reachedPlanned ? "予定クール数まで登録済み" : undefined}
            >
              第 {next.cycle} クール登録
            </button>
          )}
          {active && (
            <button type="button" onClick={() => handleHold(true)} disabled={updateStatus.isPending}>
              休止
            </button>
          )}
          {held && (
            <button type="button" onClick={() => handleHold(false)} disabled={updateStatus.isPending}>
              再開
            </button>
          )}
          {(active || held) && (
            <>
              <button type="button" onClick={onEditHeader}>
                適用編集
              </button>
              <button type="button" onClick={() => setCompleting(true)} disabled={updateStatus.isPending}>
                完了
              </button>
              <button type="button" onClick={() => setRevoking(true)} disabled={updateStatus.isPending}>
                レジメン中止
              </button>
            </>
          )}
          {cycles.length > 0 && (
            <button type="button" onClick={() => openPdf(regimenSchedulePdfUrl(application.id))}>
              スケジュール表
            </button>
          )}
        </div>
      )}

      {completing && (
        <RegimenCompleteModal
          application={application}
          header={header}
          orders={orders}
          onClose={() => setCompleting(false)}
          onDone={() => setCompleting(false)}
        />
      )}
      {revoking && (
        <RegimenRevokeModal
          application={application}
          header={header}
          orders={orders}
          tumorResponses={tumorResponses}
          onClose={() => setRevoking(false)}
          onDone={() => setRevoking(false)}
        />
      )}
    </div>
  );
}
