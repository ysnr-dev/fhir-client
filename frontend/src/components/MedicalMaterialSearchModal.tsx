import { useState, type FormEvent } from "react";
import type { MedicalMaterial } from "../api/masterClient";
import { useMedicalMaterialGroups, useMedicalMaterialSearch } from "../api/masterQueries";
import {
  DatasetPickModeTabs,
  DatasetPickTable,
  useDatasetPickMode,
  type DatasetPickProps,
} from "./DatasetPickList";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

// レセプト電算の特定器材マスタから 1 件選ぶ。放射線器材マスタで、実際の製品に
// 算定用の特定器材コードを紐付けるときに使う。
//
// 収載名は「中心静脈用カテーテル（標準・シングルルーメン）」のような概念的な区分で、
// 製品名では引けない。基本漢字名称の方が区分の意味が分かりやすいので併せて出す。
//
// 左に告示の区分(材料価格基準の別表で絞れる)、右に器材を並べる。語は収載名・カナ・基本名称・コードに当て、
// 左の区分には当たった件数が付く(当たった区分だけが残る)。語が 1 件も当たらないときは区分がすべて残るので、
// 区分をたどって、マスタに無いのか語が合わないのかを確かめられる。

interface Props {
  onSelect: (material: MedicalMaterial) => void;
  /**
   * 実施入力データセットに登録された候補から選ぶモード。渡すとモード切替が出て、
   * 候補があるときはそちらから始まる。渡さなければ全件検索だけ。
   */
  datasetPick?: DatasetPickProps;
  /** 世代を選ぶ基準日(YYYY-MM-DD。実施日)。省略は今日。 */
  on?: string;
  onClose: () => void;
}

export function MedicalMaterialSearchModal({ onSelect, onClose, datasetPick, on }: Props) {
  const [mode, setMode] = useDatasetPickMode(datasetPick);
  const [input, setInput] = useState("");
  const [name, setName] = useState("");
  const [table, setTable] = useState("");
  const [group, setGroup] = useState("");
  const [page, setPage] = useState(1);

  const term = name.trim();
  const groups = useMedicalMaterialGroups(term, on);
  const allGroups = groups.data ?? [];
  const tables = [...new Map(allGroups.map((g) => [g.table, g.table_label])).entries()];
  const inTable = allGroups.filter((g) => !table || g.table === table);
  // 語が当たった区分だけを残す。1 件も当たらなければ、区分をたどれるようすべて残す。
  const hitGroups = term ? inTable.filter((g) => (g.hits ?? 0) > 0) : [];
  const browsing = hitGroups.length === 0;
  const shownGroups = browsing ? inTable : hitGroups;

  const scope = group || (table ? `${table}-` : "");
  const searching = term.length > 0 || scope !== "";
  const list = useMedicalMaterialSearch({ name: term, group: scope, on }, page, searching);
  const hasNext = list.data ? page * list.data.per < list.data.total : false;

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setName(input);
    setGroup("");
    setPage(1);
  }

  function handleTable(next: string) {
    setTable(next);
    setGroup("");
    setPage(1);
  }

  function handleGroup(key: string) {
    setPage(1);
    if (key === group) {
      setGroup("");
      return;
    }
    setGroup(key);
    // 語が当たらなかったときに区分をたどるなら、語を外して区分の中をすべて見せる。
    if (term && browsing) {
      setInput("");
      setName("");
    }
  }

  return (
    <Modal title="特定器材コードを検索" onClose={onClose} className="modal--lab-order-item">
      {datasetPick && (
        <DatasetPickModeTabs
          mode={mode}
          onChange={setMode}
          count={datasetPick.options.length}
        />
      )}
      {datasetPick && mode === "dataset" ? (
        <DatasetPickTable {...datasetPick} />
      ) : (
        <>
          <form className="patient-search-form" onSubmit={handleSearch}>
            <label>
              名称・コード
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="カテーテル、ガイドワイヤ など"
              />
            </label>
            <div className="patient-search-form__actions">
              <button type="submit">検索</button>
            </div>
          </form>

          <ErrorBanner error={list.error ?? groups.error} />

          <div className="medical-material-search">
            <div className="medical-material-search__side">
              <select value={table} aria-label="別表" onChange={(e) => handleTable(e.target.value)}>
                <option value="">すべての区分</option>
                {tables.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <ul className="medical-material-search__groups">
                {shownGroups.map((g, index) => (
                  <li key={g.key}>
                    {!table && g.table !== shownGroups[index - 1]?.table && (
                      <span className="medical-material-search__table">{g.table_label}</span>
                    )}
                    <button
                      type="button"
                      className={
                        g.key === group
                          ? "medical-material-search__group medical-material-search__group--active"
                          : "medical-material-search__group"
                      }
                      aria-pressed={g.key === group}
                      onClick={() => handleGroup(g.key)}
                    >
                      <span>{g.label}</span>
                      <span className="medical-material-search__count">{browsing ? g.count : g.hits}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="medical-material-search__main">
              {!searching ? (
                <p className="order-select__muted">名称かコードで検索するか、区分を選んでください</p>
              ) : (
                <>
                  <div className="lab-order-item__table-wrap">
                    <table className="master-search__table">
                      <thead>
                        <tr>
                          <th>コード</th>
                          <th>名称</th>
                          <th className="rad-item__compact">価格</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.data?.items.map((material) => (
                          <tr
                            key={material.id}
                            className="master-search__row"
                            onClick={() => onSelect(material)}
                          >
                            <td>{material.material_code}</td>
                            <td>
                              {material.name}
                              {material.basic_name && material.basic_name !== material.name && (
                                <span className="medical-material-search__basic">{material.basic_name}</span>
                              )}
                            </td>
                            <td className="rad-item__compact">
                              {material.price ? `${Number(material.price).toLocaleString()} 円` : ""}
                            </td>
                          </tr>
                        ))}
                        {list.data && list.data.items.length === 0 && (
                          <tr>
                            <td colSpan={3} className="master-search__empty">
                              該当する特定器材がありません
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="master-search__pager">
                    <button
                      type="button"
                      onClick={() => setPage((p) => p - 1)}
                      disabled={page <= 1 || list.isFetching}
                    >
                      前へ
                    </button>
                    <span>
                      {page} ページ目 (全 {list.data?.total ?? 0} 件)
                    </span>
                    <button
                      type="button"
                      onClick={() => setPage((p) => p + 1)}
                      disabled={!hasNext || list.isFetching}
                    >
                      次へ
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}
