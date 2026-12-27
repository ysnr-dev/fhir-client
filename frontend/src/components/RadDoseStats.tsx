import { useMemo, useState } from "react";
import { useRadItemsByCodes } from "../api/masterQueries";
import { useRadPerformRecords } from "../api/queries";
import {
  DRL_COLUMN_BY_DOSE,
  doseValueLabel,
  expectsDose,
  hasDose,
  radDoseStats,
  retakeCounts,
  type DrlByItemCode,
} from "../fhir/radDoseHelpers";
import { RAD_RETAKE_REASONS, type DoseKey } from "../fhir/radResultHelpers";
import { csvBlob } from "../lib/csv";
import { addDays, today } from "../lib/dates";
import { downloadBlob } from "../lib/download";
import { DateInput } from "./DateInput";
import { ErrorBanner } from "./ErrorBanner";
import { HelpTip } from "./HelpTip";
import { StatCell, StatSection, StatSections, StatTile, StatTiles } from "./StatSummary";
import { LoadingSpinner } from "./LoadingSpinner";

// 施設の線量集計(docs/rad-result-design.md §8.2)。放射線検査一覧の「線量集計」タブ。
// 期間の実施から、撮影内容 × 線量項目ごとの分布を出し、中央値を撮影項目マスタの
// 診断参考レベル(DRL)と比べる。再撮影の割合と理由の内訳も同じ期間で出す。

const FORMULA = {
  recorded: "線量を記録した実施 ÷ 線量の欄が出る検査(CT・血管撮影・透視・核医学)の実施。",
  retake: "再撮影ありの実施 ÷ 期間の実施。",
  exceeded: "中央値が撮影項目マスタの診断参考レベルを超えた行の数。",
  median: "期間の実施の中央値。診断参考レベルを超えると色が変わる。",
};

function percentLabel(numerator: number, denominator: number): string {
  return denominator > 0 ? `${Math.round((numerator / denominator) * 1000) / 10}` : "-";
}

