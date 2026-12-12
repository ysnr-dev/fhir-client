import { today } from "../lib/dates";
import { codingBySystem } from "./shared";
import { sortToothCodes, TOOTH_CODE_SYSTEM, toothLabel } from "./oralExamHelpers";
import { toothNotationText } from "./toothNotation";
import type { Disease, Modifier } from "../api/masterClient";

// JP Core / 電子カルテ情報共有サービス(eCS)で定義されている正式な URI 群。
const PROFILE_URL = "http://jpfhir.jp/fhir/core/StructureDefinition/JP_Condition";
// 病名: MEDIS ICD10対応標準病名マスター
export const DISEASE_KEY_NUMBER_SYSTEM = "http://medis.or.jp/CodeSystem/master-disease-keyNumber"; // 病名管理番号
const DISEASE_EXCHANGE_SYSTEM = "http://medis.or.jp/CodeSystem/master-disease-exCode"; // 病名交換用コード
export const DISEASE_RECEIPT_SYSTEM = "http://jpfhir.jp/fhir/core/mhlw/CodeSystem/masterB-disease"; // レセ電算用傷病名コード
export const ICD10_SYSTEM = "http://jpfhir.jp/fhir/core/mhlw/CodeSystem/ICD10-2013-full";
// 修飾語: MEDIS 修飾語テーブル
const MODIFIER_KEY_NUMBER_SYSTEM = "http://medis.or.jp/CodeSystem/master-disease-modKeyNumber"; // 修飾語管理番号
const MODIFIER_EXCHANGE_SYSTEM = "http://medis.or.jp/CodeSystem/master-disease-modExCode"; // 修飾語交換用コード
const MODIFIER_RECEIPT_SYSTEM = "http://jpfhir.jp/fhir/core/mhlw/CodeSystem/masterZ-disease-modifier"; // レセ電算用修飾語コード
// 修飾語を格納する JP Core 拡張(接頭語・接尾語とも 0..*)
const PREFIX_MODIFIER_EXT_URL =
  "http://jpfhir.jp/fhir/core/Extension/StructureDefinition/JP_Condition_DiseasePrefixModifier";
const POSTFIX_MODIFIER_EXT_URL =
  "http://jpfhir.jp/fhir/core/Extension/StructureDefinition/JP_Condition_DiseasePostfixModifier";

const CLINICAL_STATUS_SYSTEM = "http://terminology.hl7.org/CodeSystem/condition-clinical";
const VERIFICATION_STATUS_SYSTEM = "http://terminology.hl7.org/CodeSystem/condition-ver-status";
const CATEGORY_SYSTEM = "http://terminology.hl7.org/CodeSystem/condition-category";

// プロブレム番号(#1, #2...)を保持するアプリローカル拡張。
// 表示順から動的に採番すると、削除や日付修正のたびに番号がずれて過去の診療記録が
// 指すプロブレムが変わってしまうため、登録時に採番した番号をリソースに永続化する
// (clinicalNoteHelpers.ts の SECTION_QR_EXT_URL と同じ URL 規約)。
const PROBLEM_NUMBER_EXT_URL = "http://fhir-client.local/StructureDefinition/problem-number";

// プロブレム間の関連を保持するアプリローカル拡張。FHIR R4 には Condition 同士の
// 型付き関連が無い(標準の condition-related 拡張は「関係がある」としか言えず、
// 統合と親子を区別できない)ため、プロブレム番号と同じくローカルで持つ。
//
// - problem-parent: 下位プロブレム(subproblem)の親。親子とも継続したまま併存する。
// - problem-succeeded-by: このプロブレムが引き継がれた先。統合と分割を同じ関係で
//   表す(統合 = 複数の旧が同じ新を指す / 分割 = 1 つの旧が複数の新を指す。
//   グラフの形が違うだけなので拡張を分けない)。
const PROBLEM_PARENT_EXT_URL = "http://fhir-client.local/StructureDefinition/problem-parent";
const PROBLEM_SUCCEEDED_BY_EXT_URL =
  "http://fhir-client.local/StructureDefinition/problem-succeeded-by";

// 主病名の印。レセプトの主病名(特定疾患療養管理料などの算定要件)で、保険病名にだけ付ける。
// FHIR R4 にも JP Core にも主病名を表す要素が無いのでローカルの拡張で持つ。複数に付けてよい。
const MAIN_DIAGNOSIS_EXT_URL = "http://fhir-client.local/StructureDefinition/condition-main-diagnosis";

/** 主病名の印が付いた保険病名か。区分が保険病名でなければ印があっても主病名として扱わない。 */
export function isMainDiagnosis(condition: fhir4.Condition): boolean {
  return (
    conditionCategoryOf(condition) === "billing" &&
    (condition.extension ?? []).some((e) => e.url === MAIN_DIAGNOSIS_EXT_URL && e.valueBoolean === true)
  );
}

