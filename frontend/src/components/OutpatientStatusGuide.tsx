import { EXAM_PAUSED_CODE, IN_EXAM_STATUS, outpatientStatusLabelOf } from "../fhir/outpatientEncounterHelpers";
import { ROW_BILLING_LABEL } from "../lib/receiptBillingState";
import { Modal } from "./Modal";

// 外来患者一覧の「状態」列の見方。列見出しの「?」から開く。
// 状態の見本は一覧と同じクラス(outpatient__status / outpatient__billing)で出す。
// 状態の判定は fhir/outpatientEncounterHelpers.ts の outpatientStatusCode と揃える。

const STATUS_ROWS: { code: string; look: string; description: string }[] = [
  { code: "booked", look: "枠のみ", description: "予約があり、まだ受付していない。「受付」で受付済になる" },
  {
    code: "checked-in",
    look: "紫の塗り",
    description: "受付済みで診察を待っている。待ち時間を数える。「診察開始」で診察中になる",
  },
  {
    code: IN_EXAM_STATUS,
    look: "青の塗り",
    description: "診察を始めた。「診察終了」で診療済になる。未実施の検査があるときは一時終了も選べる",
  },
  {
    code: EXAM_PAUSED_CODE,
    look: "紫の枠",
    description: "検査などで診察室を離れている。「診察再開」で診察中に戻る",
  },
  { code: "fulfilled", look: "青の枠", description: "診察が終わった" },
  {
    code: "noshow",
    look: "暗い塗り",
    description: "予約の日に来院しなかった。行のメニューの「未来院」で付け、「未来院取消」で予約済に戻す",
  },
];

const BILLING_ROWS: { state: "unsent" | "sent" | "settled" | "changed"; label: string; look: string; description: string }[] = [
  {
    state: "unsent",
    label: ROW_BILLING_LABEL.unsent,
    look: "橙の枠",
    description: "診察が終わり、医事会計にまだ何も送っていない",
  },
  {
    state: "sent",
    label: ROW_BILLING_LABEL.sent,
    look: "緑の枠",
    description: "医事会計に送った(医事会計側で展開・編集されたものを含む)",
  },
  { state: "settled", label: ROW_BILLING_LABEL.settled, look: "青の枠", description: "医事会計で会計が済んだ" },
  {
    state: "changed",
    label: "変更あり",
    look: "橙の枠",
    description: "医事会計に送った後にカルテが変わった",
  },
];

export function OutpatientStatusGuide({ billingEnabled, onClose }: { billingEnabled: boolean; onClose: () => void }) {
  return (
    <Modal title="状態の見方" onClose={onClose}>
      <div className="patient-chart__guide">
        <section>
          <h3>状態</h3>
          <table className="extract-guide__table status-guide__table">
            <tbody>
              {STATUS_ROWS.map((row) => (
                <tr key={row.code}>
                  <th>
                    <span className={`outpatient__status outpatient__status--${row.code}`}>
                      {outpatientStatusLabelOf(row.code)}
                    </span>
                  </th>
                  <td className="status-guide__look">{row.look}</td>
                  <td>{row.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {billingEnabled && (
          <section>
            <h3>医事送信</h3>
            <ul className="patient-chart__guide-text">
              <li>レセコン連携が有効なとき、診察が終わった受診と医事会計に送った受診に、状態の横に印を添えます。</li>
            </ul>
            <table className="extract-guide__table status-guide__table">
              <tbody>
                {BILLING_ROWS.map((row) => (
                  <tr key={row.state}>
                    <th>
                      <span className={`outpatient__billing outpatient__billing--${row.state}`}>{row.label}</span>
                    </th>
                    <td className="status-guide__look">{row.look}</td>
                    <td>{row.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </Modal>
  );
}
