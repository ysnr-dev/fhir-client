import type { DrugGroup, Medicine } from "../api/masterClient";
import { type Advisory, advisoryKey, severityOf } from "./advisoryHelpers";
import { medicationAllergyWarnings } from "./allergyClassHelpers";
import {
  drugIdentity,
  type DrugIdentity,
  EMPTY_INGREDIENT_INDEX,
  type IngredientIndex,
  ingredientLookupCode,
  sameIngredient,
} from "./ingredientIndex";

// 薬剤オーダーの安全性チェック(`docs/order-common-backlog.md` §3)。
//
// 処方・注射・レジメンのどのフォームからも同じ関数を呼べるよう、FHIR にも React にも
// 依存しない素のデータだけで組み立てる。判断は医師のものなので**登録は止めない**
// (妊娠中の注意 `PregnancyNotice` と同じ扱い)。出すのは 3 種類:
//
//   印(caution)    … 医薬品マスタの規制区分・製品区分と薬効分類。麻薬・毒薬・ハイリスク薬など、選んだ薬そのものの性質
//   アレルギー      … 患者の AllergyIntolerance との照合(`allergyClassHelpers.medicationAllergyWarnings`)
//   重複投与        … 同じ成分がフォーム内の別の行、または投与中の他のオーダーにある

/** YJ コードの成分部(薬効分類 4 桁 + 成分 3 桁)の長さ。 */
const INGREDIENT_LENGTH = 7;

/**
 * 同一成分の判定に使うキー。YJ コード `1149019F1560` の上 7 桁 `1149019` が
 * 薬効分類 + 成分で、規格(8〜9 桁目)と銘柄(10〜12 桁目)の違いを吸収する。
 * 例: カロナール錠 200 と 500、ロキソニン錠とロキソプロフェン Na 錠「YD」は同じキー。
 *
 * 一般名処方は YJ コードを持たないが、一般名処方コードが同じ体系(末尾 3 桁が ZZZ)
 * なので同じ桁を使える。
 *
 * YJ コードが無い薬(HOT コードマスタに載っていない統一名収載品など。例: ワルファリンカリウム錠)は
 * 薬価基準コードの上 7 桁を使う。薬価基準コードと YJ コードは上 9 桁が一致する(開発 DB の
 * 内服で不一致 0 件)ので、成分の判定には同じに使える。
 *
 * 上 4 桁が薬効分類なので、同じ成分でも効能が違えば別のキーになる
 * (アスピリンの解熱鎮痛 1143001 と抗血小板 3399007)。効能をまたいだ突き合わせは
 * 成分マスタの成分の ID で行う(`medicineIdentity`)。
 */
export function ingredientKey(
  // 保存済みのオーダーから起こした表示用の行(`MedicineLineDisplay`)も渡せるよう、
  // マスタの `Medicine` そのものではなく必要な 3 項目だけを受ける。
  medicine:
    | {
        yj_code?: string | null;
        medicine_code?: string | null;
        generic?: boolean;
        yakka_code?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!medicine) return null;
  const code = ingredientSourceCode(medicine);
  return code.length >= INGREDIENT_LENGTH ? code.slice(0, INGREDIENT_LENGTH) : null;
}

/** 成分の判定に使う 12 桁のコード。YJ コード、無ければ薬価基準コード、一般名処方なら一般名処方コード。 */
function ingredientSourceCode(medicine: {
  yj_code?: string | null;
  medicine_code?: string | null;
  generic?: boolean;
  yakka_code?: string | null;
}): string {
  return (medicine.yj_code || medicine.yakka_code || (medicine.generic ? medicine.medicine_code : "") || "").trim();
}

export type IngredientSource = Parameters<typeof ingredientSourceCode>[0];

/** 成分キーが取れず、医薬品マスタを引けば薬価基準コードが分かりうる薬か。 */
export function needsYakkaLookup(medicine: IngredientSource | null | undefined): boolean {
  return Boolean(medicine?.medicine_code) && !medicine?.generic && !ingredientKey(medicine);
}