// 病名の区分。POMR のプロブレムリスト・既往歴・レセプト用の保険病名を同じ
// Condition で区分管理する。category が無いデータは保険病名として扱う。
export type ConditionCategory = "problem" | "billing" | "past";

const CATEGORY_CODES: Record<"problem" | "billing", { code: string; display: string }> = {
  problem: { code: "problem-list-item", display: "Problem List Item" },
  billing: { code: "encounter-diagnosis", display: "Encounter Diagnosis" },
};

// 既往歴に当たるコードが標準の condition-category(problem-list-item /
// encounter-diagnosis の 2 つだけ)に無いため、ローカルの CodeSystem で印を付ける。
// JP Core も既往歴を Condition で表す方針なので、標準の problem-list-item を
// 併記して保存し、標準しか見ない相手にはプロブレムリスト項目として読めるようにする
// (アプリ内では下のローカルコードを先に見て区別する)。
const LOCAL_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/condition-category";
const PAST_HISTORY_CODE = "past-history";

// 看護問題(看護計画の対象。fhir/nursingCarePlanHelpers.ts)。既往歴と同じく problem-list-item を
// 併記するのでレセコン送信の保険病名からは外れる。病名・プロブレムの一覧には出さないので、
// 病名の検索には NOT_NURSING_PROBLEM_PARAM を付け、上流が条件を黙殺したときに備えて
// splitConditions でも落とす。
export const NURSING_PROBLEM_CODE = "nursing-problem";
export const NURSING_PROBLEM_CATEGORY = {
  system: LOCAL_CATEGORY_SYSTEM,
  code: NURSING_PROBLEM_CODE,
  display: "看護問題",
} as const;

export function isNursingProblem(condition: fhir4.Condition): boolean {
  return (condition.category ?? []).some((concept) =>
    concept.coding?.some((c) => c.system === LOCAL_CATEGORY_SYSTEM && c.code === NURSING_PROBLEM_CODE),
  );
}

/** 病名の検索から看護問題を外す。 */
export function excludeNursingProblems(params: URLSearchParams): void {
  params.set("category:not", `${LOCAL_CATEGORY_SYSTEM}|${NURSING_PROBLEM_CODE}`);
}

export const CATEGORY_LABELS: Record<ConditionCategory, string> = {
  problem: "プロブレム",
  past: "既往歴",
  billing: "保険病名",
};

export function conditionCategoryOf(condition: fhir4.Condition): ConditionCategory {
  const codings = (condition.category ?? []).flatMap((c) => c.coding ?? []);
  // 既往歴は problem-list-item も併記するので、ローカルコードを先に判定する。
  if (codings.some((c) => c.system === LOCAL_CATEGORY_SYSTEM && c.code === PAST_HISTORY_CODE)) {
    return "past";
  }
  return codings.some((c) => c.code === CATEGORY_CODES.problem.code) ? "problem" : "billing";
}

// 保存する category。既往歴だけ標準コードとローカルコードの 2 つを並べる
// (「プロブレムリスト項目であり、かつ既往歴」という 2 つの分類なので、
//  1 つの CodeableConcept に coding を並べる書き方はしない)。
function categoryConcepts(category: ConditionCategory): fhir4.CodeableConcept[] {
  if (category === "past") {
    return [
      { coding: [{ system: CATEGORY_SYSTEM, ...CATEGORY_CODES.problem }] },
      { coding: [{ system: LOCAL_CATEGORY_SYSTEM, code: PAST_HISTORY_CODE, display: "既往歴" }] },
    ];
  }
  return [{ coding: [{ system: CATEGORY_SYSTEM, ...CATEGORY_CODES[category] }] }];
}

export function problemNumberOf(condition: fhir4.Condition): number | undefined {
  const value = condition.extension?.find((e) => e.url === PROBLEM_NUMBER_EXT_URL)
    ?.valuePositiveInt;
  return typeof value === "number" ? value : undefined;
}

// 番号順の比較。番号の無いプロブレムは末尾へ回し、
// 番号なし同士は元の順序(取得順)を保つ。
function compareProblemNumber(a: fhir4.Condition, b: fhir4.Condition): number {
  const left = problemNumberOf(a);
  const right = problemNumberOf(b);
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  return left - right;
}

