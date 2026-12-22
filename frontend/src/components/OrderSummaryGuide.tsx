import {
  OUTPATIENT_ORDER_MARKS,
  OUTPATIENT_ORDER_STAGE_LABELS,
  type OutpatientOrderStage,
} from "../fhir/outpatientOrderProgressHelpers";
import { Modal } from "./Modal";

// 外来・救急の患者一覧の「当日オーダー」列の見方。列見出しの「?」から開く。
// 印の見た目は一覧と同じクラス(outpatient__order)で見本を出す。段階の判定は
// fhir/outpatientOrderProgressHelpers.ts の outpatientOrderSummaries と揃える。

const STAGE_ROWS: { stage: OutpatientOrderStage; look: string; description: string }[] = [
  { stage: "result", look: "青の塗り", description: "検査結果が報告済み(訂正・追加の報告を含む)" },
  { stage: "partial", look: "青の枠", description: "検査結果の中間報告がある" },
  { stage: "done", look: "灰の塗り", description: "その日に実施済み" },
  { stage: "accepted", look: "紫の枠", description: "部門が受け付けた。まだ実施していない" },
  { stage: "requested", look: "枠のみ", description: "依頼のまま。部門がまだ受け付けていない" },
];

export function OrderSummaryGuide({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="当日オーダーの見方" onClose={onClose}>
      <div className="patient-chart__guide">
        <section>
          <h3>表示する内容</h3>
          <ul className="patient-chart__guide-text">
            <li>その日の外来のオーダーを、種別ごとに 1 文字の印で並べます。入院のオーダーと、中止・取消したオーダーは出しません。</li>
            <li>同じ種別に複数のオーダーがあるときは、いちばん進んでいない段階を出します。</li>
            <li>印に乗せると、種別と段階、オーダーごとの名称と進み具合が出ます。</li>
            <li>
              検査(検・菌・病・放・生・内)が依頼・受付のまま診察終了にすると、一時終了にするかを選べます。
            </li>
          </ul>
        </section>

        <section>
          <h3>段階</h3>
          <table className="extract-guide__table order-guide__stages">
            <tbody>
              {STAGE_ROWS.map((row) => (
                <tr key={row.stage}>
                  <th>
                    <span className={`outpatient__order outpatient__order--${row.stage}`} aria-hidden="true">
                      検
                    </span>
                    {OUTPATIENT_ORDER_STAGE_LABELS[row.stage]}
                  </th>
                  <td className="order-guide__look">{row.look}</td>
                  <td>{row.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h3>種別</h3>
          <ul className="order-guide__marks">
            {OUTPATIENT_ORDER_MARKS.map((item) => (
              <li key={item.mark}>
                <span className="outpatient__order" aria-hidden="true">
                  {item.mark}
                </span>
                {item.label}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Modal>
  );
}
