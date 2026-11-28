// テンプレート・様式の初期値式から読む口腔機能の検査(%oralFunction)。
//
// 標準テンプレート「口腔機能の検査」(ORAL_FUNC_01)は回答から Observation を生成する。その最新の 1 回分
// (同じ回答から作られた Observation)の検査値と、口腔機能低下症の下位症状ごとの判定を持つ。
// しきい値はテンプレートの該当項目数の計算式と同じ(docs/report-mappings/oral-function-01.md)。

/** 口腔機能の検査の項目コードの system(テンプレートの Questionnaire.item.code)。 */
export const ORAL_FUNCTION_ITEM_SYSTEM = "http://fhir-client.local/CodeSystem/observation-item";

const CODES = {
  tci: "DENT-TCI",
  moisture: "DENT-MUCOSAL-MOISTURE",
  biteForce: "DENT-BITE-FORCE",
  remainingTeeth: "DENT-REMAINING-TEETH",
  odkPa: "DENT-ODK-PA",
  odkTa: "DENT-ODK-TA",
  odkKa: "DENT-ODK-KA",
  tonguePressure: "DENT-TONGUE-PRESSURE",
  glucose: "DENT-GLUCOSE-ELUTION",
  eat10: "DENT-EAT10",
  hypoCount: "DENT-ORAL-HYPO-COUNT",
} as const;
type OralFunctionKey = keyof typeof CODES;

/** 検索に載せる項目コード(system|code のカンマ区切りにする)。 */
export const ORAL_FUNCTION_CODES = Object.values(CODES);

/** 元データを読む必要がある変数名(% なし)。 */
export const ORAL_FUNCTION_POPULATE_VARIABLES = ["oralFunction"] as const;

/** 下位症状ごとの低下の判定。測っていない項目は undefined(式では空になる)。 */
export interface OralFunctionLow {
  hygiene?: boolean;
  dryness?: boolean;
  bite?: boolean;
  lip?: boolean;
  tongueTip?: boolean;
  tongueBack?: boolean;
  tonguePressure?: boolean;
  mastication?: boolean;
  swallowing?: boolean;
}

export type OralFunctionPopulateValue = Partial<Record<OralFunctionKey, number>> & {
  /** 検査日(YYYY-MM-DD)。 */
  date: string;
  low: OralFunctionLow;
};

function below(value: number | undefined, threshold: number): boolean | undefined {
  return value === undefined ? undefined : value < threshold;
}

function atLeast(value: number | undefined, threshold: number): boolean | undefined {
  return value === undefined ? undefined : value >= threshold;
}

/**
 * 最新の検査 1 回分の値。observations は新しい順(Observation?code=…&_sort=-date)。
 * 最新の Observation と同じ回答(derivedFrom)から作られたものだけを使い、前の回の値は混ぜない。
 */
export function oralFunctionPopulateValue(observations: fhir4.Observation[]): OralFunctionPopulateValue | undefined {
  const latest = observations[0];
  if (!latest) return undefined;
  const source = latest.derivedFrom?.[0]?.reference;
  const sameExam = observations.filter((o) =>
    source ? o.derivedFrom?.[0]?.reference === source : o.effectiveDateTime === latest.effectiveDateTime,
  );
  const values: Partial<Record<OralFunctionKey, number>> = {};
  for (const [key, code] of Object.entries(CODES) as [OralFunctionKey, string][]) {
    const observation = sameExam.find((o) =>
      o.code?.coding?.some((c) => c.system === ORAL_FUNCTION_ITEM_SYSTEM && c.code === code),
    );
    const value = observation?.valueQuantity?.value ?? observation?.valueInteger;
    if (typeof value === "number") values[key] = value;
  }
  const { tci, moisture, biteForce, remainingTeeth, odkPa, odkTa, odkKa, tonguePressure, glucose, eat10 } = values;
  const bite =
    biteForce === undefined && remainingTeeth === undefined
      ? undefined
      : (below(biteForce, 500) ?? false) || (below(remainingTeeth, 20) ?? false);
  return {
    ...values,
    date: (latest.effectiveDateTime ?? "").slice(0, 10),
    low: {
      hygiene: atLeast(tci, 50),
      dryness: below(moisture, 27),
      bite,
      lip: below(odkPa, 6),
      tongueTip: below(odkTa, 6),
      tongueBack: below(odkKa, 6),
      tonguePressure: below(tonguePressure, 30),
      mastication: below(glucose, 100),
      swallowing: atLeast(eat10, 3),
    },
  };
}