// プロブレムと保険病名の振り分け。上流 fhir-server は未知の検索パラメータを黙って
// 無視して全件返すことがあるため、category での絞り込みはサーバーに任せずここで行う。
// プロブレムは常に番号順にそろえる(取得は -onset-date 順なので、そのまま並べると
// #3 #1 #2 のようになり、番号を永続化している意味が無くなるため)。
export function splitConditions(conditions: fhir4.Condition[]): {
  problems: fhir4.Condition[];
  billings: fhir4.Condition[];
  pasts: fhir4.Condition[];
} {
  const problems: fhir4.Condition[] = [];
  const billings: fhir4.Condition[] = [];
  const pasts: fhir4.Condition[] = [];
  for (const condition of conditions) {
    if (isNursingProblem(condition)) continue;
    const category = conditionCategoryOf(condition);
    if (category === "problem") problems.push(condition);
    else if (category === "past") pasts.push(condition);
    else billings.push(condition);
  }
  problems.sort(compareProblemNumber);
  return { problems, billings, pasts };
}

// ---- プロブレム間の関連 ----

function referenceIds(condition: fhir4.Condition, url: string): string[] {
  return (condition.extension ?? [])
    .filter((e) => e.url === url)
    .map((e) => e.valueReference?.reference?.match(/^Condition\/(.+)$/)?.[1] ?? "")
    .filter(Boolean);
}

/** 親プロブレムの id。無ければ null。 */
export function problemParentId(condition: fhir4.Condition): string | null {
  return referenceIds(condition, PROBLEM_PARENT_EXT_URL)[0] ?? null;
}

/** 引き継ぎ先(統合・分割)のプロブレム id。 */
export function problemSucceededByIds(condition: fhir4.Condition): string[] {
  return referenceIds(condition, PROBLEM_SUCCEEDED_BY_EXT_URL);
}

/**
 * 指定したプロブレムと、その配下の下位プロブレムすべての id。
 * 親で絞り込んだときに子の記録も対象にするために使う。
 * 参照が輪になっていても止まるよう、一度見た id は辿り直さない。
 */
export function problemWithDescendantIds(
  problems: fhir4.Condition[],
  rootId: string,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const problem of problems) {
    const parentId = problemParentId(problem);
    if (!parentId || !problem.id) continue;
    const siblings = childrenByParent.get(parentId);
    if (siblings) siblings.push(problem.id);
    else childrenByParent.set(parentId, [problem.id]);
  }

  const collected = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const id = queue.shift() as string;
    if (collected.has(id)) continue;
    collected.add(id);
    queue.push(...(childrenByParent.get(id) ?? []));
  }
  return collected;
}

/**
 * 親に指定できないプロブレムの id。自分自身と、自分の配下(そこを親にすると輪になる)。
 * 引き継ぎ先の候補からも同じ理由で自分自身を外す。
 */
export function invalidParentIds(problems: fhir4.Condition[], selfId: string): Set<string> {
  return problemWithDescendantIds(problems, selfId);
}

/** 病名マスタの管理番号(病名の同一性の判定に使う)。マスタ外の自由記載なら空。 */
export function conditionManagementNumber(condition: fhir4.Condition): string {
  return codingBySystem(condition.code?.coding, DISEASE_KEY_NUMBER_SYSTEM)?.code ?? "";
}

/** 継続中(clinicalStatus = active)か。それ以外は解決済み・中止として扱う。 */
export function isActiveCondition(condition: fhir4.Condition): boolean {
  return condition.clinicalStatus?.coding?.[0]?.code === "active";
}

// 次に採番するプロブレム番号。欠番は再利用しない(番号の指す先を変えないため)。
export function nextProblemNumber(problems: fhir4.Condition[]): number {
  return problems.reduce((max, c) => Math.max(max, problemNumberOf(c) ?? 0), 0) + 1;
}

// 「#1 2型糖尿病」形式の表示名。番号が無いプロブレムは名称のみ。
export function problemLabel(condition: fhir4.Condition): string {
  const name = conditionNameText(summarizeCondition(condition));
  const number = problemNumberOf(condition);
  return number === undefined ? name : `#${number} ${name}`;
}

// 診療情報(診療記録・処方など)が対象とするプロブレムへの参照。
// display には保存時点の「#番号 名称」を入れておき、参照解決なしでも描画できるようにする
// (表示側はプロブレム一覧が引けるなら最新の名称で上書きする)。
export interface ProblemRef {
  conditionId: string;
  display: string;
}

export function problemRefOf(condition: fhir4.Condition): ProblemRef {
  return { conditionId: condition.id ?? "", display: problemLabel(condition) };
}

/**
 * 保存時に対象プロブレムの表示名を最新にそろえる。病名を変えたあとに古い情報を
 * 編集保存したとき、保存済みの display だけ古い名前で残らないようにする。
 * 候補に無い(削除済みの)プロブレムは、保存済みの値をそのまま維持する。
 */
export function refreshProblemDisplay(
  problem: ProblemRef | null,
  options: ProblemRef[],
): ProblemRef | null {
  if (!problem) return null;
  return options.find((o) => o.conditionId === problem.conditionId) ?? problem;
}