/** 突き合わせに使う成分(上 7 桁のキーと成分マスタの成分の ID)。コードを持たない薬は null。 */
export function medicineIdentity(
  medicine: IngredientSource | null | undefined,
  index: IngredientIndex,
): DrugIdentity | null {
  return medicine ? drugIdentity(ingredientSourceCode(medicine), index) : null;
}

/** 成分マスタを引くコード(上 9 桁)。`ActiveMedication.lookupCode` に入れる。 */
export function medicineLookupCode(medicine: IngredientSource): string {
  return ingredientLookupCode(ingredientSourceCode(medicine));
}

export type MedicineCautionKind =
  | "narcotic"
  | "poison"
  | "stimulant"
  | "psychotropic"
  | "biological"
  | "contrast"
  | "high-risk";

export interface MedicineCaution {
  kind: MedicineCautionKind;
  label: string;
  /** 取り扱いが法令で縛られるもの(麻薬・毒薬・覚醒剤原料)。強く出す。 */
  strong: boolean;
}

// 医薬品マスタ(薬価基準収載医薬品マスター)の「麻薬・毒薬・向精神薬・覚醒剤原料」区分。
// 開発 DB の実データで値を確かめてある(1: MS コンチン等、2: 抗がん剤等、
// 3: セレギリン・エフェドリン、5: ベンゾジアゼピン系)。4 は収載が無いので扱わない。
const NARCOTIC_LABELS: Record<string, { label: string; strong: boolean }> = {
  "1": { label: "麻薬", strong: true },
  "2": { label: "毒薬", strong: true },
  "3": { label: "覚醒剤原料", strong: true },
  "5": { label: "向精神薬", strong: false },
};

const NARCOTIC_KINDS: Record<string, MedicineCautionKind> = {
  "1": "narcotic",
  "2": "poison",
  "3": "stimulant",
  "5": "psychotropic",
};

const CONTRAST_LABELS: Record<string, string> = {
  "1": "造影剤",
  "2": "造影補助剤",
};

/**
 * ハイリスク薬(薬剤管理指導料の「特に安全管理が必要な医薬品」)。YJ コード・薬価基準コードの前方一致で、
 * 4 桁は薬効分類、7 桁は成分。薬効分類で切り出せない群(血液凝固阻止剤の DOAC、免疫抑制剤、
 * カリウム製剤の注射)は成分で挙げる。抗 HIV 薬は抗ウイルス剤(625)から切り出せないので含めない。
 */
export const HIGH_RISK_CODE_PREFIXES = [
  "42", // 腫瘍用薬
  "212", // 不整脈用剤
  "113", // 抗てんかん剤
  "117", // 精神神経用剤
  "2113", // ジギタリス製剤
  "2251", // テオフィリン製剤
  "2492", // 膵臓ホルモン剤(インスリン)
  "396", // 糖尿病用剤
  "3332", // 血液凝固阻止剤(ワルファリン)
  "3339001", // ダビガトラン
  "3339002", // エドキサバン
  "3339003", // リバーロキサバン
  "3339004", // アピキサバン
  "3999004", // シクロスポリン
  "3999005", // アザチオプリン
  "3999014", // タクロリムス
  "3999017", // ミコフェノール酸モフェチル
  "3999022", // エベロリムス
  "3999406", // シクロスポリン注
  "3999416", // タクロリムス注
  "3229401", // L-アスパラギン酸カリウム注
  "3319402", // 塩化カリウム注
];

