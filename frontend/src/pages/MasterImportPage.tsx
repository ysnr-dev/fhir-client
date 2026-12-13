import { useRef, useState } from "react";
import { useImportMaster, useMasterImportFiles } from "../api/masterQueries";
import type { MasterGenerationCounts, MasterType } from "../api/masterClient";
import { ErrorBanner } from "../components/ErrorBanner";
import { MasterBackLink } from "../components/MasterBackLink";
import { dateTimeLabel } from "../lib/dates";

interface MasterOption {
  type: MasterType;
  label: string;
  formatHint: string;
  accept: string;
  /** 全件削除せず、ファイルと手元の世代を突き合わせるマスタ。 */
  generations?: boolean;
}

/** 世代の突き合わせの結果の見出し(0 件のものは出さない)。 */
const GENERATION_COUNT_LABELS: [keyof MasterGenerationCounts, string][] = [
  ["created", "追加"],
  ["revised", "改定"],
  ["corrected", "訂正"],
  ["redated", "開始日の付け替え"],
  ["closed", "終了"],
  ["erased", "取り下げ"],
  ["unchanged", "変化なし"],
];

function generationCountsLabel(counts: Partial<MasterGenerationCounts>): string {
  return GENERATION_COUNT_LABELS.filter(([key]) => counts[key])
    .map(([key, label]) => `${label} ${counts[key]}`)
    .join("・");
}

