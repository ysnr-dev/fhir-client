import type { RegimenDetail } from "../api/masterClient";
import { adverseEventLabel, type AdverseEventRecord } from "../fhir/adverseEventHelpers";
import type { BodyChange, LabCheckSummary, LabCriterionCheck } from "../fhir/regimenCheckHelpers";
import { validDaysOf } from "../fhir/regimenCheckHelpers";
import type { CumulativeDoseCheck } from "../fhir/regimenCumulativeHelpers";
import {
  CTCAE_GRADE_OPTIONS,
  REGIMEN_EMETIC_RISK_OPTIONS,
  REGIMEN_LAB_CATEGORY_OPTIONS,
  REGIMEN_PURPOSE_OPTIONS,
} from "../fhir/regimenHelpers";
import { displayOf } from "../fhir/shared";
import { treatmentNames, tumorResponseSummary, type TreatmentResponse } from "../fhir/tumorResponseHelpers";
import { TumorResponseBadge } from "./TumorResponseBadge";

// 適用フォーム・次クール登録フォームの上に出す「読むための面」。レジメンマスタが
// 持っている適応基準・中止基準・副作用は、投与量を決める前に医師が見るものなので、
// オーダーを作る画面に持ってくる。
// 設計は docs/chemo-regimen-design.md §7.6 A。

/**
 * 折りたためる区画。見出しの横に要約を出し、中身は開いたときだけ読む。
 * 開閉はブラウザに任せる(details)。既定の開閉だけ props で決める。
 */
export function RegimenFold({
  title,
  summary,
  summaryClassName = "",
  open,
  children,
}: {
  title: React.ReactNode;
  summary?: React.ReactNode;
  summaryClassName?: string;
  open: boolean;
  children: React.ReactNode;
}) {
  return (
    <details className="regimen-apply__fold" open={open}>
      <summary>
        <span className="regimen-apply__fold-title">{title}</span>
        {summary && <span className={`regimen-apply__fold-summary ${summaryClassName}`.trim()}>{summary}</span>}
      </summary>
      {children}
    </details>
  );
}

