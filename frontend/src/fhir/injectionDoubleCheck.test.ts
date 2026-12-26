import { describe, expect, it } from "vitest";
import { EMPTY_INGREDIENT_INDEX, buildIngredientIndex } from "./ingredientIndex";
import { doubleCheckSettingsOf, needsInjectionDoubleCheck } from "./injectionDoubleCheckHelpers";
import {
  buildInjectionPerformBundle,
  buildInjectionPerformCorrectionBundle,
  emptyInjectionPerformForm,
  injectionPerformFormOf,
  injectionPerformsByOrderId,
} from "./injectionPerformHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";

describe("ダブルチェックの対象の薬", () => {
  const kcl = { yj_code: "3319402A1020" };
  const saline = { yj_code: "3311401A9110" };
  const off = { high_risk: false, medicines: [] };

  it("ハイリスク薬すべて、または個別のコードで当てる", () => {
    const needs = (drug: { yj_code?: string; yakka_code?: string }, settings: typeof off) =>
      needsInjectionDoubleCheck(drug, settings, EMPTY_INGREDIENT_INDEX);
    expect(needs(kcl, off)).toBe(false);
    expect(needs(kcl, { ...off, high_risk: true })).toBe(true);
    expect(needs(saline, { ...off, high_risk: true })).toBe(false);
    const listed = { ...off, medicines: [{ code: "3311", name: "血液代用剤" }] } as never as typeof off;
    expect(needs(saline, listed)).toBe(true);
    expect(needs({ yakka_code: "3311401A9110" }, listed)).toBe(true);
    expect(needs({}, listed)).toBe(false);
  });

  it("成分の ID でも当てる", () => {
    const index = buildIngredientIndex([
      { code_prefix: "3319402", ingredient_id: 42, name: "potassium chloride", name_ja: null, atc_codes: "" } as never,
    ]);
    const settings = { high_risk: false, medicines: [{ code: "I42", name: "塩化カリウム" }] };
    expect(needsInjectionDoubleCheck(kcl, settings, index)).toBe(true);
    expect(needsInjectionDoubleCheck(saline, settings, index)).toBe(false);
  });

  it("設定の保存では空の行を落とし、表記をそろえる", () => {
    const rows = [
      { key: "a", code: " i42 ", name: "塩化カリウム" },
      { key: "b", code: "", name: "" },
      { key: "c", code: "G:opioids", name: "オピオイド" },
    ];
    expect(doubleCheckSettingsOf({ high_risk: true, medicines: rows })).toEqual({
      high_risk: true,
      medicines: [
        { code: "I42", name: "塩化カリウム" },
        { code: "G:opioids", name: "オピオイド" },
      ],
    });
  });
});

describe("確認者の記録", () => {
  const DAY = "2026-12-21";
  const { order, mrs } = savedInjection(
    injectionValues(DAY, [rpValues([medicine("1", "塩化カリウム", "管")], ["10:00"])]),
  )[0];
  const form = {
    ...emptyInjectionPerformForm(order, mrs, [], { startedAt: `${DAY}T10:05` }),
    performerId: "nurse",
    performerName: "看護 花子",
  };
  const saved = (values: typeof form) => {
    const [hub, ...rest] = (buildInjectionPerformBundle(values, order, mrs, undefined, []).entry ?? []).map(
      (entry) => entry.resource as fhir4.FhirResource,
    );
    const administrations = rest
      .filter((r): r is fhir4.MedicationAdministration => r.resourceType === "MedicationAdministration")
      .map((a) => ({ ...a, id: "a1", partOf: [{ reference: "Procedure/p1" }] }));
    return injectionPerformsByOrderId([{ ...(hub as fhir4.Procedure), id: "p1" }], administrations).get(order.id!)![0];
  };
  const confirmed = { ...form, confirmerId: "nurse2", confirmerName: "看護 次郎" };

  it("実施者と確認者を役割つきで残して読み戻す", () => {
    expect(saved(confirmed)).toMatchObject({ performerName: "看護 花子", confirmerName: "看護 次郎" });
    expect(saved(form)).toMatchObject({ performerName: "看護 花子", confirmerName: "" });
    // 医療従事者の紐づかないログインで登録した記録。確認者を実施者と読まない。
    expect(saved({ ...confirmed, performerId: "", performerName: "" })).toMatchObject({
      performerName: "",
      confirmerName: "看護 次郎",
    });
  });

  it("訂正しても実施者と確認者は残る", () => {
    const perform = saved(confirmed);
    const values = { ...injectionPerformFormOf(perform, mrs, [perform]), comment: "訂正" };
    const bundle = buildInjectionPerformCorrectionBundle(values, order, mrs, undefined, [perform], perform);
    expect((bundle.entry?.[0].resource as fhir4.Procedure).performer).toEqual(perform.hub.performer);
  });
});