const MASTER_OPTIONS: MasterOption[] = [
  {
    type: "hot_codes",
    label: "HOTコードマスタ",
    formatHint: "MEDIS HOT9 / CSV・TXT（Shift_JIS、ヘッダあり・24列）",
    accept: ".txt,.csv",
  },
  {
    type: "medicines",
    label: "医薬品マスタ",
    formatHint: "レセプト電算 医薬品マスター 全件 y_ALL*.csv / .zip（配布のままのファイル名、Shift_JIS、ヘッダなし・42列）",
    accept: ".csv,.zip",
    generations: true,
  },
  {
    type: "medicine_usages",
    label: "用法マスタ",
    formatHint: "電子処方箋 用法マスタ / Excel（.xlsx）",
    accept: ".xlsx",
  },
  {
    type: "jlac_items",
    label: "共有項目JLACコードマスタ",
    formatHint: "共有項目JLACコードマスタ / CSV（UTF-8、ヘッダあり・32列）",
    accept: ".csv",
  },
  {
    type: "diseases",
    label: "病名マスタ",
    formatHint: "ICD10対応標準病名マスター 病名基本テーブル nmain*.txt（Shift_JIS、ヘッダなし・20列）",
    accept: ".txt,.csv",
  },
  {
    type: "modifiers",
    label: "修飾語マスタ",
    formatHint: "ICD10対応標準病名マスター 修飾語テーブル mdfy*.txt（Shift_JIS、ヘッダなし・10列）",
    accept: ".txt,.csv",
  },
  {
    type: "disease_indexes",
    label: "病名索引マスタ",
    formatHint: "ICD10対応標準病名マスター 索引テーブル index*.txt（Shift_JIS、ヘッダなし・9列）",
    accept: ".txt,.csv",
  },
  {
    type: "jfagy_allergens",
    label: "J-FAGYアレルゲンマスタ",
    formatHint: "J-FAGYコード表 JFAGY_*.csv（UTF-8、ヘッダあり・11列）",
    accept: ".csv",
  },
  {
    type: "jfagy_drugs",
    label: "剤形・規格・銘柄不明コードマスタ",
    formatHint:
      "J-FAGY医薬品(GCMコード) 剤形・規格・銘柄不明コードマスタ_*.csv（UTF-8、ヘッダあり・6列）",
    accept: ".csv",
  },
  {
    type: "medicine_ingredients",
    label: "成分マスタ",
    formatHint: "medicine_ingredients.csv（UTF-8、ヘッダあり・8列。rake medicine_ingredients:generate で作成）",
    accept: ".csv",
  },
  {
    type: "atc_classes",
    label: "ATC分類",
    formatHint: "atc_classes.csv（UTF-8、ヘッダあり・2列。rake medicine_ingredients:generate で作成）",
    accept: ".csv",
  },
  {
    type: "ctcae_terms",
    label: "CTCAE(有害事象共通用語規準)",
    formatHint:
      "有害事象共通用語規準 v5.0 日本語訳JCOG版 CTCAEv5J_*.xlsx（JCOG のサイトから取得。本体のみの Excel）",
    accept: ".xlsx",
  },
  {
    type: "bom_outcomes",
    label: "BOM アウトカム（クリニカルパス）",
    formatHint:
      "日本クリニカルパス学会 Basic Outcome Master の配布ファイル BOM Ver.*.xlsx（見出しに「アウトカムコード」「アウトカム名称」を持つシートをすべて読む。本体と Others の追加分をまとめ、アウトカムと観察項目の組も取り込む。全件を入れ替える）",
    accept: ".xlsx,.xls,.csv",
  },
  {
    type: "bom_assessments",
    label: "BOM 観察項目（クリニカルパス）",
    formatHint:
      "同じ BOM Ver.*.xlsx（見出しに「観察項目コード」「観察項目名称」を持つシートをすべて読む。「観察項目マスター」の分類・観察名称管理番号(MEDIS)を優先し、Others の追加分をまとめる。全件を入れ替える）",
    accept: ".xlsx,.xls,.csv",
  },
  {
    type: "rad_jj1017_codes",
    label: "JJ1017コードマスタ",
    formatHint:
      "JJ1017 別表（手技 .xlsx / 部位・姿勢等・指示等 .xls）。ファイルに入っている要素だけを入れ替える。施設拡張コードは消えない",
    accept: ".xls,.xlsx",
  },
  {
    type: "rad_frequent_codes",
    label: "JJ1017頻用コード集",
    formatHint: "JJ1017 別表F（頻用）.xls（放射線検査・超音波検査・放射線治療の3シート）",
    accept: ".xls,.xlsx",
  },
  {
    type: "medical_materials",
    label: "特定器材マスタ",
    formatHint: "レセプト電算 特定器材マスター 全件 t_ALL*.csv / .zip（配布のままのファイル名、Shift_JIS、ヘッダなし・38列）",
    accept: ".csv,.zip",
    generations: true,
  },
  {
    type: "medical_device_codes",
    label: "医療機器標準コードマスタ",
    formatHint:
      "MEDIS-DC 医療機器データベースのコードマスタ *_CodeMaster_List1.zip / *_CodeMaster_List2.zip（展開した CSV も可。表 1 と表 2 を 1 つずつ取り込み、取り込んだ表だけを入れ替える）",
    accept: ".zip,.csv",
  },
  {
    type: "medical_procedures",
    label: "医科診療行為マスタ",
    formatHint: "レセプト電算 医科診療行為マスター 全件 s_ALL*.csv / .zip（配布のままのファイル名、Shift_JIS、ヘッダなし・150列）",
    accept: ".csv,.zip",
    generations: true,
  },
  {
    type: "comments",
    label: "コメントマスタ",
    formatHint: "レセプト電算 コメントマスター c_ALL*.csv（Shift_JIS、ヘッダなし・30列）",
    accept: ".csv",
  },
  {
    type: "comment_relations",
    label: "コメント関連テーブル",
    formatHint: "レセプト電算 コメント関連テーブル ck_ALL*.csv（Shift_JIS、ヘッダなし・30列）",
    accept: ".csv",
  },
  {
    type: "lab_specimens",
    label: "検体マスタ",
    formatHint:
      "JLAC11コード一覧 jlac11_1_*.xlsx（「材料コード」シート）。略称・既定採取管などの手入力列は取込で消えない",
    accept: ".xlsx",
  },
  {
    type: "micro_specimen_types",
    label: "JANIS材料コード（細菌検査）",
    formatHint:
      "JANIS 検査部門 材料コード表 specimenentitytype_*.xls。施設追加分は消えない",
    accept: ".xls,.xlsx",
  },
  {
    type: "micro_organisms",
    label: "JANIS病原体コード（細菌検査）",
    formatHint:
      "JANIS 検査部門 感染症病原体コード表 infectiousagentcode_*.xls（最新版のシートだけを読む）。施設追加分・頻用菌の指定は消えない",
    accept: ".xls,.xlsx",
  },
  {
    type: "micro_antimicrobials",
    label: "JANIS抗菌薬コード（細菌検査）",
    formatHint:
      "JANIS 検査部門 抗菌薬コード表 antimicrobialdrugcode_*.xls（「抗菌薬コード一覧」シートを読む）。施設追加分・頻用薬の指定は消えない",
    accept: ".xls,.xlsx",
  },
  {
    type: "micro_susceptibility_methods",
    label: "JANIS感受性測定法コード（細菌検査）",
    formatHint:
      "JANIS 検査部門 薬剤感受性検査測定法コード表 drugsusceptibilitymeasurementmethod_*.xls（最新版のシートだけを読む）。施設追加分は消えない",
    accept: ".xls,.xlsx",
  },
  {
    type: "nursing_acts",
    label: "看護行為マスタ（MEDIS 看護実践用語）",
    formatHint: "看護実践用語標準マスター 看護行為編 koui-ver.*.txt（Shift_JIS、ヘッダあり・18列）",
    accept: ".txt,.csv",
  },
  {
    type: "nursing_observations",
    label: "看護観察マスタ（MEDIS 看護実践用語）",
    formatHint: "看護実践用語標準マスター 看護観察編 kansatsu-ver.*.txt（Shift_JIS、ヘッダあり・46列）",
    accept: ".txt,.csv",
  },
  {
    type: "nursing_observation_results",
    label: "看護観察 観察結果テーブル",
    formatHint: "看護観察編 result-ver.*.txt（Shift_JIS、ヘッダあり・3列）",
    accept: ".txt,.csv",
  },
  {
    type: "postal_codes",
    label: "郵便番号マスタ",
    formatHint: "日本郵便 住所の郵便番号 utf_ken_all.csv（UTF-8、ヘッダなし・15列）",
    accept: ".csv",
  },
  {
    type: "national_public_expenses",
    label: "国公費マスタ",
    formatHint: "厚生労働省 国公費マスタ Kunikohi_km_all_*.csv（UTF-8、ヘッダなし・70列）",
    accept: ".csv",
  },
  {
    type: "regional_public_expenses",
    label: "地単公費マスタ",
    formatHint: "厚生労働省 地単公費マスタ m_regional_publicly_funded_all_*.csv（UTF-8、ヘッダなし・94列）",
    accept: ".csv",
  },
  {
    type: "holidays",
    label: "祝日マスタ",
    formatHint:
      "内閣府「国民の祝日」syukujitsu.csv（Shift_JIS、ヘッダあり・2列）。ファイルの期間の祝日だけを入れ替え、休診日は残す",
    accept: ".csv",
  },
  {
    type: "dpc_tables",
    label: "DPC 電子点数表",
    formatHint: "厚生労働省 診断群分類（DPC）電子点数表 .xlsx（全シートを読み、版ごとに入れ替える）",
    accept: ".xlsx",
  },
  {
    type: "dpc_stem7_codes",
    label: "手術基幹コード（STEM7）",
    formatHint:
      "厚生労働省 （別表）Kコードに対応する手術基幹コード（STEM7） .xlsx（全件を入れ替える）",
    accept: ".xlsx",
  },
  {
    type: "nursing_acuity_codes",
    label: "看護必要度 コード一覧（別表1・別表2）",
    formatHint:
      "厚生労働省 別紙7（一般病棟用）・別紙17（ICU用）・別紙18（HCU用）の別表1（A・C項目のコード一覧）・別表2（注射薬剤の除外薬剤） .xlsx（ファイルごとに全件を入れ替える）",
    accept: ".xlsx",
  },
  {
    type: "nursing_units",
    label: "看護観察 単位テーブル",
    formatHint: "看護観察編 unit-ver.*.txt（Shift_JIS、ヘッダあり・2列）",
    accept: ".txt,.csv",
  },
];

