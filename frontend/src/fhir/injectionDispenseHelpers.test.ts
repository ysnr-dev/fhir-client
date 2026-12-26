import { describe, expect, it } from "vitest";
import type { MedicineDoseConversionMap } from "./doseConversionHelpers";
import {
  buildInjectionDispenseBundle,
  defaultDispenseQuantity,
  dispenseLinesFromOrder,
  dispenseQuantityError,
} from "./injectionDispenseHelpers";
import { buildInjectionTaskUpdate, injectionDispenseComments } from "./injectionTaskHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";

const conversions = {
  packUnits: new Map([
    ["111", "瓶"],
    ["222", "キット"],
  ]),
  factors: new Map([
    ["111", new Map([["mg", 100]])],
    ["222", new Map([["単位", 300]])],
  ]),
} as unknown as MedicineDoseConversionMap;

function order(code: string, name: string, unit: string, dose: string, times: string[]) {
  const rp = rpValues([medicine(code, name, unit)], times);
  return savedInjection(
    injectionValues("2026-12-21", [{ ...rp, medicines: rp.medicines.map((m) => ({ ...m, dose })) }]),
  )[0];
}

describe("払出数量の既定", () => {
  it("瓶・管などは施用 1 回ごとに切り上げる", () => {
    expect(defaultDispenseQuantity(1.49, "瓶", 1)).toBe(2);
    expect(defaultDispenseQuantity(1.49, "瓶", 2)).toBe(4);
    expect(defaultDispenseQuantity(0.5, "袋", 3)).toBe(3);
    expect(defaultDispenseQuantity(2, "管", 2)).toBe(4);
  });

  it("量で出す単位は切り上げない", () => {
    expect(defaultDispenseQuantity(2.5, "ｍＬＶ", 2)).toBe(5);
    expect(defaultDispenseQuantity(0.1, "mL", 3)).toBe(0.3);
  });

  it("力価のオーダーを瓶の本数に直す", () => {
    const { mrs } = order("111", "オキサリプラチン", "mg", "148.75", ["10:00"]);
    const [line] = dispenseLinesFromOrder(mrs, conversions);
    expect([line.quantity, line.medicine.unit_name, line.reusable]).toEqual(["2", "瓶", false]);
  });
});

describe("使い回すインスリン", () => {
  const { order: sr, mrs } = order("222", "ノボラピッド", "単位", "4", ["08:00", "12:00", "18:00"]);
  const [line] = dispenseLinesFromOrder(mrs, conversions);

  it("既定を入れず、0 も受け付ける", () => {
    expect([line.quantity, line.reusable]).toEqual(["", true]);
    expect(dispenseQuantityError(line)).toContain("払出数量");
    expect(dispenseQuantityError({ ...line, quantity: "0" })).toBeNull();
    expect(dispenseQuantityError({ ...line, reusable: false, quantity: "0" })).toContain("払出数量");
  });

  it("0 の行は払出の記録を作らず、進捗だけを進める", () => {
    const types = (quantity: string) =>
      buildInjectionDispenseBundle([{ ...line, quantity }], sr, undefined, [], {
        practitionerId: "",
        practitionerName: "",
      }).entry?.map((entry) => entry.resource?.resourceType);
    expect(types("0")).toEqual(["Task"]);
    expect(types("1")).toEqual(["MedicationDispense", "Task"]);
  });
});

describe("払出コメント", () => {
  const { order: sr, mrs } = order("111", "オキサリプラチン", "mg", "100", ["10:00"]);
  const taskOf = (bundle: fhir4.Bundle) =>
    bundle.entry?.map((e) => e.resource).find((r): r is fhir4.Task => r?.resourceType === "Task");
  const performer = { practitionerId: "", practitionerName: "" };

  it("RP ごとに進捗の Task に残り、実施と実施取消では消えない", () => {
    const lines = dispenseLinesFromOrder(mrs, conversions);
    const task = taskOf(
      buildInjectionDispenseBundle(lines, sr, undefined, [], performer, new Map([[1, " 遮光 "], [2, " "]])),
    );
    expect([...injectionDispenseComments(task)]).toEqual([[1, "遮光"]]);
    const completed = buildInjectionTaskUpdate(task, sr, "completed");
    expect([...injectionDispenseComments(buildInjectionTaskUpdate(completed, sr, "requested"))]).toEqual([[1, "遮光"]]);
  });

  it("払出取消(受付済に戻す)で消え、払出をやり直すと入れ替わる", () => {
    const lines = dispenseLinesFromOrder(mrs, conversions);
    const task = taskOf(buildInjectionDispenseBundle(lines, sr, undefined, [], performer, new Map([[1, "遮光"]])));
    expect(buildInjectionTaskUpdate(task, sr, "accepted").output).toBeUndefined();
    const again = taskOf(buildInjectionDispenseBundle(lines, sr, task, [], performer, new Map([[1, "冷所"]])));
    expect(again?.output?.map((o) => o.valueString)).toEqual(["冷所"]);
  });
});
