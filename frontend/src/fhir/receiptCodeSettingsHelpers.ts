// 医事会計へ送るレセプト電算コードのうち、施設基準や届出で決まる「1 施設 1 値」のもの
// (施設設定 `receipt_codes`。backend の FacilitySettings::DEFAULT_RECEIPT_CODES と同じ形)。
// マスタを持たない種別(病理・リハビリ・栄養指導)の診療行為コードと、送信時にルールで
// 足す加算。空なら送らず、送信前のプレビューに「送れない項目」として出る。

export const REHAB_CATEGORY_KEYS = [
  "cardiovascular",
  "cerebrovascular",
  "disuse",
  "musculoskeletal",
  "respiratory",
] as const;
export type RehabCategoryKey = (typeof REHAB_CATEGORY_KEYS)[number];

export const REHAB_THERAPY_KEYS = ["pt", "ot", "st"] as const;
export type RehabTherapyKey = (typeof REHAB_THERAPY_KEYS)[number];

/** 疾患別リハに添えるコメント(区分ごとにコードが違う)。疾患名(830 系)と発症年月日(850 系)。 */
export const REHAB_COMMENT_KEYS = ["disease_name_comment", "onset_date_comment"] as const;
export type RehabCommentKey = (typeof REHAB_COMMENT_KEYS)[number];
export type RehabColumnKey = RehabTherapyKey | RehabCommentKey;
export const REHAB_COLUMN_KEYS: readonly RehabColumnKey[] = [...REHAB_THERAPY_KEYS, ...REHAB_COMMENT_KEYS];

/** 維持透析(人工腎臓)は時間区分ごと、急性血液浄化は 1 つ(single)。 */
export const DIALYSIS_MAINTENANCE_KEYS = ["hd", "hdf", "i-hdf"] as const;
export const DIALYSIS_DURATION_KEYS = ["under4", "from4to5", "over5"] as const;
export const DIALYSIS_ACUTE_KEYS = ["chdf", "chd", "pe", "dfpp", "dhp"] as const;
export type DialysisMaintenanceKey = (typeof DIALYSIS_MAINTENANCE_KEYS)[number];
export type DialysisDurationKey = (typeof DIALYSIS_DURATION_KEYS)[number];
export type DialysisAcuteKey = (typeof DIALYSIS_ACUTE_KEYS)[number];

export type DialysisReceiptCodes = Record<DialysisMaintenanceKey, Record<DialysisDurationKey, string>> &
  Record<DialysisAcuteKey, { single: string }>;

export type OncologyFeeLevel = "" | "1" | "2" | "3";
export const ONCOLOGY_FEE_LEVEL_OPTIONS: { value: OncologyFeeLevel; label: string }[] = [
  { value: "", label: "届出なし" },
  { value: "1", label: "診療料1" },
  { value: "2", label: "診療料2" },
  { value: "3", label: "診療料3" },
];

export interface ReceiptCodeSettings {
  /** 病理の検査区分(JAHIS LPATHO001)ごとの診療行為コード。 */
  pathology: { N000: string; N004: string; N003: string };
  /** 疾患別リハビリテーション料。区分 × 療法の担い手(PT/OT/ST)と、区分ごとのコメント。 */
  rehab: Record<RehabCategoryKey, Record<RehabColumnKey, string>>;
  /** 放射線治療管理料に添える照射部位のコメント(830 系)。 */
  radiotherapy: { site_comment: string };
  /** 栄養食事指導料。初回 / 2 回目以降 / 集団。 */
  nutrition_guidance: { initial: string; "follow-up": string; group: string };
  /** 血液採取(B-V)。検体検査に血液の検体があるか、細菌検査に血液の培養があるとき 1 日 1 回足す。 */
  lab: { blood_draw: string };
  /**
   * 細菌検査。細菌培養同定検査の加算(嫌気性培養・真菌培養)、細菌薬剤感受性検査の菌種の数、
   * 抗酸菌塗抹に足す集菌塗抹法加算(行う施設だけ)。
   */
  micro: {
    anaerobic_addition: string;
    fungal_addition: string;
    susceptibility_1: string;
    susceptibility_2: string;
    susceptibility_3: string;
    concentration_smear_addition: string;
  };
  /**
   * 保存血液輸血の手技。1 回目(最初の 200mL)と 2 回目以降(200mL ごと)。交差適合試験の加算は
   * バッグ 1 本ごと(間接クームス検査加算は交差適合試験に間接抗グロブリン法を含める施設だけ)。
   */
  transfusion: {
    first: string;
    subsequent: string;
    crossmatch_addition: string;
    indirect_coombs_addition: string;
    computer_crossmatch_addition: string;
  };
  /** 透析。浄化方法 × 時間区分(維持透析)、浄化方法ごと(急性血液浄化)。 */
  dialysis: DialysisReceiptCodes;
  /** 外来腫瘍化学療法診療料の届出の区分(空は届出なし)。コードは区分から backend が決める。 */
  oncology_fee: { level: OncologyFeeLevel };
  /** 外来化学療法加算(15 歳未満は別コード)と無菌製剤処理料。レジメン由来の注射に 1 日 1 回足す。 */
  injection: {
    outpatient_chemo_addition: string;
    outpatient_chemo_addition_child: string;
    aseptic_preparation: string;
  };
}