export function MasterImportPage() {
  const [masterType, setMasterType] = useState<MasterType>("hot_codes");
  const [file, setFile] = useState<File | null>(null);
  const [reset, setReset] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importMaster = useImportMaster();

  const selected = MASTER_OPTIONS.find((o) => o.type === masterType)!;
  const importFiles = useMasterImportFiles(masterType, !!selected.generations);

  function handleMasterTypeChange(type: MasterType) {
    setMasterType(type);
    setFile(null);
    setReset(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    importMaster.reset();
  }

  function handleFileChange(nextFile: File | null) {
    setFile(nextFile);
    importMaster.reset();
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    importMaster.mutate(
      { masterType, file, reset: selected.generations && reset },
      { onSuccess: () => setReset(false) },
    );
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>マスタ取込</h1>
        <MasterBackLink />
      </div>
      <form className="master-import-form" onSubmit={handleSubmit}>
        <label>
          マスタ種別
          <select
            value={masterType}
            onChange={(e) => handleMasterTypeChange(e.target.value as MasterType)}
          >
            {MASTER_OPTIONS.map((option) => (
              <option key={option.type} value={option.type}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <p className="master-import-form__hint">対応ファイル: {selected.formatHint}</p>
        <label>
          取込ファイル
          <input
            ref={fileInputRef}
            type="file"
            accept={selected.accept}
            onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
          />
        </label>
        {selected.generations ? (
          <label className="master-import-form__check">
            <input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} />
            全世代を削除して入れ直す
          </label>
        ) : (
          <p className="master-import-form__warning">
            取込を実行すると、選択したマスタの既存データはすべて削除され、ファイルの内容で置き換えられます。
          </p>
        )}
        <div className="master-import-form__actions">
          <button type="submit" disabled={!file || importMaster.isPending}>
            {importMaster.isPending ? "取込中..." : "取込実行"}
          </button>
        </div>
        {importMaster.isSuccess && (
          <p className="master-import-form__success" role="status">
            {importMaster.data.imported} 件を取り込みました
            {importMaster.data.skipped
              ? `（取り込めなかった行: ${importMaster.data.skipped} 件）`
              : ""}
            {importMaster.data.elements &&
              `／ ${Object.entries(importMaster.data.elements)
                .map(([element, count]) => `${element}: ${count}`)
                .join(" ")}`}
            {importMaster.data.sheet && `／取込シート: ${importMaster.data.sheet}`}
            {importMaster.data.counts && `（${generationCountsLabel(importMaster.data.counts)}）`}
          </p>
        )}
        {importMaster.isSuccess && !!importMaster.data.warnings?.length && (
          <ul className="master-import-form__warnings">
            {importMaster.data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        <ErrorBanner error={importMaster.error} />
      </form>
      {selected.generations && !!importFiles.data?.length && (
        <table className="patient-table master-import-files">
          <thead>
            <tr>
              <th>取込日時</th>
              <th>ファイル</th>
              <th>年度版(施行日)</th>
              <th>結果</th>
            </tr>
          </thead>
          <tbody>
            {importFiles.data.map((record) => (
              <tr key={record.id}>
                <td>{dateTimeLabel(record.imported_at)}</td>
                <td>{record.filename}</td>
                <td>{record.edition}</td>
                <td>{generationCountsLabel(record.counts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