/** Condition を指す参照を ProblemRef に読み替える。他リソース宛ての参照は null。 */
export function problemRefFromReference(
  reference: fhir4.Reference | undefined,
): ProblemRef | null {
  const conditionId = reference?.reference?.match(/^Condition\/(.+)$/)?.[1];
  return conditionId ? { conditionId, display: reference?.display ?? "" } : null;
}

// オーダー(ServiceRequest)が対象としているプロブレム。編集フォームの復元と
// カルテのバッジ表示の双方から使う。reasonReference には Condition 以外も
// 入りうる仕様なので、Condition 参照だけを拾う。
export function orderProblem(sr: fhir4.ServiceRequest | undefined): ProblemRef | null {
  for (const reference of sr?.reasonReference ?? []) {
    const problem = problemRefFromReference(reference);
    if (problem) return problem;
  }
  return null;
}

// 転帰区分。Condition.clinicalStatus(required binding)のコードへ直接対応させる。
// 終了日(abatement)を入れる場合は active 以外でなければならない(FHIR con-4)。
export const OUTCOME_OPTIONS = [
  { code: "active", display: "継続" },
  { code: "remission", display: "軽快" },
  { code: "resolved", display: "治癒" },
  { code: "inactive", display: "中止" },
] as const;

export type OutcomeCode = (typeof OUTCOME_OPTIONS)[number]["code"];

export function outcomeDisplay(code: string | undefined): string {
  return OUTCOME_OPTIONS.find((o) => o.code === code)?.display ?? "";
}

// 修飾語区分(前から2桁目)の分類ラベル。
const MODIFIER_CATEGORY_LABELS: Record<string, string> = {
  "1": "部位",
  "2": "位置",
  "3": "病因",
  "4": "経過表現",
  "5": "状態表現",
  "6": "患者帰属",
  "7": "その他",
  "8": "接尾語",
  "9": "歯科",
};

export function modifierCategoryLabel(category: string | null | undefined): string {
  return MODIFIER_CATEGORY_LABELS[category?.charAt(1) ?? ""] ?? "";
}

// 病名の入力方法。既往歴のように具体的な傷病名が分からないことがあるため、
// マスタから選ぶ以外にフリー入力も許す(区分は問わない)。頻用病名は保存済みの
// 「病名+修飾語」の組み合わせから選ぶ入口で、選んだ後はマスタ入力と同じ扱い。
export type DiseaseInputMode = "master" | "favorite" | "free";

export interface ConditionFormValues {
  category: ConditionCategory;
  diseaseMode: DiseaseInputMode;
  /** マスタ入力のときの病名。フリー入力では null。 */
  disease: Disease | null;
  /** フリー入力のときの病名(修飾語を含まない本体のみ)。 */
  freeText: string;
  prefixModifiers: Modifier[];
  postfixModifiers: Modifier[];
  /**
   * 歯の部位(MEDIS 標準歯式の 4 桁の歯種コード)。歯科の病名を複数の歯に付ける。
   * 患者ごとの値なので頻用病名・オーダーセットには持たない(保存済みのセットには無い)。
   */
  teeth?: string[];
  startDate: string;
  endDate: string;
  outcome: OutcomeCode;
  /** 主病名。保険病名のときだけ使う。オーダーセット・頻用病名には持たない。 */
  mainDiagnosis?: boolean;
  /** 下位プロブレムの親。プロブレム区分のときだけ使う。 */
  parentId: string;
  /** 引き継ぎ先(統合・分割)。プロブレム区分のときだけ使う。 */
  succeededByIds: string[];
}

export function emptyConditionForm(): ConditionFormValues {
  return {
    category: "billing",
    diseaseMode: "master",
    disease: null,
    freeText: "",
    prefixModifiers: [],
    postfixModifiers: [],
    teeth: [],
    startDate: today(),
    endDate: "",
    outcome: "active",
    mainDiagnosis: false,
    parentId: "",
    succeededByIds: [],
  };
}

/** 修飾語を除いた病名本体。マスタ入力ならマスタの名称、フリー入力なら入力値。 */
export function conditionBaseName(values: {
  diseaseMode: DiseaseInputMode;
  disease: Disease | null;
  freeText: string;
}): string {
  return values.diseaseMode === "free" ? values.freeText.trim() : (values.disease?.name ?? "");
}

// 接頭語+病名+接尾語 を連結した表示用名称(レセプト表記と同じ並び)。
export function conditionDisplayName(values: {
  diseaseMode: DiseaseInputMode;
  disease: Disease | null;
  freeText: string;
  prefixModifiers: Modifier[];
  postfixModifiers: Modifier[];
}): string {
  return [
    ...values.prefixModifiers.map((m) => m.name),
    conditionBaseName(values),
    ...values.postfixModifiers.map((m) => m.name),
  ].join("");
}

