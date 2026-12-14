import { useId, useMemo, useState } from "react";
import { searchMedicines, type FormularyEntry, type Medicine, type PromisedPrescription } from "../api/masterClient";
import { useMedicineSearch, useMedicineTypeOptions } from "../api/masterQueries";
import { usePrescriptionCheckSettings } from "../api/queries";
import { dosageFormLabel } from "../fhir/medicineHelpers";
import {
  DatasetPickModeTabs,
  DatasetPickTable,
  useDatasetPickMode,
  type DatasetPickMode,
  type DatasetPickProps,
} from "./DatasetPickList";
import { ErrorBanner } from "./ErrorBanner";
import { FormularyPickTable, type FormularyPickProps } from "./FormularyPickList";
import { FormularyMark, MedicineCautionMarks } from "./MedicineWarnings";
import { Modal } from "./Modal";
import { PromisedPrescriptionPickTable } from "./PromisedPrescriptionPickTable";

interface MedicineSearchModalProps {
  onSelect: (medicine: Medicine) => void;
  onClose: () => void;
  /** 剤形区分での絞り込み(注射オーダーでは "4"=注射薬)。指定しなければ全剤形。 */
  dosageForm?: string;
  /**
   * 造影剤(と発泡顆粒などの補助剤)だけに絞る。放射線検査の実施入力で使う。
   * 経口造影剤は内用薬なので、剤形では絞れない。
   */
  contrastMedium?: boolean;
  /** 薬効分類(YJ コードの上 4 桁)の初期値。用途で候補が決まっているときに渡す(利用者は切り替えられる)。 */
  initialYakkoCode?: string;
  /** モーダルの見出し。用途が造影剤選択のときなどに差し替える。 */
  title?: string;
  /**
   * 一般名処方(【般】〜)への切り替えを出す。院外処方でだけ選べるので、
   * 呼び出し側が入外区分・処方区分を見て渡す。
   */
  allowGeneric?: boolean;
  /**
   * 実施入力データセットに登録された候補から選ぶモード。渡すとモード切替が出て、
   * 候補があるときはそちらから始まる。渡さなければ全件検索だけ。
   */
  datasetPick?: DatasetPickProps;
  /**
   * 院内フォーミュラリの薬効群から選ぶモード。渡すとモード切替に「フォーミュラリ」が出る
   * (処方・注射・レジメン・持参薬の代替薬)。始まりは全件検索。渡さなければ印だけ出す。
   */
  formularyPick?: FormularyPickProps;
  /**
   * 院内採用薬(薬剤付加情報)だけを検索するモード。院内で調剤するオーダー(院内処方・入院・注射)が渡すと
   * モード切替に「採用薬」が出る。施設設定で採用外の薬を警告する施設は採用薬から始まり、それ以外は全件検索から始まる。
   */
  adoptedPick?: boolean;
  /**
   * 約束処方から選ぶモード(処方オーダー)。渡すとモード切替に「約束処方」が出る。選ぶと onSelect ではなく
   * こちらに、約束処方と構成薬の医薬品マスタの行(構成薬の並び順)が返る。
   */
  promisedPick?: { onSelect: (promised: PromisedPrescription, medicines: Medicine[]) => void };
  /**
   * オーダーの投与開始日(YYYY-MM-DD)。渡すと、その日にもう使えない薬(廃止・経過措置の期限切れ)を
   * 検索結果に出さない。過去の薬も探す用途(アレルギー・持参薬・抽出条件など)では渡さない。
   */
  availableOn?: string;
}