/** 投与前チェック(適応基準 × 直近の検査結果)。基準外でも登録は止めない。 */
export function RegimenLabCheck({
  checks,
  summary,
}: {
  checks: LabCriterionCheck[];
  summary: LabCheckSummary;
}) {
  if (checks.length === 0) return null;

  const notes = [
    summary.out > 0 ? `基準外 ${summary.out} 件` : "",
    summary.missing > 0 ? `値なし ${summary.missing} 件` : "",
    summary.unjudged > 0 ? `判定できない ${summary.unjudged} 件` : "",
    summary.stale > 0 ? `古い結果 ${summary.stale} 件` : "",
  ].filter(Boolean);

  return (
    <RegimenFold
      title="投与前チェック"
      summary={notes.length > 0 ? notes.join(" · ") : "すべて適合"}
      summaryClassName={summary.out > 0 ? "regimen-apply__fold-summary--out" : ""}
      open={summary.out > 0 || summary.missing > 0 || summary.unjudged > 0}
    >
      <table className="master-search__table regimen-check__table">
        <thead>
          <tr>
            <th>項目</th>
            <th>基準</th>
            <th>直近値</th>
            <th>採取日</th>
            <th>判定</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <tr key={check.criterion.id}>
              <td>
                {check.criterion.item_name}
                <span className="lab-order-item__code">
                  {displayOf(REGIMEN_LAB_CATEGORY_OPTIONS, check.criterion.category)}
                </span>
              </td>
              <td>{check.range}</td>
              <td>
                {check.value ? (
                  <>
                    {check.value}
                    {check.unit && ` ${check.unit}`}
                    {check.derived && <span className="lab-order-item__code">計算値</span>}
                  </>
                ) : (
                  "—"
                )}
              </td>
              <td>
                {check.date || "—"}
                {check.stale && (
                  <span
                    className="regimen-check__stale"
                    title={`有効な結果は ${validDaysOf(check.criterion)} 日前まで`}
                  >
                    古い
                  </span>
                )}
              </td>
              <td>
                {check.status === "out" && <span className="regimen-check__verdict--out">基準外</span>}
                {check.status === "ok" && <span className="regimen-check__verdict--ok">適合</span>}
                {check.status === "unknown" && (
                  <span className="regimen-check__verdict--unknown">{check.note || "—"}</span>
                )}
                {check.status !== "unknown" && check.note && (
                  <span className="regimen-check__note">{check.note}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </RegimenFold>
  );
}

/**
 * 累積投与量(§7.6 A-5)。上限を持つ薬剤だけ、登録済み + 今回を上限と並べる。
 * 上限を超えても登録は止めない(警告で理由を求める)。
 */
export function RegimenCumulativeCheck({ checks }: { checks: CumulativeDoseCheck[] }) {
  if (checks.length === 0) return null;
  const over = checks.filter((c) => c.status === "over").length;
  const unknown = checks.filter((c) => c.status === "unknown").length;
  const notes = [over > 0 ? `上限超過 ${over} 件` : "", unknown > 0 ? `確認できない ${unknown} 件` : ""].filter(
    Boolean,
  );

  return (
    <RegimenFold
      title="累積投与量"
      summary={notes.length > 0 ? notes.join(" · ") : "上限内"}
      summaryClassName={over > 0 ? "regimen-apply__fold-summary--out" : ""}
      open={over > 0 || unknown > 0}
    >
      <table className="master-search__table regimen-cumulative__table">
        <thead>
          <tr>
            <th>成分</th>
            <th>上限</th>
            <th>登録済み</th>
            <th>今回</th>
            <th>合計</th>
            <th>判定</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <tr key={check.rule.id}>
              <td title={check.name}>{check.rule.name}</td>
              <td>
                {check.limit} {check.unit}
              </td>
              <td>
                {check.registered} {check.unit}
                <span className="regimen-cumulative__sub">
                  {check.registeredCount} 回 · 実施済 {check.administered}
                </span>
              </td>
              <td>{check.planned !== null ? `${check.planned} ${check.unit}` : "—"}</td>
              <td>
                {check.total} {check.unit}
                {check.limit > 0 && (
                  <span className="regimen-cumulative__sub">{Math.round((check.total / check.limit) * 100)}%</span>
                )}
              </td>
              <td>
                {check.status === "over" && <span className="regimen-check__verdict--out">上限超過</span>}
                {check.status === "ok" && <span className="regimen-check__verdict--ok">上限内</span>}
                {check.status === "unknown" && <span className="regimen-check__verdict--unknown">確認できない</span>}
                {check.note && <span className="regimen-check__note">{check.note}</span>}
                {check.status === "over" && check.rule.message && (
                  <span className="regimen-check__note">{check.rule.message}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </RegimenFold>
  );
}

/**
 * レジメンマスタの臨床情報(制吐リスク・適応疾患・中止/減量基準・副作用・参考文献)。
 * 毎回読むものではないので畳んでおき、見出しに分類だけ出す。
 */
export function RegimenInfoView({ regimen }: { regimen: RegimenDetail }) {
  const rows: { label: string; value: React.ReactNode }[] = [];

  const head = [
    displayOf(REGIMEN_PURPOSE_OPTIONS, regimen.purpose),
    regimen.emetic_risk ? `制吐リスク ${displayOf(REGIMEN_EMETIC_RISK_OPTIONS, regimen.emetic_risk)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  if (regimen.indications.length > 0) {
    rows.push({
      label: "適応疾患",
      value: regimen.indications
        .map((i) => (i.icd10 ? `${i.name}（${i.icd10}）` : i.name))
        .join(" / "),
    });
  }
  if (regimen.indication_note) rows.push({ label: "適応の補足", value: regimen.indication_note });
  if (regimen.discontinuation_criteria) {
    rows.push({ label: "中止基準", value: regimen.discontinuation_criteria });
  }
  if (regimen.dose_reduction_criteria) {
    rows.push({ label: "減量基準", value: regimen.dose_reduction_criteria });
  }
  if (regimen.adverse_events.length > 0) {
    rows.push({
      label: "想定される副作用",
      value: (
        <ul className="regimen-info__list">
          {regimen.adverse_events.map((ae) => (
            <li key={ae.id}>
              {ae.term}
              {ae.grade !== null && CTCAE_GRADE_OPTIONS.includes(String(ae.grade)) && (
                <span className="lab-order-item__code">Grade {ae.grade}</span>
              )}
              {ae.note && <span className="regimen-info__note">{ae.note}</span>}
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (regimen.references_note) rows.push({ label: "参考文献", value: regimen.references_note });

  if (rows.length === 0) return null;

  return (
    <RegimenFold title="レジメンの情報" summary={head || undefined} open={false}>
      <dl className="regimen-info">
        {rows.map((row) => (
          <div key={row.label} className="regimen-info__row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </RegimenFold>
  );
}

/** 次クール登録で前回の体格と比べる(体重が動いていれば投与量を見直す)。 */
export function RegimenBodyChange({
  previous,
  change,
}: {
  previous: { height: number | null; weight: number | null; bsa: number | null };
  change: BodyChange | null;
}) {
  const label = [
    previous.height !== null ? `${previous.height} cm` : "",
    previous.weight !== null ? `${previous.weight} kg` : "",
    previous.bsa !== null ? `${previous.bsa} m²` : "",
  ]
    .filter(Boolean)
    .join(" / ");
  if (!label) return null;

  return (
    <div className="regimen-editor__derived">
      前回の体格
      <strong>
        {label}
        {change && change.deltaKg !== 0 && (
          <span className={`regimen-apply__delta${change.warn ? " regimen-apply__delta--warn" : ""}`}>
            {change.deltaKg > 0 ? "+" : ""}
            {change.deltaKg} kg（{Math.round(change.ratio * 1000) / 10}%）
          </span>
        )}
      </strong>
    </div>
  );
}

/** 前クールまでの有害事象(次クール登録で減量・継続の判断材料にする。§7.6 C-3)。`cycle` は前クール。 */
export function RegimenPreviousAdverseEvents({ cycle, records }: { cycle: number; records: AdverseEventRecord[] }) {
  if (records.length === 0) return null;
  const maxGrade = Math.max(...records.map((r) => r.grade));
  const ongoing = records.filter((r) => !r.resolved).length;
  return (
    <RegimenFold
      title={`第 ${cycle} クールまでの有害事象`}
      summary={[`${records.length} 件`, ongoing > 0 ? `継続中 ${ongoing} 件` : "", `最大 Grade ${maxGrade}`]
        .filter(Boolean)
        .join(" · ")}
      open
    >
      <ul className="regimen-adverse__list regimen-adverse__list--compact">
        {records.map((r) => (
          <li key={r.id} className="regimen-adverse__item">
            <span className={`regimen-adverse__grade regimen-adverse__grade--${r.grade}`}>G{r.grade}</span>
            <span className="regimen-adverse__term">{adverseEventLabel(r).replace(/ G\d$/, "")}</span>
            <span className="regimen-adverse__period">
              {r.onset}
              {r.resolved ? ` 〜 ${r.resolved}` : " 〜（継続中）"}
              {r.cycle ? ` 第 ${r.cycle} クール` : ""}
            </span>
            {r.note && <span className="regimen-adverse__note">{r.note}</span>}
          </li>
        ))}
      </ul>
    </RegimenFold>
  );
}

/** その適用の最新の治療効果(次クール登録で継続の判断材料にする。docs/tumor-response-design.md §4.3)。 */
export function RegimenLatestResponse({ response }: { response: TreatmentResponse | null }) {
  const assessment = response?.timepoint.assessment;
  if (!response || !assessment?.response) return null;
  return (
    <RegimenFold title="治療効果" summary={`${assessment.date} ${tumorResponseSummary(response.timepoint)}`} open>
      <ul className="regimen-adverse__list regimen-adverse__list--compact">
        <li className="regimen-adverse__item">
          <TumorResponseBadge response={assessment.response} criteria={assessment.criteria} />
          <span className="regimen-adverse__term">{treatmentNames(assessment)}</span>
          <span className="regimen-adverse__period">{assessment.date}</span>
          {assessment.note && <span className="regimen-adverse__note">{assessment.note}</span>}
        </li>
      </ul>
    </RegimenFold>
  );
}
