import {
  addDoseLevel,
  addDoseRow,
  STANDARD_DOSE_LEVEL,
  type DoseTableLevelDraft,
  type DoseTableRowDraft,
} from "../fhir/regimenDoseTable";
import { numOrNull } from "../lib/form";
import { TrashIcon } from "./icons/TrashIcon";

// レジメン編集画面の用量表(docs/chemo-regimen-design.md §8.35)。段階ごとの表を横に並べる。
// 添付文書と見比べられるように 1 回量で入れ、1 日量と製剤数は確かめるために出す。

interface RegimenDoseTableEditorProps {
  levels: DoseTableLevelDraft[];
  unit: string;
  /** 用法の 1 日の回数。用法が未選択などで分からなければ null。 */
  times: number | null;
  /** 1 [製剤の単位] あたりの量。換算が無ければ null。 */
  factor: number | null;
  packUnit: string;
  onChange: (levels: DoseTableLevelDraft[]) => void;
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

export function RegimenDoseTableEditor({
  levels,
  unit,
  times,
  factor,
  packUnit,
  onChange,
}: RegimenDoseTableEditorProps) {
  function changeLevel(key: number, change: (level: DoseTableLevelDraft) => DoseTableLevelDraft) {
    onChange(levels.map((level) => (level.key === key ? change(level) : level)));
  }

  function changeRow(levelKey: number, rowKey: number, patch: Partial<DoseTableRowDraft>) {
    changeLevel(levelKey, (level) => ({
      ...level,
      rows: level.rows.map((row) => (row.key === rowKey ? { ...row, ...patch } : row)),
    }));
  }

  return (
    <div className="regimen-dose-table">
      {levels.map((level, levelIndex) => (
        <div key={level.key} className="regimen-dose-table__level">
          <div className="regimen-dose-table__head">
            {levelIndex === 0 ? (
              <span className="regimen-dose-table__name">{level.name || STANDARD_DOSE_LEVEL}</span>
            ) : (
              <>
                <input
                  type="text"
                  value={level.name}
                  aria-label="段階の名称"
                  onChange={(e) => changeLevel(level.key, (l) => ({ ...l, name: e.target.value }))}
                />
                <button
                  type="button"
                  className="rp-card__icon-button"
                  onClick={() => onChange(levels.filter((l) => l.key !== level.key))}
                  title={`${level.name || "段階"}を削除`}
                  aria-label={`${level.name || "段階"}を削除`}
                >
                  <TrashIcon />
                </button>
              </>
            )}
          </div>
          <table>
            <thead>
              <tr>
                <th>体表面積(m²)</th>
                <th>1 回量({unit})</th>
                <th>1 日量</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {level.rows.map((row, rowIndex) => {
                const last = rowIndex === level.rows.length - 1;
                const lower = level.rows[rowIndex - 1]?.under;
                const dose = numOrNull(row.dose);
                const packs = dose !== null && factor ? rounded(dose / factor) : null;
                return (
                  <tr key={row.key}>
                    <td>
                      <span className="regimen-dose-table__range">
                        {lower !== undefined && <span>{lower || "—"} 以上</span>}
                        {!last && (
                          <>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={row.under}
                              aria-label="体表面積の上限"
                              onChange={(e) => changeRow(level.key, row.key, { under: e.target.value })}
                            />
                            未満
                          </>
                        )}
                        {last && lower === undefined && "すべて"}
                      </span>
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={row.dose}
                        aria-label="1 回量"
                        onChange={(e) => changeRow(level.key, row.key, { dose: e.target.value })}
                      />
                      {packs !== null && (
                        <span
                          className={`regimen-editor__suffix${Number.isInteger(packs) ? "" : " regimen-dose-table__fraction"}`}
                        >
                          {packs} {packUnit}
                        </span>
                      )}
                    </td>
                    <td className="regimen-dose-table__daily">
                      {dose !== null && times ? `${rounded(dose * times)} ${unit}` : "—"}
                    </td>
                    <td>
                      {level.rows.length > 1 && (
                        <button
                          type="button"
                          className="rp-card__icon-button"
                          onClick={() =>
                            changeLevel(level.key, (l) => ({ ...l, rows: l.rows.filter((r) => r.key !== row.key) }))
                          }
                          title="区分を削除"
                          aria-label="区分を削除"
                        >
                          <TrashIcon />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button
            type="button"
            className="rp-card__compact-button"
            onClick={() => changeLevel(level.key, addDoseRow)}
          >
            ＋ 区分
          </button>
        </div>
      ))}
      <button type="button" className="rp-card__compact-button" onClick={() => onChange(addDoseLevel(levels))}>
        ＋ 減量段階
      </button>
    </div>
  );
}