// MEDIS 修飾語マスタの「の疑い」(接尾語)。疑い病名は毎回モーダルから選ぶのが手間なので、
// フォームのチェックボックスで付け外しできるようにする。コードはマスタの固定値
// (管理番号 27000001 / 交換用 5395 / レセ電算 8002)なので、マスタ未取込の環境でも
// 同じ内容を保存できるようここに持つ。
export const SUSPECTED_MODIFIER: Modifier = {
  id: 0,
  management_number: "27000001",
  name: "の疑い",
  name_kana: null,
  exchange_code: "5395",
  connection_position_category: null,
  modifier_category: null,
  receipt_code: "8002",
};

/** 「の疑い」が付いているか。チェックボックスとモーダル選択のどちらで付けても真になる。 */
export function isSuspected(postfixModifiers: Modifier[]): boolean {
  return postfixModifiers.some(
    (m) => m.management_number === SUSPECTED_MODIFIER.management_number,
  );
}

/** 「の疑い」を付け外しした接尾語の並び。読みが「〇〇の疑い」になるよう常に末尾へ置く。 */
export function withSuspected(postfixModifiers: Modifier[], suspected: boolean): Modifier[] {
  const others = postfixModifiers.filter(
    (m) => m.management_number !== SUSPECTED_MODIFIER.management_number,
  );
  return suspected ? [...others, SUSPECTED_MODIFIER] : others;
}

// ---- 歯の部位 ----

/** 歯の部位の bodySite(歯 1 本で 1 要素)。 */
function toothBodySite(toothCode: string): fhir4.CodeableConcept {
  const label = toothLabel(toothCode);
  return { coding: [{ system: TOOTH_CODE_SYSTEM, code: toothCode, display: label }], text: label };
}

/** 病名の歯の部位(歯種コード、歯式の並び)。歯式で部位を持たない病名は空。 */
export function conditionTeeth(condition: fhir4.Condition): string[] {
  const codes = (condition.bodySite ?? []).flatMap((site) =>
    (site.coding ?? []).filter((c) => c.system === TOOTH_CODE_SYSTEM && c.code).map((c) => c.code as string),
  );
  return sortToothCodes([...new Set(codes)]);
}

/** 文字だけの出力先(文書・CSV など)向けの病名。歯の部位があれば「右上765・左上12 う蝕第２度」。 */
export function conditionNameText(summary: { name: string; teeth: string[] }): string {
  return summary.teeth.length ? `${toothNotationText(summary.teeth)} ${summary.name}` : summary.name;
}

function sameTeeth(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((code, index) => code === b[index]);
}

// ---- 頻用病名(docs/features/patient-profile.md「頻用病名」) ----

/**
 * 頻用病名の保存内容。病名フォームの病名・修飾語をそのまま持つ(区分・経過は患者ごとの値なので持たない)。
 * backend(FavoriteCondition)は管理番号と名称があることだけを確かめる。
 */
export interface FavoriteConditionBody {
  schema_version: 1;
  disease: Disease;
  prefixModifiers: Modifier[];
  postfixModifiers: Modifier[];
}

export const FAVORITE_CONDITION_SCHEMA_VERSION = 1;

/** フォーム値から頻用病名の保存内容を作る。マスタの病名が選ばれていなければ null。 */
export function favoriteConditionBody(values: {
  diseaseMode: DiseaseInputMode;
  disease: Disease | null;
  prefixModifiers: Modifier[];
  postfixModifiers: Modifier[];
}): FavoriteConditionBody | null {
  if (values.diseaseMode === "free" || !values.disease) return null;
  return {
    schema_version: FAVORITE_CONDITION_SCHEMA_VERSION,
    disease: values.disease,
    prefixModifiers: values.prefixModifiers,
    postfixModifiers: values.postfixModifiers,
  };
}

/** 頻用病名の表示名(接頭語+病名+接尾語)。保存時の name にも使う。 */
export function favoriteConditionName(body: FavoriteConditionBody): string {
  return conditionDisplayName({ diseaseMode: "master", freeText: "", ...body });
}

/** 頻用病名をフォームに反映する。病名・修飾語だけを差し替え、区分や経過はそのまま。 */
export function applyFavoriteCondition(values: ConditionFormValues, body: FavoriteConditionBody): ConditionFormValues {
  return {
    ...values,
    diseaseMode: "favorite",
    disease: body.disease,
    freeText: "",
    prefixModifiers: body.prefixModifiers,
    postfixModifiers: body.postfixModifiers,
  };
}