export function MedicineSearchModal({
  onSelect,
  onClose,
  dosageForm,
  contrastMedium,
  initialYakkoCode = "",
  title = "医薬品を選択",
  allowGeneric = false,
  datasetPick,
  formularyPick,
  adoptedPick,
  promisedPick,
  availableOn,
}: MedicineSearchModalProps) {
  // 採用外の警告を使っていない施設は採用薬を登録していないことがあるので、空の一覧から始めない。
  const { check_adoption: checkAdoption } = usePrescriptionCheckSettings();
  const [mode, setMode] = useDatasetPickMode(datasetPick, adoptedPick && checkAdoption ? "adopted" : "all");
  const [name, setName] = useState("");
  // yakkoInput は入力欄の表示文字列、yakkoCode は候補確定時のみ更新する薬効分類番号。
  // yakkoInput が null の間は未操作で、初期値の薬効分類の表示名を出す。
  const [yakkoInput, setYakkoInput] = useState<string | null>(initialYakkoCode ? null : "");
  const [yakkoCode, setYakkoCode] = useState(initialYakkoCode);
  const [page, setPage] = useState(1);
  // 銘柄 / 一般名の切り替え。一般名は院外処方だけなので既定は銘柄。
  const [generic, setGeneric] = useState(false);
  // フォーミュラリの行から選んだあと、医薬品マスタの行を引き直している間。
  const [selecting, setSelecting] = useState(false);
  const [selectError, setSelectError] = useState<Error | null>(null);
  const { data, error, isFetching } = useMedicineSearch(
    name,
    yakkoCode,
    page,
    true,
    dosageForm,
    contrastMedium,
    generic,
    mode === "adopted",
    availableOn,
  );
  const yakkoOptions = useMedicineTypeOptions(true);
  const yakkoListId = useId();

  // datalist の表示ラベル("code name") → 薬効分類番号 の対応。code は一意なのでラベルも一意。
  const labelToCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const type of yakkoOptions.data ?? []) {
      map.set(`${type.code} ${type.name ?? ""}`, type.code);
    }
    return map;
  }, [yakkoOptions.data]);

  const initialYakkoType = yakkoOptions.data?.find((type) => type.code === initialYakkoCode);
  const yakkoInputValue =
    yakkoInput ?? (initialYakkoType ? `${initialYakkoType.code} ${initialYakkoType.name ?? ""}` : initialYakkoCode);

  function handleNameChange(value: string) {
    setName(value);
    setPage(1);
  }

  function handleModeChange(next: DatasetPickMode) {
    setMode(next);
    setPage(1);
  }

  function handleGenericChange(next: boolean) {
    setGeneric(next);
    setPage(1);
  }

  function handleYakkoInputChange(value: string) {
    setYakkoInput(value);
    if (value === "") {
      // 空にしたら「すべて」に戻す
      setYakkoCode("");
      setPage(1);
      return;
    }
    // 候補を選択（またはラベル完全一致入力）した時だけ絞り込みを確定する。
    const code = labelToCode.get(value);
    if (code) {
      setYakkoCode(code);
      setPage(1);
    }
  }

  const hasNext = data ? page * data.per < data.total : false;

  // フォーミュラリの行はコードと名称しか持たないので、選んだら医薬品マスタの行
  // (剤形・規制区分・印など、呼び出し側が使う列ぞろい)を引いてから返す。
  async function handleFormularySelect(entry: FormularyEntry) {
    setSelecting(true);
    setSelectError(null);
    try {
      const result = await searchMedicines({ medicine_code: entry.medicine_code, per: 1 });
      const medicine = result.items[0];
      if (!medicine) throw new Error(`医薬品マスタに ${entry.medicine_code} がありません`);
      onSelect(medicine);
    } catch (e) {
      setSelectError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setSelecting(false);
    }
  }

  // 構成薬を医薬品マスタの行に戻してから返す。マスタに無い薬が混ざる約束処方は選ばせない。
  async function handlePromisedSelect(promised: PromisedPrescription) {
    setSelecting(true);
    setSelectError(null);
    try {
      const codes = promised.items.map((item) => item.medicine_code);
      const result = await searchMedicines({ medicine_code: codes.join(","), per: codes.length });
      const byCode = new Map(result.items.map((medicine) => [medicine.medicine_code, medicine]));
      const medicines = codes.map((code) => {
        const medicine = byCode.get(code);
        if (!medicine) throw new Error(`医薬品マスタに ${code} がありません`);
        return medicine;
      });
      promisedPick?.onSelect(promised, medicines);
    } catch (e) {
      setSelectError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setSelecting(false);
    }
  }

  const tabs = [
    ...(datasetPick ? [{ mode: "dataset" as const, label: `データセット (${datasetPick.options.length})` }] : []),
    { mode: "all" as const, label: "全件検索" },
    ...(adoptedPick ? [{ mode: "adopted" as const, label: "採用薬" }] : []),
    ...(formularyPick ? [{ mode: "formulary" as const, label: "フォーミュラリ" }] : []),
    ...(promisedPick ? [{ mode: "promised" as const, label: "約束処方" }] : []),
  ];

  // 銘柄 / 一般名の切り替えは、医薬品マスタを検索する候補(全件検索・採用薬)のときだけ出す。
  const searchesMaster =
    !(datasetPick && mode === "dataset") &&
    !(formularyPick && mode === "formulary") &&
    !(promisedPick && mode === "promised");
  const showGenericSwitch = allowGeneric && searchesMaster;

  return (
    <Modal title={title} onClose={onClose} className="modal--wide">
      <div className="master-search__mode-row">
        {tabs.length > 1 && <DatasetPickModeTabs mode={mode} onChange={handleModeChange} tabs={tabs} />}
        {showGenericSwitch && (
          <div className="master-search__mode">
            <span className="master-search__mode-legend">処方名</span>
            <div className="master-search__mode-options">
              <label className="master-search__mode-option">
                <input
                  type="radio"
                  name="medicine-search-mode"
                  checked={!generic}
                  onChange={() => handleGenericChange(false)}
                />
                銘柄
              </label>
              <label className="master-search__mode-option">
                <input
                  type="radio"
                  name="medicine-search-mode"
                  checked={generic}
                  onChange={() => handleGenericChange(true)}
                />
                一般名
              </label>
            </div>
          </div>
        )}
      </div>
      {datasetPick && mode === "dataset" ? (
        <DatasetPickTable {...datasetPick} />
      ) : formularyPick && mode === "formulary" ? (
        <>
          <ErrorBanner error={selectError} />
          <FormularyPickTable
            dosageForm={formularyPick.dosageForm}
            onSelect={handleFormularySelect}
            selecting={selecting}
          />
        </>
      ) : promisedPick && mode === "promised" ? (
        <>
          <ErrorBanner error={selectError} />
          <PromisedPrescriptionPickTable onSelect={handlePromisedSelect} selecting={selecting} />
        </>
      ) : (
        <>
          <div className="master-search__form">
            <label>
              {generic ? "一般名" : "医薬品名"}
              <input
                type="text"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="部分一致で検索(かな・全半角の違いは無視)"
              />
            </label>
            <label>
              薬効分類
              <input
                type="text"
                value={yakkoInputValue}
                onChange={(e) => handleYakkoInputChange(e.target.value)}
                list={yakkoListId}
                placeholder="薬効名・番号で絞り込んで選択(例: 冠血管、2171)"
              />
              <datalist id={yakkoListId}>
                {yakkoOptions.data?.map((type) => (
                  <option key={type.id} value={`${type.code} ${type.name ?? ""}`} />
                ))}
              </datalist>
            </label>
          </div>
          <ErrorBanner error={error ?? yakkoOptions.error} />
          <div className="master-search__table-wrap">
            <table className="master-search__table">
              <thead>
                <tr>
                  <th>{generic ? "一般名処方コード" : "医薬品コード"}</th>
                  <th>名称</th>
                  <th>単位</th>
                  <th>剤形</th>
                  <th>薬効分類</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((medicine) => (
                  <tr key={medicine.id} className="master-search__row" onClick={() => onSelect(medicine)}>
                    <td>{medicine.medicine_code}</td>
                    <td>
                      {medicine.name}
                      <MedicineCautionMarks medicine={medicine} />
                      <FormularyMark medicine={medicine} />
                    </td>
                    <td>{medicine.unit_name}</td>
                    <td>{dosageFormLabel(medicine.dosage_form)}</td>
                    <td className="master-search__yakko">
                      {medicine.yakko_name ?? medicine.yakko_code ?? ""}
                    </td>
                    <td className="master-search__actions">
                      {medicine.yj_code && (
                        <a
                          className="master-search__medley-link"
                          href={`https://medley.life/medicines/prescription/${medicine.yj_code}/`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                        >
                          DI
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
                {data && data.items.length === 0 && (
                  <tr>
                    <td colSpan={6} className="master-search__empty">
                      該当する医薬品がありません
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="master-search__pager">
            <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || isFetching}>
              前へ
            </button>
            <span>{page} ページ目 (全 {data?.total ?? 0} 件)</span>
            <button type="button" onClick={() => setPage((p) => p + 1)} disabled={!hasNext || isFetching}>
              次へ
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