/** ハイリスク薬か(`HIGH_RISK_CODE_PREFIXES`)。 */
export function isHighRiskMedicine(
  medicine: { yj_code?: string | null; medicine_code?: string | null; generic?: boolean; yakka_code?: string | null } | null | undefined,
): boolean {
  if (!medicine) return false;
  const code = ingredientSourceCode(medicine);
  return Boolean(code) && HIGH_RISK_CODE_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** 医薬品 1 件に付ける印。該当が無ければ空。 */
export function medicineCautions(medicine: Medicine | null | undefined): MedicineCaution[] {
  if (!medicine) return [];
  const cautions: MedicineCaution[] = [];

  const narcotic = NARCOTIC_LABELS[(medicine.narcotic_category ?? "").trim()];
  if (narcotic) {
    cautions.push({
      kind: NARCOTIC_KINDS[(medicine.narcotic_category ?? "").trim()],
      label: narcotic.label,
      strong: narcotic.strong,
    });
  }
  if ((medicine.biological_product_flag ?? "").trim() === "1") {
    cautions.push({ kind: "biological", label: "生物由来製品", strong: false });
  }
  const contrast = CONTRAST_LABELS[(medicine.contrast_medium_category ?? "").trim()];
  if (contrast) {
    cautions.push({ kind: "contrast", label: contrast, strong: false });
  }
  if (isHighRiskMedicine(medicine)) {
    cautions.push({ kind: "high-risk", label: "ハイリスク", strong: false });
  }
  return cautions;
}

/** 投与中の薬の出どころ。処方・注射のオーダーと、継続・中止が決まっていない持参薬。 */
export type ActiveMedicationSource = "prescription" | "injection" | "brought";

/**
 * 重複投与・相互作用の相手。投与中の処方の薬剤 1 件、注射の束ね 1 つの薬剤 1 件、または持参薬 1 剤。
 * 注射は 1 日 1 オーダーなので、束ね(requisition)と薬でまとめて 1 件にする。
 */
export interface ActiveMedication {
  source: ActiveMedicationSource;
  /** 元のオーダー(ServiceRequest)の id。注射は束ねの中で最初の日のオーダー。持参薬は MedicationStatement の id。 */
  orderId: string;
  /** 注射の束ね(ServiceRequest.requisition の値)。 */
  seriesId?: string;
  name: string;
  ingredient: string;
  /** 成分マスタを引くコード(上 9 桁)。無ければ `ingredient` で引く。 */
  lookupCode?: string;
  /** 注射の最初の日(照合する期間の中で)。 */
  startDate?: string;
  /** 投与終了日。日数を持たない RP(頓用・外用)では開始日。注射は照合する期間の中で最後の日。持参薬は持たない(空)。 */
  endDate: string;
}

export function activeIdentity(medication: ActiveMedication, index: IngredientIndex): DrugIdentity {
  return {
    key: medication.ingredient,
    components: index.componentsOf(medication.lookupCode ?? medication.ingredient),
  };
}

/** 照合の相手から外すもの。編集中のオーダー自身と、その束ね・処方に起こしている最中の持参薬。 */
export interface ActiveMedicationExclusions {
  excludeOrderId?: string;
  /** 編集中の注射の束ね。同じ束ねの他の日は自分自身と同じ指示なので相手にしない。 */
  excludeSeriesId?: string;
  excludeBroughtIds?: string[];
}

export function ongoingMedications(
  active: ActiveMedication[],
  { excludeOrderId, excludeSeriesId, excludeBroughtIds = [] }: ActiveMedicationExclusions,
): ActiveMedication[] {
  return active.filter((a) => {
    if (a.source === "brought") return !excludeBroughtIds.includes(a.orderId);
    if (excludeSeriesId && a.seriesId === excludeSeriesId) return false;
    return a.orderId !== excludeOrderId;
  });
}

/** 注射の期間(「2026-12-20〜2026-12-24」、1 日だけなら日付のみ)。 */
export function activeInjectionPeriod(medication: ActiveMedication): string {
  const start = medication.startDate ?? medication.endDate;
  return start && start !== medication.endDate ? `${start}〜${medication.endDate}` : medication.endDate;
}

/** 相互作用の警告に添える、相手の薬のある場所。 */
export function activeMedicationWhere(medication: ActiveMedication): string {
  switch (medication.source) {
    case "brought":
      return "持参薬";
    case "injection":
      return `注射 ${activeInjectionPeriod(medication)}`;
    default:
      return "投与中";
  }
}

/**
 * `interaction`・`compatibility`・`route`・`dose`・`days-limit`・`disease` は施設マスタによるチェック(`drugCheckHelpers.ts`)、
 * `crush-split`・`usage-form`・`adoption`・`abolished`・`restricted-department` は薬剤付加情報と処方の入力の照合
 * (`prescriptionCheckHelpers.ts`)。
 */
export type MedicationWarningKind =
  | "allergy"
  | "allergy-class"
  | "duplicate"
  | "interaction"
  | "compatibility"
  | "route"
  | "dose"
  | "antimicrobial"
  | "days-limit"
  | "crush-split"
  | "usage-form"
  | "disease"
  | "adoption"
  | "abolished"
  | "restricted-department";

export interface MedicationWarning {
  kind: MedicationWarningKind;
  text: string;
  /** 種別の既定の重さで出すか(アレルギー・併用禁忌・禁忌・上限超過など)。false は表示のみ。 */
  high: boolean;
  /** 補足(アレルギーの症状など)。title 属性に出す。 */
  detail?: string;
  /** 医薬品を選ぶモーダルの候補の行に出す短い印。省くと候補の行には出さない。 */
  mark?: string;
}

export interface MedicationLine {
  medicine: Medicine | null;
}

/**
 * 薬剤行の警告([RP][薬剤])を共通の警告(docs/advisory-design.md)に写す。key は添字を含めず
 * 種別・薬剤コード・文言で作る(行を動かしても同じ警告)。「強く出す」ものは種別の既定の重さ、残りは表示のみ。
 */
export function medicationAdvisories(warnings: MedicationWarning[][][], rps: MedicationRp[]): Advisory[] {
  return warnings.flatMap((rp, rpIndex) =>
    rp.flatMap((line, lineIndex) =>
      line.map((warning) => ({
        key: advisoryKey(warning.kind, rps[rpIndex]?.medicines[lineIndex]?.medicine?.medicine_code, warning.text),
        kind: warning.kind,
        severity: severityOf(warning.kind, warning.high),
        message: warning.text,
        detail: warning.detail,
        scope: { rp: rpIndex, line: lineIndex },
      })),
    ),
  );
}

/** 照合する RP のオーダー種別。 */
export type MedicationOrderKind = "prescription" | "injection";

export interface MedicationRp {
  medicines: MedicationLine[];
  /** 警告の文で RP を指す名前。省くと「RP1」。 */
  label?: string;
  /** 注射と処方が混ざる照合(レジメン)での RP ごとの種別。省くと全体の種別。 */
  orderKind?: MedicationOrderKind;
}

/** 警告の文で RP を指す名前。 */
export function rpLabelOf(rps: readonly Pick<MedicationRp, "label">[], index: number): string {
  return rps[index]?.label ?? `RP${index + 1}`;
}

/**
 * 一緒に投与する RP の組ごとに照合し、結果を元の `rps` の形([RP][薬剤])に戻す。レジメンは投与日ごとに
 * 入る薬が違うので、同じ日に入る RP の組を渡す。複数の組に入る RP の同じ警告は 1 つにまとめる。
 */
export function checkByGroups<T extends MedicationRp>(
  rps: T[],
  groups: readonly (readonly number[])[],
  check: (rps: T[]) => MedicationWarning[][][],
): MedicationWarning[][][] {
  const merged = rps.map((rp) => rp.medicines.map((): MedicationWarning[] => []));
  for (const group of groups) {
    check(group.map((index) => rps[index])).forEach((rp, i) =>
      rp.forEach((warnings, line) => {
        const own = merged[group[i]][line];
        own.push(...warnings.filter((w) => !own.some((seen) => seen.kind === w.kind && seen.text === w.text)));
      }),
    );
  }
  return merged;
}

/**
 * フォームの全薬剤行ぶんの警告を、`rps` と同じ形([RP][薬剤])で返す。
 *
 * 薬剤を選んでいない行は空配列。YJ コードも薬価基準コードも持たない薬剤は
 * アレルギーも重複も照合できず**黙って通る**。
 */
export function buildMedicationWarnings(
  args: {
    rps: MedicationRp[];
    allergies: fhir4.AllergyIntolerance[];
    /** 投与中の他のオーダーの薬剤。重複投与の判定に使う。 */
    active: ActiveMedication[];
    /**
     * 照合するオーダーの種別。注射どうしは生理食塩液・ブドウ糖・電解質が別の RP・別の束ねに正当に並ぶので、
     * 注射のオーダーでは投与中の注射との重複を出さない(相互作用は出す)。
     */
    orderKind?: MedicationOrderKind;
    /** RP どうしの同一成分を出さない。承認した組み合わせをそのまま出すレジメンで使う。 */
    ignoreWithin?: boolean;
    /** 成分マスタ。渡さなければ上 7 桁だけで比べる。 */
    ingredients?: IngredientIndex;
    /** 系統でのアレルギーの照合に使う薬剤群マスタ(`useAllergyDrugGroups`)。 */
    allergyDrugGroups?: readonly DrugGroup[] | null;
  } & ActiveMedicationExclusions,
): MedicationWarning[][][] {
  const {
    rps,
    allergies,
    active,
    orderKind = "prescription",
    ignoreWithin = false,
    ingredients = EMPTY_INGREDIENT_INDEX,
    allergyDrugGroups = null,
  } = args;

  // フォーム内の同一成分を探すため、全行の成分を先に集める。
  const positions = rps.flatMap((rp, rpIndex) =>
    rp.medicines.flatMap((line, medIndex) => {
      const identity = medicineIdentity(line.medicine, ingredients);
      return identity ? [{ rpIndex, medIndex, identity }] : [];
    }),
  );
  const ongoingCandidates = ongoingMedications(active, args).map((a) => ({
    medication: a,
    identity: activeIdentity(a, ingredients),
  }));

  return rps.map((rp, rpIndex) =>
    rp.medicines.map((line, medIndex) => {
      const warnings: MedicationWarning[] = [];
      if (!line.medicine) return warnings;

      // 成分・系統での照合は薬価基準コード・一般名処方コードでも当たる。
      warnings.push(
        ...medicationAllergyWarnings(ingredientSourceCode(line.medicine), allergies, ingredients, allergyDrugGroups),
      );

      const identity = medicineIdentity(line.medicine, ingredients);
      if (!identity) return warnings;

      const others = positions.filter(
        (p) => !ignoreWithin && (p.rpIndex !== rpIndex || p.medIndex !== medIndex) && sameIngredient(p.identity, identity),
      );
      if (others.length > 0) {
        // 同じ RP の中か、別の RP かで言い方を変える(どこを直せばよいかが分かるように)。
        const otherRps = [...new Set(others.map((p) => p.rpIndex))].filter((i) => i !== rpIndex);
        const text =
          otherRps.length > 0
            ? `同一成分が ${otherRps.map((i) => rpLabelOf(rps, i)).join("・")} にもあります`
            : "同一成分がこの RP の別の行にもあります";
        warnings.push({ kind: "duplicate", text, high: false });
      }

      const betweenInjections = (rp.orderKind ?? orderKind) === "injection";
      const ongoing = ongoingCandidates
        .filter((candidate) => !(betweenInjections && candidate.medication.source === "injection"))
        .filter((candidate) => sameIngredient(candidate.identity, identity))
        .map((candidate) => candidate.medication);
      for (const a of ongoing) {
        warnings.push({ kind: "duplicate", text: ongoingDuplicateText(a), high: false, mark: "投与中" });
      }

      return warnings;
    }),
  );
}

function ongoingDuplicateText(medication: ActiveMedication): string {
  switch (medication.source) {
    case "brought":
      return `同一成分を服用中(持参薬): ${medication.name}`;
    case "injection":
      return `同一成分を注射で投与中: ${medication.name}（${activeInjectionPeriod(medication)}）`;
    default:
      return `同一成分を投与中: ${medication.name}（${medication.endDate} まで）`;
  }
}
