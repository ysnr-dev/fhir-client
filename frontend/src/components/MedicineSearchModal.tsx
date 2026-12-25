import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { searchMedicines, type FormularyEntry, type Medicine, type PromisedPrescription } from "../api/masterClient";
import { useMedicineSearch, useMedicineTypeOptions } from "../api/masterQueries";
import { usePatientMedicines, usePrescriptionCheckSettings } from "../api/queries";
import { dosageFormLabel } from "../fhir/medicineHelpers";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  DatasetPickModeTabs,
  DatasetPickTable,
  useDatasetPickMode,
  type DatasetPickMode,
  type DatasetPickProps,
} from "./DatasetPickList";
import { ErrorBanner } from "./ErrorBanner";
import { FormularyPickTable, type FormularyPickProps } from "./FormularyPickList";
import { MedicineCandidateMarks, useMedicineCandidateMarks, type MedicineCandidateCheck } from "./MedicineCandidateMarks";
import { FormularyMark, MedicineCautionMarks } from "./MedicineWarnings";
import { Modal } from "./Modal";
import { PromisedPrescriptionPickTable } from "./PromisedPrescriptionPickTable";
import { TruncatedNotice } from "./TruncatedNotice";

const NO_ITEMS: Medicine[] = [];
const NO_PATIENT: MedicineCandidateCheck = { patientId: "", startDate: "" };

/** 打ち終わりとみなすまでの時間。 */
const SEARCH_DELAY_MS = 250;

/** 剤形の切り替え。歯科用薬剤などは「すべて」でだけ出す。 */
const DOSAGE_FORM_OPTIONS = [
  { value: "", label: "すべて" },
  { value: "1", label: "内用" },
  { value: "6", label: "外用" },
  { value: "4", label: "注射" },
];

/** 変換途中のローマ字(「ろｋ」など)で終わっているか。検索に使わない。 */
function endsWithRomaji(value: string, composing: boolean): boolean {
  return composing && /[a-zａ-ｚ]$/i.test(value);
}

/** 薬効分類の欄の文字を、分類番号の先頭の桁と名称に分ける。候補から選んだ分類は番号だけにする。 */
function yakkoConditions(input: string, labelToCode: ReadonlyMap<string, string>) {
  const picked = labelToCode.get(input);
  if (picked) return { yakkoCode: picked, yakkoName: "" };
  const numbered = input.normalize("NFKC").match(/^(\d{1,4})\s*(\D.*)?$/);
  return numbered ? { yakkoCode: numbered[1], yakkoName: numbered[2] ?? "" } : { yakkoCode: "", yakkoName: input };
}

interface MedicineSearchModalProps {
  onSelect: (medicine: Medicine) => void;
  onClose: () => void;
  /** 剤形区分での絞り込み(注射オーダーでは "4"=注射薬)。指定しなければ全剤形。 */
  dosageForm?: string;
  /** 剤形(内用・外用・注射)の切り替えを出す。内用・外用・自己注射を混ぜて選ぶ処方オーダーで使う。 */
  dosageFormSwitch?: boolean;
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
  /**
   * 処方・注射オーダーの患者と条件。候補の行に、患者のアレルギー・投与中の薬・採用中止・使える期限の印を出し、
   * 検索の前は患者の薬を並べる。
   */
  candidateCheck?: MedicineCandidateCheck;
  /** 「変更」で開いた行の今の薬。検索の前は、同じ成分の薬を規格違いから並べる。 */
  currentMedicine?: Medicine | null;
}

