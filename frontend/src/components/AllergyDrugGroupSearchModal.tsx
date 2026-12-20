import { useMemo, useState } from "react";
import type { DrugGroup } from "../api/masterClient";
import { useDrugGroups } from "../api/masterQueries";
import { allergyDrugGroupOptions } from "../fhir/allergyClassHelpers";
import { DrugGroupEntryChips } from "./DrugGroupEntryChips";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

interface AllergyDrugGroupSearchModalProps {
  title: string;
  /** 一覧に出さない群のコード(選択済みのものなど)。 */
  excludeCodes?: readonly string[];
  onSelect: (group: DrugGroup) => void;
  onClose: () => void;
}

// アレルギーの系統として扱う薬剤群の選択。どの範囲を避けることになるかを選ぶ前に見られるよう、構成と除外を並べる。
export function AllergyDrugGroupSearchModal({
  title,
  excludeCodes,
  onSelect,
  onClose,
}: AllergyDrugGroupSearchModalProps) {
  const [query, setQuery] = useState("");
  const { data, error } = useDrugGroups();
  const groups = useMemo(
    () => allergyDrugGroupOptions(data ?? [], query).filter((group) => !excludeCodes?.includes(group.code)),
    [data, query, excludeCodes],
  );

  return (
    <Modal title={title} onClose={onClose} className="modal--wide">
      <div className="master-search__form">
        <label>
          名称・コード・構成
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <ErrorBanner error={error} />
      <div className="master-search__table-wrap">
        <table className="master-search__table">
          <thead>
            <tr>
              <th className="rad-item__compact">名称</th>
              <th>構成</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.id} className="master-search__row" onClick={() => onSelect(group)}>
                <td className="rad-item__compact">{group.name}</td>
                <td>
                  <DrugGroupEntryChips group={group} />
                </td>
              </tr>
            ))}
            {data && groups.length === 0 && (
              <tr>
                <td colSpan={2} className="master-search__empty">
                  該当する系統がありません
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