function diseaseCodings(disease: Disease): fhir4.Coding[] {
  const codings: fhir4.Coding[] = [
    { system: DISEASE_KEY_NUMBER_SYSTEM, code: disease.management_number, display: disease.name },
  ];
  if (disease.exchange_code) {
    codings.push({ system: DISEASE_EXCHANGE_SYSTEM, code: disease.exchange_code, display: disease.name });
  }
  if (disease.receipt_code) {
    codings.push({ system: DISEASE_RECEIPT_SYSTEM, code: disease.receipt_code, display: disease.name });
  }
  if (disease.icd10_2013) {
    codings.push({ system: ICD10_SYSTEM, code: disease.icd10_2013 });
  }
  return codings;
}

function modifierConcept(modifier: Modifier): fhir4.CodeableConcept {
  const codings: fhir4.Coding[] = [
    { system: MODIFIER_KEY_NUMBER_SYSTEM, code: modifier.management_number, display: modifier.name },
  ];
  if (modifier.exchange_code) {
    codings.push({ system: MODIFIER_EXCHANGE_SYSTEM, code: modifier.exchange_code, display: modifier.name });
  }
  if (modifier.receipt_code) {
    codings.push({ system: MODIFIER_RECEIPT_SYSTEM, code: modifier.receipt_code, display: modifier.name });
  }
  return { coding: codings, text: modifier.name };
}

// problemNumber: プロブレム区分のときに付与する番号。新規は nextProblemNumber()、
// 編集は problemNumberOf() で引き継いだ値を渡す。
export function buildCondition(
  values: ConditionFormValues,
  patientId: string,
  conditionId?: string,
  problemNumber?: number,
): fhir4.Condition {
  const modifierExtensions: fhir4.Extension[] = [
    ...values.prefixModifiers.map((m) => ({
      url: PREFIX_MODIFIER_EXT_URL,
      valueCodeableConcept: modifierConcept(m),
    })),
    ...values.postfixModifiers.map((m) => ({
      url: POSTFIX_MODIFIER_EXT_URL,
      valueCodeableConcept: modifierConcept(m),
    })),
  ];

  const condition: fhir4.Condition = {
    resourceType: "Condition",
    meta: { profile: [PROFILE_URL] },
    clinicalStatus: {
      coding: [
        { system: CLINICAL_STATUS_SYSTEM, code: values.outcome, display: outcomeDisplay(values.outcome) },
      ],
    },
    // 「の疑い」が付いていれば確定診断ではない。レセプト表記は修飾語で表すが、
    // FHIR としての確からしさはこちらで表す。
    verificationStatus: {
      coding: [
        {
          system: VERIFICATION_STATUS_SYSTEM,
          code: isSuspected(values.postfixModifiers) ? "provisional" : "confirmed",
        },
      ],
    },
    // 区分は常に明示して保存する。category が無い既存データも、編集保存された時点で
    // 保険病名(encounter-diagnosis)として正規化される。
    category: categoryConcepts(values.category),
    // フリー入力はコード無しの CodeableConcept(text のみ)にする。
    code: conditionBaseName(values)
      ? {
          extension: modifierExtensions.length ? modifierExtensions : undefined,
          coding:
            values.diseaseMode !== "free" && values.disease
              ? diseaseCodings(values.disease)
              : undefined,
          text: conditionDisplayName(values),
        }
      : undefined,
    subject: { reference: `Patient/${patientId}` },
  };

  if (conditionId) condition.id = conditionId;
  const teeth = sortToothCodes(values.teeth ?? []);
  if (teeth.length) condition.bodySite = teeth.map(toothBodySite);
  // 主病名はマスタの保険病名のときだけ、プロブレム番号と関連はプロブレム区分のときだけ持たせる(区分を変えたら落とす)。
  if (values.category === "billing" && values.diseaseMode !== "free" && values.mainDiagnosis) {
    condition.extension = [{ url: MAIN_DIAGNOSIS_EXT_URL, valueBoolean: true }];
  }
  if (values.category === "problem") {
    const extensions: fhir4.Extension[] = [];
    if (problemNumber !== undefined) {
      extensions.push({ url: PROBLEM_NUMBER_EXT_URL, valuePositiveInt: problemNumber });
    }
    if (values.parentId) {
      extensions.push({
        url: PROBLEM_PARENT_EXT_URL,
        valueReference: { reference: `Condition/${values.parentId}` },
      });
    }
    for (const id of values.succeededByIds) {
      extensions.push({
        url: PROBLEM_SUCCEEDED_BY_EXT_URL,
        valueReference: { reference: `Condition/${id}` },
      });
    }
    if (extensions.length) condition.extension = extensions;
  }
  // FHIR の dateTime は日付のみ(YYYY-MM-DD)を許容し、fhir-server もそのまま受理する。
  if (values.startDate) condition.onsetDateTime = values.startDate;
  if (values.endDate) condition.abatementDateTime = values.endDate;

  return condition;
}

// ---- 一括転帰・開始日の一括変更 ----

