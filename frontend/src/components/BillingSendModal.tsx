import { useState } from "react";
import { useCoverages, usePatient } from "../api/queries";
import {
  useBillingPreview,
  useBillingStatus,
  useCancelBilling,
  useSendBilling,
} from "../api/receiptQueries";
import type { BillingItem, BillingLine } from "../api/receiptClient";
import { coverageSetsOf } from "../fhir/coverageHelpers";
import { displayName, hasProvisionalNumber, patientNumberOf } from "../fhir/patientHelpers";
import { localDay, today } from "../lib/dates";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

export interface BillingSendTarget {
  patientId: string;
  patientName: string;
  performDate: string;
  departmentCode?: string;
  practitionerId?: string;
  /** 受付に記録された請求セット。保険の選択の初期値にする。 */
  coverageSetKey?: string;
  /**
   * 入院中の診療行為を送るときの入院。診療日を入院期間(admittedOn から lastDate まで)の中で選べ、
   * 診療科・担当医・保険は入院から決まる。
   */
  admission?: { encounterId: string; admittedOn: string; lastDate: string };
}

const CATEGORY_LABELS: Record<string, string> = {
  oral: "内服",
  as_needed: "頓用",
  topical: "外用",
  lab: "検体検査",
  micro: "細菌検査",
  physio: "生理検査",
  endoscopy: "内視鏡",
  rad: "放射線検査",
  treatment: "処置",
  surgery: "手術",
  injection: "注射",
  transfusion: "輸血",
  pathology: "病理検査",
  rehab: "リハビリ",
  dialysis: "透析",
  radiotherapy: "放射線治療",
  "nutrition-guidance": "栄養指導",
  "medical-management": "指導・管理料",
};

const LINE_KIND_LABELS: Record<BillingLine["kind"], string> = {
  procedure: "手技",
  medicine: "薬剤",
  material: "材料",
  comment: "コメント",
};

/** 剤の見出し。区分名があればそれを先頭に、回数・日数は 1 のとき出さない。 */
function itemHeading(item: BillingItem): string {
  const label = item.class_name ?? CATEGORY_LABELS[item.category] ?? item.category;
  const name = item.name === label ? "" : ` ${item.name}`;
  const times = item.count && item.count !== "1" ? ` ×${item.count}回` : "";
  const days = !item.count && item.days && item.days !== "1" ? ` ${item.days}日分` : "";
  return `${label}${name}${times}${days}`;
}