export function RadDoseStats() {
  const [to, setTo] = useState(today);
  const [from, setFrom] = useState(() => addDays(today(), -89));
  const [locationId, setLocationId] = useState("");
  // 合計と分布に使うので、読み切れないときは欠けたまま出さずエラーにする。
  const query = useRadPerformRecords({ from, to, complete: true }, Boolean(from && to));

  const all = useMemo(() => query.data?.records ?? [], [query.data]);
  // 撮影室の選択肢は期間の実施から拾う(その期間に使っていない部屋を並べても仕方がない)。
  const rooms = useMemo(() => {
    const byId = new Map<string, string>();
    for (const record of all) {
      if (record.locationId) byId.set(record.locationId, record.locationName || record.locationId);
    }
    return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ja"));
  }, [all]);
  const records = useMemo(
    () => (locationId ? all.filter((record) => record.locationId === locationId) : all),
    [all, locationId],
  );

  const itemCodes = useMemo(
    () => records.flatMap((record) => record.items.map((item) => item.code)),
    [records],
  );
  const items = useRadItemsByCodes(itemCodes);
  const drls = useMemo(() => {
    const map: DrlByItemCode = new Map();
    for (const item of items.data?.items ?? []) {
      const levels: Partial<Record<DoseKey, number>> = {};
      for (const key of Object.keys(DRL_COLUMN_BY_DOSE) as DoseKey[]) {
        const raw = item[DRL_COLUMN_BY_DOSE[key]];
        if (raw != null && Number.isFinite(Number(raw))) levels[key] = Number(raw);
      }
      map.set(item.item_code, levels);
    }
    return map;
  }, [items.data]);

  const stats = useMemo(() => radDoseStats(records, drls), [records, drls]);
  const retakes = useMemo(() => retakeCounts(records), [records]);
  const expected = records.filter((record) => expectsDose(record) || hasDose(record));
  const recorded = expected.filter(hasDose).length;
  const retakeTotal = [...retakes.values()].reduce((sum, count) => sum + count, 0);
  const exceeded = stats.filter((row) => row.exceeded).length;

  function handleCsv() {
    const header = ["撮影内容", "線量項目", "単位", "件数", "中央値", "75パーセンタイル", "最大", "診断参考レベル", "超過"];
    const rows = stats.map((row) => [
      row.itemLabel,
      row.field.display,
      row.field.unit,
      row.count,
      doseValueLabel(row.median),
      doseValueLabel(row.p75),
      doseValueLabel(row.max),
      doseValueLabel(row.drl),
      row.exceeded ? "超過" : "",
    ]);
    downloadBlob(csvBlob(header, rows), `線量集計_${from}_${to}.csv`);
  }

  return (
    <>
      <div className="patient-search-form">
        <label>
          開始日
          <DateInput
            type="date"
            value={from}
            max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
          />
        </label>
        <label>
          終了日
          <DateInput
            type="date"
            value={to}
            min={from}
            onChange={(e) => e.target.value && setTo(e.target.value)}
          />
        </label>
        <label>
          撮影室
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">すべて</option>
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ErrorBanner error={query.error ?? items.error} />

      {query.isLoading ? (
        <LoadingSpinner />
      ) : (
        <>
          <StatTiles>
            <StatTile label="実施" value={records.length} unit="件" />
            <StatTile
              label="線量の記録率"
              help={FORMULA.recorded}
              value={percentLabel(recorded, expected.length)}
              unit="%"
              meter={expected.length > 0 ? (recorded / expected.length) * 100 : null}
              sub={`${recorded} / ${expected.length} 件`}
            />
            <StatTile
              label="診断参考レベル超過"
              help={FORMULA.exceeded}
              value={exceeded}
              unit="項目"
              alert={exceeded > 0}
            />
            <StatTile
              label="再撮影率"
              help={FORMULA.retake}
              value={percentLabel(retakeTotal, records.length)}
              unit="%"
              sub={`${retakeTotal} / ${records.length} 件`}
            />
          </StatTiles>

          <StatSections>
            <StatSection
              title="撮影内容ごとの線量"
              actions={
                <button
                  type="button"
                  className="rp-card__compact-button"
                  disabled={stats.length === 0}
                  onClick={handleCsv}
                >
                  CSV
                </button>
              }
            >
              <table className="lab-worklist stat-table">
                <thead>
                  <tr>
                    <th>撮影内容</th>
                    <th>線量項目</th>
                    <th className="stat-table__num stat-table__group-start">件数</th>
                    <th className="stat-table__num">
                      中央値 <HelpTip text={FORMULA.median} />
                    </th>
                    <th className="stat-table__num">75%値</th>
                    <th className="stat-table__num">最大</th>
                    <th className="stat-table__num stat-table__group-start">診断参考レベル</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.map((row) => (
                    <tr key={row.key}>
                      <td>{row.itemLabel}</td>
                      <td>{`${row.field.display}(${row.field.unit})`}</td>
                      <StatCell groupStart value={row.count} />
                      <StatCell
                        value={doseValueLabel(row.median)}
                        strong
                        tone={row.exceeded ? "alert" : undefined}
                      />
                      <StatCell value={doseValueLabel(row.p75)} />
                      <StatCell value={doseValueLabel(row.max)} />
                      <StatCell groupStart value={doseValueLabel(row.drl)} />
                    </tr>
                  ))}
                  {stats.length === 0 && (
                    <tr>
                      <td colSpan={7} className="master-search__empty">
                        この期間に線量の記録はありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </StatSection>

            <StatSection title="再撮影の理由">
              <table className="lab-worklist stat-table">
                <thead>
                  <tr>
                    <th>理由</th>
                    <th className="stat-table__num stat-table__group-start">件数</th>
                  </tr>
                </thead>
                <tbody>
                  {RAD_RETAKE_REASONS.map((reason) => (
                    <tr key={reason.code}>
                      <td>{reason.display}</td>
                      <StatCell groupStart value={retakes.get(reason.code) ?? 0} />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>合計</th>
                    <StatCell groupStart strong value={retakeTotal} />
                  </tr>
                </tfoot>
              </table>
            </StatSection>
          </StatSections>
        </>
      )}
    </>
  );
}