/** 病名タブの一括操作。転帰は終了日とセットで付ける(終了日があるなら active 以外、FHIR con-4)。 */
export type BulkConditionChange =
  | { kind: "outcome"; outcome: Exclude<OutcomeCode, "active">; endDate: string }
  | { kind: "onset"; startDate: string };

/**
 * 1 件の病名に一括操作をかけられない理由。かけられるなら null。
 * 病名フォームと同じく、終了日は開始日以降でなければならない。
 */
export function bulkConditionChangeError(
  condition: fhir4.Condition,
  change: BulkConditionChange,
): string | null {
  const { startDate, endDate } = summarizeCondition(condition);
  if (change.kind === "outcome") {
    if (!change.endDate) return "終了日を入力してください";
    if (startDate && change.endDate < startDate) return "終了日が開始日より前です";
    return null;
  }
  if (!change.startDate) return "開始日を入力してください";
  if (endDate && change.startDate > endDate) return "開始日が終了日より後です";
  return null;
}

/**
 * 読んだ Condition に一括操作をかけたもの。フォーム値から組み直す buildCondition は使わない
 * (フォームに無い項目が落ちるため)。meta.versionId は残すので、postBundle で楽観ロックが効く。
 */
export function applyBulkConditionChange(
  condition: fhir4.Condition,
  change: BulkConditionChange,
): fhir4.Condition {
  if (change.kind === "onset") return { ...condition, onsetDateTime: change.startDate };
  return {
    ...condition,
    clinicalStatus: {
      coding: [
        {
          system: CLINICAL_STATUS_SYSTEM,
          code: change.outcome,
          display: outcomeDisplay(change.outcome),
        },
      ],
    },
    abatementDateTime: change.endDate,
  };
}

/**
 * オーダーセットに保存した病名 → 画面に出すフォーム値(DO と同じ正規化)。
 * 保存値は開始日・転帰・関連を持たないので、開始日を当日・転帰を継続で埋める。
 */
export function buildDoConditionForm(values: ConditionFormValues): ConditionFormValues {
  return {
    ...values,
    teeth: [],
    startDate: today(),
    endDate: "",
    outcome: "active",
    mainDiagnosis: false,
    parentId: "",
    succeededByIds: [],
  };
}

/**
 * フォーム値と同じ病名で継続中の既存 Condition。オーダーセットの適用で、既に付いている
 * 病名を二重に登録しないために使う。「同じ病名」は接頭語+病名+接尾語の表示名
 * (code.text)と歯の部位の完全一致(修飾語違い・「の疑い」付き・歯違いは別の病名)。区分は問わない。
 */
export function findActiveSameCondition(
  values: ConditionFormValues,
  conditions: fhir4.Condition[],
): fhir4.Condition | undefined {
  const name = conditionDisplayName(values);
  if (!name) return undefined;
  const teeth = sortToothCodes(values.teeth ?? []);
  return conditions.find((c) => {
    if (!isActiveCondition(c)) return false;
    const summary = summarizeCondition(c);
    return summary.name === name && sameTeeth(summary.teeth, teeth);
  });
}

/**
 * 病名 1 件の新規登録を transaction Bundle にしたもの。オーダーセットの適用が他種別の
 * Bundle と 1 本にまとめて POST する(病名タブからの単独登録は createResource のまま)。
 */
export function buildConditionBundle(
  values: ConditionFormValues,
  patientId: string,
  problemNumber?: number,
): fhir4.Bundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: [
      {
        fullUrl: `urn:uuid:${crypto.randomUUID()}`,
        resource: buildCondition(values, patientId, undefined, problemNumber),
        request: { method: "POST", url: "Condition" },
      },
    ],
  };
}

// ---- 一覧・詳細表示のための parse ----

export interface ConditionSummary {
  id: string;
  name: string;
  /** 歯の部位(歯種コード、歯式の並び)。 */
  teeth: string[];
  startDate: string;
  endDate: string;
  outcomeDisplay: string;
  category: ConditionCategory;
  problemNumber?: number;
  /** 主病名(保険病名のみ)。 */
  main: boolean;
}

export function summarizeCondition(condition: fhir4.Condition): ConditionSummary {
  return {
    id: condition.id ?? "",
    name: condition.code?.text ?? codingBySystem(condition.code?.coding, DISEASE_KEY_NUMBER_SYSTEM)?.display ?? "",
    teeth: conditionTeeth(condition),
    startDate: condition.onsetDateTime?.slice(0, 10) ?? "",
    endDate: condition.abatementDateTime?.slice(0, 10) ?? "",
    outcomeDisplay: outcomeDisplay(condition.clinicalStatus?.coding?.[0]?.code),
    category: conditionCategoryOf(condition),
    problemNumber: problemNumberOf(condition),
    main: isMainDiagnosis(condition),
  };
}