function performedTime(value: string | undefined): string {
  if (!value || value.length <= 10) return "";
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return "";
  return `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
}

type SentChange = "unchanged" | "changed" | "unknown";

const SENT_CHANGE_LABELS: Record<SentChange, string> = {
  unchanged: "なし",
  changed: "あり",
  unknown: "判定できません",
};

/**
 * 診察終了時の会計送信。何が送られて何が送られないかを見せてから送る。入院患者一覧からは、入院中の
 * 1 日ぶんの診療行為を日付を選んで送る。
 *
 * 送信済みかはレセコンに訊く。送り直しの扱いはレセコンごとに違うので backend のアダプタに任せ、
 * ここでは区別しない。送信後にカルテが変わったかは、送ったときの指紋(状態照会)と今の送信内容の
 * 指紋(プレビュー)を比べて出す。送ったときの指紋が無ければ判定できない。
 */
export function BillingSendModal({
  target,
  onClose,
}: {
  target: BillingSendTarget;
  onClose: () => void;
}) {
  const admission = target.admission;
  const encounterId = admission?.encounterId;
  const [date, setDate] = useState(target.performDate);
  // 入院の診療日は入院期間の中だけ。消したり外れたりした日付では照会しない。
  const dateValid = !admission || (!!date && date >= admission.admittedOn && date <= admission.lastDate);
  const { coverages } = useCoverages(target.patientId);
  const preview = useBillingPreview(target.patientId, date, {
    practitionerId: target.practitionerId,
    encounterId,
    enabled: dateValid,
  });
  const sentStatus = useBillingStatus(target.patientId, date, target.departmentCode, {
    encounterId,
    enabled: dateValid,
  });
  const send = useSendBilling();
  const cancel = useCancelBilling();

  function changeDate(next: string) {
    setDate(next);
    send.reset();
    cancel.reset();
  }

  const [coverageSet, setCoverageSet] = useState("");
  const sets = coverageSetsOf(coverages);
  // 受付に記録された請求セットが選択肢に無いことがある(レセコン側で保険を選ばずに
  // 受付すると「未選択」を表す番号が入る)。選択肢に無いキーをそのまま初期値にすると、
  // 画面には先頭の保険が出たまま別の値を送ってしまうので、先頭に寄せる。
  const fromReception = sets.some((s) => s.key === target.coverageSetKey)
    ? target.coverageSetKey
    : "";
  const selected = coverageSet || fromReception || sets[0]?.key || "";
  const alreadySent = sentStatus.data?.sent ?? false;
  // 会計済み・医事側で編集済みのときは送り直しも取消もできない(理由は backend が返す)。
  const locked = sentStatus.data?.state === "opened" || sentStatus.data?.state === "settled";
  const sentChange: SentChange | undefined =
    !sentStatus.data || sentStatus.data.state === "none" || !preview.data
      ? undefined
      : !sentStatus.data.sent_fingerprint
        ? "unknown"
        : sentStatus.data.sent_fingerprint === preview.data.fingerprint
          ? "unchanged"
          : "changed";
  // 担当医がレセコンの医師コードに対応付いていなければ、送っても弾かれるので先に止める。
  // 仮番号の患者は医事会計に居ないので送れない。先に「保険・公費」の「医事へ登録」で登録する。
  const patient = usePatient(target.patientId).data?.data;
  const unregistered = patient && hasProvisionalNumber(patient) ? patientNumberOf(patient) : undefined;
  const physicianProblem =
    preview.data?.physician && !preview.data.physician.mapped ? preview.data.physician.message : undefined;
  const admissionProblem = preview.data?.inpatient?.problem;

  const items = preview.data?.items ?? [];
  const diagnoses = preview.data?.diagnoses ?? [];
  const skipped = preview.data?.skipped ?? [];
  const result = send.data?.billing;
  const diagnosisResult = send.data?.diagnoses;

  const body = admission
    ? { patient_id: target.patientId, date, encounter_id: encounterId }
    : {
        patient_id: target.patientId,
        date,
        department_code: target.departmentCode,
        practitioner_id: target.practitionerId,
        coverage_set_key: selected || undefined,
      };
  const blocked = locked || !!physicianProblem || !!unregistered || !!admissionProblem || !dateValid;

  return (
    <Modal title={`${admission ? "会計送信" : "医事送信"} — ${target.patientName}`} onClose={onClose}>
      <div className="receipt-send">
        <ErrorBanner error={preview.error ?? send.error ?? cancel.error} />

        <dl className="prescription-detail__common">
          <dt>診療日</dt>
          <dd>
            {admission ? (
              <input
                type="date"
                aria-label="診療日"
                value={date}
                min={admission.admittedOn}
                max={admission.lastDate}
                onChange={(e) => changeDate(e.target.value)}
              />
            ) : (
              date
            )}
          </dd>
          {preview.data?.inpatient?.department_name && (
            <>
              <dt>診療科</dt>
              <dd>{preview.data.inpatient.department_name}</dd>
            </>
          )}
          {sentChange && (
            <>
              <dt>送信後の変更</dt>
              <dd className={sentChange === "changed" ? "receipt-send__ng" : undefined}>
                {SENT_CHANGE_LABELS[sentChange]}
              </dd>
            </>
          )}
        </dl>

        {locked && sentStatus.data?.message && (
          <p className="receipt-send__locked" role="status">
            {sentStatus.data.message}
          </p>
        )}
        {unregistered && (
          <p className="receipt-send__locked" role="alert">
            医事会計に登録されていない患者です（仮番号 {unregistered}）。プロファイルの「保険・公費」の「医事へ登録」で登録してから送信してください。
          </p>
        )}
        {physicianProblem && (
          <p className="receipt-send__locked" role="alert">
            {physicianProblem}
          </p>
        )}
        {admissionProblem && !unregistered && (
          <p className="receipt-send__locked" role="alert">
            {admissionProblem}
          </p>
        )}
        {/* 会計が済んでいれば、その結果(請求額・入金額・未収額)を伝票ごとに見せる。 */}
        {(sentStatus.data?.settlements?.length ?? 0) > 0 && (
          <table className="receipt-send__settlements">
            <thead>
              <tr>
                <th>点数</th>
                <th>請求額</th>
                <th>入金額</th>
                <th>未収額</th>
                <th>負担割合</th>
              </tr>
            </thead>
            <tbody>
              {sentStatus.data?.settlements?.map((s, index) => (
                <tr key={s.invoice_number ?? index}>
                  <td>{s.points.toLocaleString()} 点</td>
                  <td>{s.charge.toLocaleString()} 円</td>
                  <td>{s.paid.toLocaleString()} 円</td>
                  <td className={s.unpaid > 0 ? "receipt-send__ng" : undefined}>
                    {s.unpaid.toLocaleString()} 円
                  </td>
                  <td>{s.copay_rate != null ? `${s.copay_rate}%` : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {!admission && (
          <label className="receipt-send__field">
            保険
            <select value={selected} onChange={(e) => setCoverageSet(e.target.value)}>
              {sets.length === 0 && <option value="">（登録なし）</option>}
              {sets.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {!dateValid ? null : preview.isLoading ? (
          <p>読み込み中...</p>
        ) : (
          <>
            <h3 className="receipt-mapping__title">病名</h3>
            {diagnoses.length === 0 ? (
              <p className="receipt-mapping__empty">送る病名はありません</p>
            ) : (
              <ul className="receipt-send__list">
                {diagnoses.map((d, index) => (
                  <li key={index}>
                    {d.name}
                    {d.main && <span className="condition-badge condition-badge--main">主病</span>}
                    {!d.sendable && <span className="receipt-send__ng">（コードなし）</span>}
                  </li>
                ))}
              </ul>
            )}

            <h3 className="receipt-mapping__title">診療行為</h3>
            {items.length === 0 ? (
              <p className="receipt-mapping__empty">送る診療行為はありません</p>
            ) : (
              <ul className="receipt-send__list">
                {items.map((item, index) => (
                  <li key={index}>
                    <strong>{itemHeading(item)}</strong>
                    {performedTime(item.performed_at) && (
                      <span className="receipt-send__time">{performedTime(item.performed_at)} 実施</span>
                    )}
                    {item.usage_name && <div>{item.usage_name}</div>}
                    <ul>
                      {item.lines.map((line, i) => (
                        <li key={i}>
                          <span className={`receipt-send__kind receipt-send__kind--${line.kind}`}>
                            {LINE_KIND_LABELS[line.kind] ?? line.kind}
                          </span>
                          {line.name || line.code}
                          {line.quantity && (line.quantity !== "1" || line.unit)
                            ? ` ${line.quantity}${line.unit ?? ""}`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}

            {skipped.length > 0 && (
              <>
                <h3 className="receipt-mapping__title">送れない項目</h3>
                <ul className="receipt-send__list receipt-send__list--ng">
                  {skipped.map((s, index) => (
                    <li key={index}>
                      [{s.kind}] {s.name} — {s.reason}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}

        {result && (
          <p
            className={
              result.outcome === "failed"
                ? "connection-settings-form__test-error"
                : "connection-settings-form__success"
            }
            role="status"
          >
            {result.message}
            {result.warnings.length > 0 && `（警告 ${result.warnings.length} 件）`}
            {result.skipped.length > 0 && `（送れなかった項目 ${result.skipped.length} 件）`}
          </p>
        )}
        {/* 病名と診療行為は別々に送るので、片方だけ落ちることがある。
            診療行為が通っていても病名の失敗は隠さない。 */}
        {diagnosisResult && (
          <p
            className={
              diagnosisResult.outcome === "failed"
                ? "connection-settings-form__test-error"
                : "connection-settings-form__success"
            }
            role="status"
          >
            病名: {diagnosisResult.message}
          </p>
        )}
        {cancel.data && (
          <p className="connection-settings-form__success" role="status">
            {cancel.data.message}
          </p>
        )}

        <div className="connection-settings-form__actions">
          <button
            type="button"
            disabled={send.isPending || items.length === 0 || blocked}
            onClick={() => send.mutate(body)}
          >
            {send.isPending ? "送信中..." : alreadySent ? "再送信" : "送信"}
          </button>
          {alreadySent && (
            <button
              type="button"
              disabled={cancel.isPending || locked}
              onClick={() =>
                cancel.mutate({
                  patient_id: target.patientId,
                  date,
                  department_code: target.departmentCode,
                  encounter_id: encounterId,
                })
              }
            >
              {cancel.isPending ? "取消中..." : "送信取消"}
            </button>
          )}
          <button type="button" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * 入院中の診療行為の会計送信(入院患者一覧の行の「会計送信」)。診療日は入院日から今日(退院していれば退院日)まで。
 */
export function InpatientBillingSendModal({
  encounter,
  patient,
  onClose,
}: {
  encounter: fhir4.Encounter;
  patient?: fhir4.Patient;
  onClose: () => void;
}) {
  const patientId = patient?.id ?? encounter.subject?.reference?.split("/").pop() ?? "";
  const admittedOn = localDay(encounter.period?.start);
  const lastDate = encounter.period?.end ? localDay(encounter.period.end) : today();
  if (!encounter.id || !patientId || !admittedOn) return null;

  return (
    <BillingSendModal
      target={{
        patientId,
        patientName: patient ? displayName(patient) : (encounter.subject?.display ?? ""),
        performDate: lastDate,
        admission: { encounterId: encounter.id, admittedOn, lastDate },
      }}
      onClose={onClose}
    />
  );
}
