// 施設が定義する初期値式の変数(マスタ /master/populate_variables)。
//
// 組み込みの % 変数(populateContext.ts)と同じ評価環境に %code の名前で載る。種類は 2 つ。
//   answer     … テンプレート(版を問わない)の確定済みの最新の回答から、項目(linkId)の値を取る
//   expression … 式(FHIRPath)の結果。組み込みの変数や、表示順が前の施設の変数を組み合わせる
// 組み込みと同じ名前の変数は載せない(標準テンプレートの式が読む値を変えない)。
import fhirpath from "fhirpath";
import fhirpathR4Model from "fhirpath/fhir-context/r4";
import { localDay } from "../lib/dates";

export const POPULATE_VARIABLE_KINDS = ["answer", "expression"] as const;
export type PopulateVariableKind = (typeof POPULATE_VARIABLE_KINDS)[number];
export const POPULATE_VARIABLE_KIND_LABELS: Record<PopulateVariableKind, string> = {
  answer: "テンプレートの回答",
  expression: "式",
};

/** 回答を探す範囲。encounter は記入を結び付ける受診・入院(分からなければ今の入院)。 */
export const POPULATE_VARIABLE_SCOPES = ["patient", "encounter"] as const;
export type PopulateVariableScope = (typeof POPULATE_VARIABLE_SCOPES)[number];
export const POPULATE_VARIABLE_SCOPE_LABELS: Record<PopulateVariableScope, string> = {
  patient: "全期間",
  encounter: "同じ受診・入院",
};

/** 回答から取り出す値。value は選択肢ならコード。 */
export const POPULATE_VARIABLE_ATTRS = ["value", "display", "authored"] as const;
export type PopulateVariableAttr = (typeof POPULATE_VARIABLE_ATTRS)[number];
export const POPULATE_VARIABLE_ATTR_LABELS: Record<PopulateVariableAttr, string> = {
  value: "値",
  display: "表示名",
  authored: "記入日",
};

export interface PopulateVariable {
  id: number;
  /** 式から参照する名前(% なし)。 */
  code: string;
  name: string;
  enabled: boolean;
  display_order: number | null;
  kind: PopulateVariableKind;
  /** 回答を読むテンプレートの url(版なし。どの版の回答も対象)。 */
  questionnaire_url: string | null;
  link_id: string | null;
  scope: PopulateVariableScope | null;
  attr: PopulateVariableAttr | null;
  expression: string | null;
  description: string | null;
}

/** 変数の元データ。responses は answerTargetKey ごとの最新の回答(無ければ null、読んでいなければキーが無い)。 */
export interface CustomVariableSources {
  variables: readonly PopulateVariable[];
  responses: Readonly<Record<string, fhir4.QuestionnaireResponse | null>>;
}

export const CUSTOM_VARIABLE_GROUP = "施設の変数";

export const POPULATE_VARIABLE_CODE_PATTERN = "[a-z][A-Za-z0-9]*";

/** 変数一覧(変数選択モーダル)に足す行(populateContext.ts の PopulateExpressionOption と同じ形)。 */
export function customVariableOptions(variables: readonly PopulateVariable[]) {
  return variables.map((variable) => ({
    group: CUSTOM_VARIABLE_GROUP,
    variable: variable.code,
    label: variable.name,
    expression: `%${variable.code}`,
    description: variable.description ?? defaultDescription(variable),
    sample: "",
  }));
}

function defaultDescription(variable: PopulateVariable): string {
  if (variable.kind === "expression") return variable.expression ?? "";
  const scope = POPULATE_VARIABLE_SCOPE_LABELS[variable.scope ?? "patient"];
  const attr = POPULATE_VARIABLE_ATTR_LABELS[variable.attr ?? "value"];
  return `${variable.questionnaire_url} の確定済みの最新の回答(${scope})から、項目 ${variable.link_id} の${attr}を入れます。`;
}

function references(expression: string, code: string): boolean {
  return new RegExp(`%${code}(?![A-Za-z0-9_])`).test(expression);
}

/**
 * 式が参照する施設の変数(式の変数を通した間接の参照も含む)。
 * 式の変数は中の式も読み込みの判定に要るので、expressions に式を足したものを返す。
 */