function emptyRehab(): ReceiptCodeSettings["rehab"] {
  return Object.fromEntries(
    REHAB_CATEGORY_KEYS.map((category) => [
      category,
      Object.fromEntries(REHAB_COLUMN_KEYS.map((column) => [column, ""])),
    ]),
  ) as ReceiptCodeSettings["rehab"];
}

function emptyDialysis(): DialysisReceiptCodes {
  return Object.fromEntries([
    ...DIALYSIS_MAINTENANCE_KEYS.map((key) => [key, Object.fromEntries(DIALYSIS_DURATION_KEYS.map((d) => [d, ""]))]),
    ...DIALYSIS_ACUTE_KEYS.map((key) => [key, { single: "" }]),
  ]) as DialysisReceiptCodes;
}

export const DEFAULT_RECEIPT_CODES: ReceiptCodeSettings = {
  pathology: { N000: "", N004: "", N003: "" },
  rehab: emptyRehab(),
  radiotherapy: { site_comment: "" },
  nutrition_guidance: { initial: "", "follow-up": "", group: "" },
  lab: { blood_draw: "" },
  micro: {
    anaerobic_addition: "160058970",
    fungal_addition: "160244770",
    susceptibility_1: "160146210",
    susceptibility_2: "160146310",
    susceptibility_3: "160146410",
    concentration_smear_addition: "",
  },
  transfusion: {
    first: "",
    subsequent: "",
    crossmatch_addition: "150225510",
    indirect_coombs_addition: "",
    computer_crossmatch_addition: "150404970",
  },
  dialysis: emptyDialysis(),
  oncology_fee: { level: "" },
  injection: {
    outpatient_chemo_addition: "",
    outpatient_chemo_addition_child: "",
    aseptic_preparation: "",
  },
};

export const PATHOLOGY_LABELS: Record<keyof ReceiptCodeSettings["pathology"], string> = {
  N000: "組織診(病理組織標本作製)",
  N004: "細胞診",
  N003: "術中迅速",
};

export const REHAB_CATEGORY_LABELS: Record<RehabCategoryKey, string> = {
  cardiovascular: "心大血管疾患",
  cerebrovascular: "脳血管疾患等",
  disuse: "廃用症候群",
  musculoskeletal: "運動器",
  respiratory: "呼吸器",
};

export const REHAB_THERAPY_LABELS: Record<RehabTherapyKey, string> = {
  pt: "理学療法士",
  ot: "作業療法士",
  st: "言語聴覚士",
};

export const REHAB_COLUMN_LABELS: Record<RehabColumnKey, string> = {
  ...REHAB_THERAPY_LABELS,
  disease_name_comment: "疾患名コメント(830)",
  onset_date_comment: "発症日コメント(850)",
};

export const NUTRITION_LABELS: Record<keyof ReceiptCodeSettings["nutrition_guidance"], string> = {
  initial: "初回",
  "follow-up": "2 回目以降",
  group: "集団",
};

export const TRANSFUSION_LABELS: Record<keyof ReceiptCodeSettings["transfusion"], string> = {
  first: "保存血液輸血(1 回目)",
  subsequent: "保存血液輸血(2 回目以降)",
  crossmatch_addition: "血液交叉試験加算",
  indirect_coombs_addition: "間接クームス検査加算",
  computer_crossmatch_addition: "コンピュータクロスマッチ加算",
};

export const MICRO_LABELS: Record<keyof ReceiptCodeSettings["micro"], string> = {
  anaerobic_addition: "嫌気性培養加算",
  fungal_addition: "真菌培養加算",
  susceptibility_1: "薬剤感受性(1 菌種)",
  susceptibility_2: "薬剤感受性(2 菌種)",
  susceptibility_3: "薬剤感受性(3 菌種以上)",
  concentration_smear_addition: "集菌塗抹法加算",
};

export const DIALYSIS_DURATION_LABELS: Record<DialysisDurationKey, string> = {
  under4: "4 時間未満",
  from4to5: "4〜5 時間",
  over5: "5 時間以上",
};

export const INJECTION_LABELS: Record<keyof ReceiptCodeSettings["injection"], string> = {
  outpatient_chemo_addition: "外来化学療法加算",
  outpatient_chemo_addition_child: "外来化学療法加算(15 歳未満)",
  aseptic_preparation: "無菌製剤処理料",
};

/** 足す条件(設定画面の見出しに添える)。 */
export const INJECTION_CONDITIONS: Record<keyof ReceiptCodeSettings["injection"], string> = {
  outpatient_chemo_addition: "悪性腫瘍以外が主病の患者に対象の薬剤を投与したとき",
  outpatient_chemo_addition_child: "悪性腫瘍以外が主病の患者に対象の薬剤を投与したとき",
  aseptic_preparation: "レジメンの注射があるとき",
};

/** 9 桁の数字か空。 */
export function receiptCodeValid(value: string): boolean {
  return value === "" || /^\d{9}$/.test(value);
}

/** 設定全体の値が入力規則を満たすか。 */
export function receiptCodesValid(settings: ReceiptCodeSettings): boolean {
  const flat: string[] = [
    ...Object.values(settings.pathology),
    ...Object.values(settings.rehab).flatMap((row) => Object.values(row)),
    ...Object.values(settings.nutrition_guidance),
    ...Object.values(settings.lab),
    ...Object.values(settings.micro),
    ...Object.values(settings.radiotherapy),
    ...Object.values(settings.transfusion),
    ...Object.values(settings.dialysis).flatMap((row) => Object.values(row)),
    ...Object.values(settings.injection),
  ];
  return flat.every(receiptCodeValid);
}