export function MedicineSearchModal({
  onSelect,
  onClose,
  dosageForm: fixedDosageForm,
  dosageFormSwitch = false,
  contrastMedium,
  initialYakkoCode = "",
  title = "医薬品を選択",
  allowGeneric = false,
  datasetPick,
  formularyPick,
  adoptedPick,
  promisedPick,
  availableOn,
  candidateCheck,
  currentMedicine,
}: MedicineSearchModalProps) {
  // 採用外の警告を使っていない施設は採用薬を登録していないことがあるので、空の一覧から始めない。
  const { check_adoption: checkAdoption } = usePrescriptionCheckSettings();
  const [mode, setMode] = useDatasetPickMode(datasetPick, adoptedPick && checkAdoption ? "adopted" : "all");
  const [name, setName] = useState("");
  // yakkoInput は入力欄の表示文字列。null の間は未操作で、初期値の薬効分類の表示名を出す。
  const [yakkoInput, setYakkoInput] = useState<string | null>(initialYakkoCode ? null : "");
  // 絞り込みに使う薬効分類の文字。name と typedTerm の関係と同じ。
  const [typedYakko, setTypedYakko] = useState(initialYakkoCode);
  const yakkoTerm = useDebouncedValue(typedYakko, SEARCH_DELAY_MS);
  const [medicineForm, setMedicineForm] = useState("");
  const dosageForm = fixedDosageForm ?? (medicineForm || undefined);
  const [page, setPage] = useState(1);
  // 銘柄 / 一般名の切り替え。一般名は院外処方だけなので既定は銘柄(一般名の行の変更は一般名)。
  const [generic, setGeneric] = useState(allowGeneric && Boolean(currentMedicine?.generic));
  // フォーミュラリの行から選んだあと、医薬品マスタの行を引き直している間。
  const [selecting, setSelecting] = useState(false);
  const [selectError, setSelectError] = useState<Error | null>(null);
  // 検索に使う名称。入力欄の文字(name)から、変換途中のローマ字(「ろｋ」など)と打っている途中を除いたもの。
  const [typedTerm, setTypedTerm] = useState("");
  const term = useDebouncedValue(typedTerm, SEARCH_DELAY_MS);
  const yakkoOptions = useMedicineTypeOptions(true);
  const yakkoListId = useId();
  // datalist の表示ラベル("code name") → 薬効分類番号 の対応。code は一意なのでラベルも一意。
  const labelToCode = useMemo(
    () => new Map((yakkoOptions.data ?? []).map((type) => [`${type.code} ${type.name ?? ""}`, type.code])),
    [yakkoOptions.data],
  );
  const { yakkoCode, yakkoName } = yakkoConditions(yakkoTerm, labelToCode);
  // 条件を入れるまでは医薬品マスタの一覧を出さない(開いた直後の一覧から違う薬を選ばせない)。
  // 用途で候補が絞られていれば初めから出す。採用薬は、何があるかを見渡せるよう初めから全体を出す。
  const adopted = mode === "adopted";
  const searching = Boolean(term || yakkoTerm || contrastMedium || adopted);
  // 検索の前に並べる薬。「変更」なら今の薬と同じ成分の薬、無ければ患者の薬。
  const similarTo = searching ? "" : (currentMedicine?.medicine_code ?? "");
  const {
    data: found,
    error,
    isFetching,
    isPlaceholderData,
  } = useMedicineSearch(
    {
      name: term,
      yakkoCode,
      yakkoName,
      page,
      dosageForm,
      contrastMedium,
      generic,
      adopted,
      similarTo,
      availableOn,
    },
    searching || Boolean(similarTo),
  );
  const noSimilar = found?.total === 0 && !isPlaceholderData;
  const showsHistory = !searching && (!similarTo || noSimilar);
  const history = usePatientMedicines(
    { ...(candidateCheck ?? NO_PATIENT), dosageForm, generic: allowGeneric },
    showsHistory && mode === "all",
  );
  const historyPage = useMemo(() => {
    const items = history.items.filter((medicine) => !generic || medicine.generic);
    return items.length > 0 ? { items, total: items.length, page: 1, per: items.length } : undefined;
  }, [history.items, generic]);
  const data = showsHistory ? historyPage : found;
  const candidateMarks = useMedicineCandidateMarks(data?.items ?? NO_ITEMS, candidateCheck);
  // 一覧が今の入力の結果になっているか。検索を待つ間は前の結果が残っているので、キーボードで選ばせない。
  const settled =
    Boolean(data) &&
    (showsHistory || !isPlaceholderData) &&
    term === name.trim() &&
    yakkoTerm === (yakkoInput ?? initialYakkoCode).trim();
  // ↑↓ で選んでいる行(-1 は無し)。
  const [activeIndex, setActiveIndex] = useState(-1);
  const isActive = (index: number) => settled && index === activeIndex;
  const tableId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const activeRowRef = useRef<HTMLTableRowElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);
  // scrollIntoView は Promise を返すブラウザがあるので、effect の戻り値(後始末)にしない。
  useEffect(() => {
    if (activeIndex >= 0) void activeRowRef.current?.scrollIntoView({ block: "nearest" });
    // ページや条件が変わったら一覧の先頭から見せる。
    else if (tableWrapRef.current) tableWrapRef.current.scrollTop = 0;
  }, [activeIndex, data]);

  const initialYakkoType = yakkoOptions.data?.find((type) => type.code === initialYakkoCode);
  const yakkoInputValue =
    yakkoInput ?? (initialYakkoType ? `${initialYakkoType.code} ${initialYakkoType.name ?? ""}` : initialYakkoCode);

  function movePage(next: number, active = -1) {
    setPage(next);
    setActiveIndex(active);
  }

  function handleNameChange(value: string, composing: boolean) {
    setName(value);
    movePage(1);
    if (!endsWithRomaji(value, composing)) setTypedTerm(value.trim());
  }

  function handleModeChange(next: DatasetPickMode) {
    setMode(next);
    // ほかの候補で入れた語でも検索する。
    setTypedTerm(name.trim());
    movePage(1);
  }

  function handleGenericChange(next: boolean) {
    setGeneric(next);
    movePage(1);
  }

  // ↑↓ で行を選び、Enter で決める。端の行からは前後のページへ続ける。
  function handleNameKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    // Enter で外側のフォームを送信させない。
    e.preventDefault();
    if (!settled || !data) return;
    if (e.key === "Enter") {
      const medicine = data.items[activeIndex];
      if (medicine) onSelect(medicine);
    } else if (e.key === "ArrowDown") {
      if (activeIndex < data.items.length - 1) setActiveIndex(activeIndex + 1);
      else if (hasNext) movePage(page + 1, 0);
    } else if (activeIndex > 0) {
      setActiveIndex(activeIndex - 1);
    } else if (page > 1) {
      movePage(page - 1, data.per - 1);
    }
  }

  // モーダルを開いたボタンのダブルクリックは、2 回目が一覧の行に当たるので選択にしない。
  function handleRowClick(e: MouseEvent, medicine: Medicine) {
    if (e.detail > 1) return;
    onSelect(medicine);
  }

  function handleYakkoInputChange(value: string, composing: boolean) {
    setYakkoInput(value);
    movePage(1);
    if (!endsWithRomaji(value, composing)) setTypedYakko(value.trim());
  }

  function handleMedicineFormChange(next: string) {
    setMedicineForm(next);
    movePage(1);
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
  const showDosageFormSwitch = dosageFormSwitch && (searchesMaster || mode === "formulary");

  return (
    <Modal title={title} onClose={onClose} className="modal--wide modal--medicine-search">
      <div className="master-search__mode-row">
        {tabs.length > 1 && <DatasetPickModeTabs mode={mode} onChange={handleModeChange} tabs={tabs} />}
      </div>
      <div className="master-search__mode-row">
        {showDosageFormSwitch && (
          <div className="master-search__mode">
            <span className="master-search__mode-legend">剤形</span>
            <div className="master-search__mode-options">
              {DOSAGE_FORM_OPTIONS.map((option) => (
                <label key={option.value} className="master-search__mode-option">
                  <input
                    type="radio"
                    name="medicine-dosage-form"
                    checked={medicineForm === option.value}
                    onChange={() => handleMedicineFormChange(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </div>
        )}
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
        <DatasetPickTable {...datasetPick} hideCode />
      ) : formularyPick && mode === "formulary" ? (
        <>
          <ErrorBanner error={selectError} />
          <FormularyPickTable
            dosageForm={formularyPick.dosageForm}
            medicineForm={medicineForm}
            candidateCheck={candidateCheck}
            query={name}
            onQueryChange={setName}
            onSelect={handleFormularySelect}
            selecting={selecting}
          />
        </>
      ) : promisedPick && mode === "promised" ? (
        <>
          <ErrorBanner error={selectError} />
          <PromisedPrescriptionPickTable
            name={name}
            onNameChange={setName}
            onSelect={handlePromisedSelect}
            selecting={selecting}
          />
        </>
      ) : (
        <>
          <div className="master-search__form">
            <label>
              医薬品名
              <input
                ref={nameRef}
                type="text"
                value={name}
                onChange={(e) => handleNameChange(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
                onCompositionEnd={(e) => setTypedTerm(e.currentTarget.value.trim())}
                onKeyDown={handleNameKeyDown}
                autoComplete="off"
                aria-controls={tableId}
                aria-activedescendant={settled && data?.items[activeIndex] ? `${tableId}-${activeIndex}` : undefined}
                placeholder="部分一致で検索(かな・全半角の違いは無視)"
              />
            </label>
            <label>
              薬効分類
              <input
                type="text"
                value={yakkoInputValue}
                onChange={(e) => handleYakkoInputChange(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
                onCompositionEnd={(e) => setTypedYakko(e.currentTarget.value.trim())}
                list={yakkoListId}
                placeholder="薬効名・番号の一部で絞り込み(例: 冠血管、2171)"
              />
              <datalist id={yakkoListId}>
                {yakkoOptions.data?.map((type) => (
                  <option key={type.id} value={`${type.code} ${type.name ?? ""}`} />
                ))}
              </datalist>
            </label>
          </div>
          <ErrorBanner error={error ?? yakkoOptions.error ?? (showsHistory ? history.error : null)} />
          <TruncatedNotice show={showsHistory && history.truncated} />
          {/* 開いたボタンのダブルクリックの 2 回目で、検索欄からフォーカスを外さない。 */}
          <div
            ref={tableWrapRef}
            className="master-search__table-wrap"
            onMouseDown={(e) => e.detail > 1 && e.preventDefault()}
          >
            <table id={tableId} className="master-search__table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th className="master-search__short">単位</th>
                  <th className="master-search__short">剤形</th>
                  <th>薬効分類</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {/* 一般名の行は代表の銘柄の id を持ち、銘柄の行と重なるので、コードをキーにする。 */}
                {data?.items.map((medicine, index) => (
                  <tr
                    key={medicine.medicine_code}
                    id={`${tableId}-${index}`}
                    ref={isActive(index) ? activeRowRef : undefined}
                    className={`master-search__row${isActive(index) ? " master-search__row--active" : ""}`}
                    aria-selected={isActive(index)}
                    onClick={(e) => handleRowClick(e, medicine)}
                  >
                    <td>
                      {medicine.name}
                      <MedicineCandidateMarks marks={candidateMarks.get(medicine.medicine_code)} />
                      <MedicineCautionMarks medicine={medicine} />
                      <FormularyMark medicine={medicine} />
                    </td>
                    <td className="master-search__short">{medicine.unit_name}</td>
                    <td className="master-search__short">{dosageFormLabel(medicine.dosage_form)}</td>
                    <td className="master-search__yakko" title={medicine.yakko_name ?? undefined}>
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
                    <td colSpan={5} className="master-search__empty">
                      {adopted && !term && !yakkoTerm && !dosageForm
                        ? "採用薬の登録がありません"
                        : "該当する医薬品がありません"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="master-search__pager">
            <button type="button" onClick={() => movePage(page - 1)} disabled={page <= 1 || isFetching}>
              前へ
            </button>
            <span>{data && `${page} ページ目 (全 ${data.total} 件)`}</span>
            <button type="button" onClick={() => movePage(page + 1)} disabled={!hasNext || isFetching}>
              次へ
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