export function resolveCustomReferences(
  expressions: readonly (string | undefined)[],
  variables: readonly PopulateVariable[],
): { expressions: readonly (string | undefined)[]; referenced: PopulateVariable[] } {
  const referenced = new Set<PopulateVariable>();
  const pending = expressions.filter((expression): expression is string => Boolean(expression));
  const added: string[] = [];
  while (pending.length > 0) {
    const expression = pending.pop() as string;
    for (const variable of variables) {
      if (referenced.has(variable) || !references(expression, variable.code)) continue;
      referenced.add(variable);
      if (variable.kind === "expression" && variable.expression) {
        pending.push(variable.expression);
        added.push(variable.expression);
      }
    }
  }
  return {
    expressions: added.length > 0 ? [...expressions, ...added] : expressions,
    referenced: variables.filter((variable) => referenced.has(variable)),
  };
}

/** 回答の読み込みの単位(テンプレートと範囲)。同じ単位の変数は 1 回の検索を分け合う。 */
export function answerTargetKey(variable: Pick<PopulateVariable, "questionnaire_url" | "scope">): string {
  return `${variable.scope ?? "patient"} ${variable.questionnaire_url ?? ""}`;
}

type AnswerValue = string | number | boolean;

function answerValueOf(answer: fhir4.QuestionnaireResponseItemAnswer, attr: PopulateVariableAttr): AnswerValue | undefined {
  if (attr === "display" && answer.valueCoding) return answer.valueCoding.display ?? answer.valueCoding.code;
  const value =
    answer.valueCoding?.code ??
    answer.valueString ??
    answer.valueDate ??
    answer.valueDateTime ??
    answer.valueTime ??
    answer.valueInteger ??
    answer.valueDecimal ??
    answer.valueBoolean ??
    answer.valueQuantity?.value;
  return value === "" ? undefined : value;
}

/** 回答の項目(linkId)の値。複数回答・繰り返しの項目はすべての値を並べる。 */
export function answerValues(
  response: fhir4.QuestionnaireResponse | null | undefined,
  linkId: string,
  attr: PopulateVariableAttr,
): AnswerValue[] {
  if (!response) return [];
  const values: AnswerValue[] = [];
  const walk = (items: fhir4.QuestionnaireResponseItem[] | undefined) => {
    for (const item of items ?? []) {
      if (item.linkId === linkId) {
        for (const answer of item.answer ?? []) {
          const value = answerValueOf(answer, attr);
          if (value !== undefined) values.push(value);
        }
      }
      walk(item.item);
      for (const answer of item.answer ?? []) walk(answer.item);
    }
  };
  walk(response.item);
  if (attr !== "authored") return values;
  return values.length > 0 && response.authored ? [localDay(response.authored)] : [];
}

/**
 * 評価環境に施設の変数を足す。値はどれも配列(無ければ空)で、有効な変数の名前は必ず置く
 * (環境に無い変数を参照すると FHIRPath が例外を投げる)。式の誤りは空にする。
 */
export function withCustomVariables(
  patient: fhir4.Patient,
  context: Record<string, unknown>,
  sources: CustomVariableSources | undefined,
): Record<string, unknown> {
  if (!sources || sources.variables.length === 0) return context;
  const env = { ...context };
  for (const variable of sources.variables) {
    if (variable.code in context) continue;
    env[variable.code] = customVariableValue(patient, env, variable, sources.responses);
  }
  return env;
}

function customVariableValue(
  patient: fhir4.Patient,
  env: Record<string, unknown>,
  variable: PopulateVariable,
  responses: CustomVariableSources["responses"],
): unknown[] {
  if (variable.kind === "answer") {
    return answerValues(responses[answerTargetKey(variable)], variable.link_id ?? "", variable.attr ?? "value");
  }
  try {
    return fhirpath.evaluate(patient, variable.expression ?? "", env, fhirpathR4Model) as unknown[];
  } catch {
    return [];
  }
}

/** 式を患者の文脈で評価した結果(マスタ画面の試行)。 */
export function evaluateCustomExpression(
  patient: fhir4.Patient,
  expression: string,
  env: Record<string, unknown>,
): { values: unknown[]; error?: string } {
  try {
    return { values: fhirpath.evaluate(patient, expression, env, fhirpathR4Model) as unknown[] };
  } catch (error) {
    return { values: [], error: error instanceof Error ? error.message : String(error) };
  }
}