/** 病名の ICD-10 と名称(薬剤の病名禁忌の照合に使う)。ICD-10 を持たない病名は除く。 */
export function conditionDiagnoses(conditions: fhir4.Condition[]): { code: string; name: string }[] {
  return conditions.flatMap((condition) => {
    const code = codingBySystem(condition.code?.coding, ICD10_SYSTEM)?.code?.replace(".", "").toUpperCase();
    return code ? [{ code, name: summarizeCondition(condition).name || code }] : [];
  });
}

// ---- 編集フォームへの復元 ----
//
// FHIR リソースにはマスタの全項目(id, カナなど)は保存されていないため、フォーム上で
// 再選択されない限り、コード・名称など保存済みの項目のみを持つ簡易オブジェクトとして復元する。

function diseaseFromCode(code: fhir4.CodeableConcept | undefined): Disease | null {
  const keyNumber = codingBySystem(code?.coding, DISEASE_KEY_NUMBER_SYSTEM);
  if (!keyNumber) return null;
  return {
    id: 0,
    management_number: keyNumber.code ?? "",
    name: keyNumber.display ?? code?.text ?? "",
    name_kana: null,
    adoption_category: null,
    exchange_code: codingBySystem(code?.coding, DISEASE_EXCHANGE_SYSTEM)?.code ?? null,
    icd10_2013: codingBySystem(code?.coding, ICD10_SYSTEM)?.code ?? null,
    receipt_code: codingBySystem(code?.coding, DISEASE_RECEIPT_SYSTEM)?.code ?? null,
    single_use_prohibited_category: null,
  };
}

function modifiersFromExtensions(
  code: fhir4.CodeableConcept | undefined,
  extensionUrl: string,
): Modifier[] {
  return (code?.extension ?? [])
    .filter((ext) => ext.url === extensionUrl)
    .map((ext) => {
      const concept = ext.valueCodeableConcept;
      const keyNumber = codingBySystem(concept?.coding, MODIFIER_KEY_NUMBER_SYSTEM);
      return {
        id: 0,
        management_number: keyNumber?.code ?? "",
        name: keyNumber?.display ?? concept?.text ?? "",
        name_kana: null,
        exchange_code: codingBySystem(concept?.coding, MODIFIER_EXCHANGE_SYSTEM)?.code ?? null,
        connection_position_category: null,
        modifier_category: null,
        receipt_code: codingBySystem(concept?.coding, MODIFIER_RECEIPT_SYSTEM)?.code ?? null,
      };
    });
}

/**
 * フリー入力の病名本体を code.text から取り出す。text は
 * 「接頭語 + 本体 + 接尾語」を連結したものなので、両端から修飾語の名称を剥がす
 * (conditionDisplayName の逆。前後一致を確かめてから外すので、想定外の text を
 *  壊すことはない)。
 */
function freeTextFromCode(
  code: fhir4.CodeableConcept | undefined,
  prefixModifiers: Modifier[],
  postfixModifiers: Modifier[],
): string {
  let text = code?.text ?? "";
  for (const modifier of prefixModifiers) {
    if (modifier.name && text.startsWith(modifier.name)) text = text.slice(modifier.name.length);
  }
  for (const modifier of [...postfixModifiers].reverse()) {
    if (modifier.name && text.endsWith(modifier.name)) {
      text = text.slice(0, text.length - modifier.name.length);
    }
  }
  return text;
}

export function parseConditionForm(condition: fhir4.Condition): ConditionFormValues {
  const clinicalStatus = condition.clinicalStatus?.coding?.[0]?.code;
  const outcome = OUTCOME_OPTIONS.some((o) => o.code === clinicalStatus)
    ? (clinicalStatus as OutcomeCode)
    : "active";

  const disease = diseaseFromCode(condition.code);
  const prefixModifiers = modifiersFromExtensions(condition.code, PREFIX_MODIFIER_EXT_URL);
  const postfixModifiers = modifiersFromExtensions(condition.code, POSTFIX_MODIFIER_EXT_URL);

  return {
    category: conditionCategoryOf(condition),
    // 病名コードが無ければフリー入力として復元する。
    diseaseMode: disease ? "master" : "free",
    disease,
    freeText: disease ? "" : freeTextFromCode(condition.code, prefixModifiers, postfixModifiers),
    prefixModifiers,
    postfixModifiers,
    teeth: conditionTeeth(condition),
    startDate: condition.onsetDateTime?.slice(0, 10) ?? "",
    endDate: condition.abatementDateTime?.slice(0, 10) ?? "",
    outcome,
    mainDiagnosis: isMainDiagnosis(condition),
    parentId: problemParentId(condition) ?? "",
    succeededByIds: problemSucceededByIds(condition),
  };
}
