import { describe, expect, it } from "vitest";
import { buildInjectionCalendar, comparedAmountDiffers, injectionComparison } from "./injectionCalendarHelpers";
import { buildInjectionRows, type FlowsheetInjectionData } from "./flowsheetInjectionHelpers";
import {
  buildInjectionPerformBundle,
  emptyInjectionPerformForm,
  injectionPerformConflict,
  injectionPerformsByOrderId,
  performTimeWarnings,
  withMedicineGiven,
  withSlotChoices,
  type InjectionPerformFormValues,
} from "./injectionPerformHelpers";
import {
  allSlotsFilled,
  assignInjectionSlots,
  defaultSlotChoices,
  INJECTION_PERFORM_SLOT_EXT_URL,
} from "./injectionSlotHelpers";
import { buildInsulinWorklist } from "./insulinWorklistHelpers";
import type { NursingScheduleSettings } from "./nursingScheduleHelpers";
import { injectionWorksheetItems } from "./nursingWorksheetHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";

const DAY = "2026-12-21";

/** RP1 が 8・12・18 時、RP2 が 21 時のインスリン。 */
function insulinOrder() {
  return savedInjection(
    injectionValues(DAY, [
      rpValues([medicine("111", "ノボラピッド", "単位")], ["08:00", "12:00", "18:00"]),
      rpValues([medicine("222", "ランタス", "単位")], ["21:00"]),
    ]),
  )[0];
}

/** 1 件のオーダーに実施を重ねていく。登録した Bundle を保存後のリソースにして持つ。 */
function ward(day: { order: fhir4.ServiceRequest; mrs: fhir4.MedicationRequest[] }) {
  const data: FlowsheetInjectionData = {
    orders: [day.order],
    medicationRequests: day.mrs,
    tasks: [],
    procedures: [],
    administrations: [],
  };
  const performs = () =>
    injectionPerformsByOrderId(data.procedures, data.administrations).get(day.order.id ?? "") ?? [];
  const open = (at: string, plannedTime?: string) =>
    emptyInjectionPerformForm(day.order, day.mrs, performs(), { startedAt: at, plannedTime });
  const save = (values: InjectionPerformFormValues, options: { legacy?: boolean } = {}) => {
    const bundle = buildInjectionPerformBundle(values, day.order, day.mrs, data.tasks[0], performs());
    const hubId = `hub${data.procedures.length + 1}`;
    for (const entry of bundle.entry ?? []) {
      const resource = entry.resource as fhir4.FhirResource | undefined;
      if (resource?.resourceType === "Procedure") {
        const hub: fhir4.Procedure = { ...resource, id: hubId };
        if (options.legacy) delete hub.extension;
        data.procedures.push(hub);
      } else if (resource?.resourceType === "MedicationAdministration") {
        const id = `ma${data.administrations.length + 1}`;
        data.administrations.push({ ...resource, id, partOf: [{ reference: `Procedure/${hubId}` }] });
      } else if (resource?.resourceType === "Task") {
        data.tasks = [{ ...resource, id: "task1" }];
      }
    }
  };
  return { data, performs, open, save };
}

const worksheet = (data: FlowsheetInjectionData) =>
  injectionWorksheetItems(data).map((item) => `${item.time} ${item.title} ${item.done ? "済" : "未"}`);

describe("その日の枠と実施済の判定", () => {
  it("時刻の違う RP が残っているあいだは実施済にならない", () => {
    const w = ward(insulinOrder());
    for (const time of ["08:02", "12:03", "18:01"]) w.save(w.open(`${DAY}T${time}`));
    expect(w.data.tasks).toHaveLength(0);
    expect(worksheet(w.data)).toEqual([
      "08:00 ノボラピッド 済",
      "12:00 ノボラピッド 済",
      "18:00 ノボラピッド 済",
      "21:00 ランタス 未",
    ]);

    w.save(w.open(`${DAY}T21:05`));
    expect(w.data.tasks[0]?.status).toBe("completed");
  });

  it("飛ばした時刻は、後の時刻を実施しても未実施のまま残る", () => {
    const w = ward(insulinOrder());
    w.save(w.open(`${DAY}T12:03`));
    expect(worksheet(w.data).slice(0, 2)).toEqual(["08:00 ノボラピッド 未", "12:00 ノボラピッド 済"]);
    expect(
      buildInsulinWorklist({
        injections: { ...w.data, patients: [] },
        glucoseOrders: [],
        nursingPerformsByOrderId: new Map(),
        date: DAY,
        scheduleSettings: {} as NursingScheduleSettings,
        bedLabelOf: () => "",
      }).map((item) => [item.time, item.instruction, item.done]),
    ).toEqual([
      ["08:00", "ノボラピッド", false],
      ["12:00", "ノボラピッド", true],
      ["18:00", "ノボラピッド", false],
      ["21:00", "ランタス", false],
    ]);
  });

  it("実施せず は枠を埋めないが、入れ直せば埋まる", () => {
    const w = ward(insulinOrder());
    w.save({ ...w.open(`${DAY}T08:00`), outcome: "not-done", reason: "低血糖" });
    expect(assignInjectionSlots(w.data.medicationRequests, w.performs()).slots[0].perform?.counted).toBe(false);
    expect(worksheet(w.data)[0]).toBe("08:00 ノボラピッド 未");
    w.save(w.open(`${DAY}T08:30`, "08:00"));
    expect(worksheet(w.data)[0]).toBe("08:00 ノボラピッド 済");
  });

  it("開始時刻の無い RP は 1 枠として数える", () => {
    const [day] = savedInjection(
      injectionValues(DAY, [
        rpValues([medicine("1", "前投薬", "管")], []),
        rpValues([medicine("2", "本剤", "瓶")], []),
      ]),
    );
    const w = ward(day);
    w.save(withSlotChoices(w.open(`${DAY}T10:00`), { 2: "none" }));
    expect(w.data.tasks).toHaveLength(0);
    w.save(w.open(`${DAY}T11:00`));
    expect(w.data.tasks[0]?.status).toBe("completed");
  });

  it("予定外の施用は枠を埋めない", () => {
    const w = ward(insulinOrder());
    w.save(withSlotChoices(w.open(`${DAY}T10:00`), { 1: "extra" }));
    const { slots, extras } = assignInjectionSlots(w.data.medicationRequests, w.performs());
    expect(slots.every((slot) => !slot.perform)).toBe(true);
    expect(extras.map((extra) => extra.rpNumber)).toEqual([1]);
  });
});

describe("枠を持たない記録", () => {
  it("投与した薬剤の RP の、早い空き枠から当てる", () => {
    const w = ward(insulinOrder());
    for (const time of ["08:02", "12:03", "18:01"]) w.save(w.open(`${DAY}T${time}`), { legacy: true });
    const assignment = assignInjectionSlots(w.data.medicationRequests, w.performs());
    expect(assignment.slots.map((slot) => slot.perform?.id)).toEqual(["hub1", "hub2", "hub3", undefined]);
    expect(allSlotsFilled(assignment)).toBe(false);
  });

  it("指す薬剤が無くなっていれば、すべての RP の記録として扱う", () => {
    const w = ward(insulinOrder());
    w.save(w.open(`${DAY}T08:02`), { legacy: true });
    for (const a of w.data.administrations) a.request = { reference: "MedicationRequest/gone" };
    const { slots } = assignInjectionSlots(w.data.medicationRequests, w.performs());
    expect(slots.map((slot) => slot.perform?.id)).toEqual(["hub1", undefined, undefined, "hub1"]);
  });
});

describe("実施入力の初期値", () => {
  it("開始時刻にいちばん近い枠の RP だけを施用にする", () => {
    const w = ward(insulinOrder());
    const values = w.open(`${DAY}T20:50`);
    expect(values.slots).toEqual({ 1: "none", 2: "at:21:00" });
    expect(values.medicines.map((m) => m.skipped)).toEqual([true, false]);
  });

  it("一覧で押した行の時刻があれば、その枠を選ぶ", () => {
    expect(ward(insulinOrder()).open(`${DAY}T12:10`, "08:00").slots).toEqual({ 1: "at:08:00", 2: "none" });
  });

  it("済んだ枠は選ばず、すべて済んでいれば予定外にする", () => {
    const [day] = savedInjection(
      injectionValues(DAY, [rpValues([medicine("1", "セファゾリン", "瓶")], ["10:00", "22:00"])]),
    );
    const w = ward(day);
    w.save(w.open(`${DAY}T10:05`));
    expect(w.open(`${DAY}T10:30`).slots).toEqual({ 1: "at:22:00" });
    w.save(w.open(`${DAY}T22:05`));
    expect(defaultSlotChoices(assignInjectionSlots(day.mrs, w.performs()), DAY, `${DAY}T22:10`)).toEqual({ 1: "extra" });
  });

  it("薬剤の施用と RP の枠を揃える", () => {
    const values = ward(insulinOrder()).open(`${DAY}T08:00`);
    const added = withMedicineGiven(values, 1, true, "at:21:00");
    expect(added.slots).toEqual({ 1: "at:08:00", 2: "at:21:00" });
    expect(withMedicineGiven(added, 0, false, "none").slots[1]).toBe("none");
  });
});

describe("表示", () => {
  it("カレンダーと経過表は、実施をその RP の行にだけ出す", () => {
    const w = ward(insulinOrder());
    for (const time of ["08:02", "12:03", "18:01"]) w.save(w.open(`${DAY}T${time}`));
    const cells = buildInjectionCalendar(w.data, [DAY]).map((row) => row.cells.get(DAY)?.[0]);
    expect(cells[0]?.slots.map((s) => s.status)).toEqual(["completed", "completed", "completed"]);
    expect(cells[1]?.slots.map((s) => [s.time, s.status])).toEqual([["21:00", "requested"]]);
    expect(cells.map((cell) => [cell?.status, cell?.doseDiffers])).toEqual([
      ["partial", false],
      ["partial", false],
    ]);
    const lantus = buildInjectionRows(w.data).find((row) => row.label === "ランタス");
    expect(lantus?.marks.map((mark) => mark.kind)).toEqual(["planned"]);
    const comparison = injectionComparison(w.data.medicationRequests, w.data.procedures, w.data.administrations);
    expect(comparison.rps.map((rp) => rp.performs.length)).toEqual([3, 0]);
  });

  it("実施済でも空いている枠があれば依頼の記号で残す", () => {
    const w = ward(insulinOrder());
    w.save(w.open(`${DAY}T08:02`), { legacy: true });
    w.data.tasks = [
      {
        resourceType: "Task",
        id: "t",
        status: "completed",
        intent: "order",
        code: { coding: [{ system: "http://fhir-client.local/CodeSystem/task-code", code: "injection" }] },
        focus: { reference: `ServiceRequest/${w.data.orders[0].id}` },
      },
    ];
    const cells = buildInjectionCalendar(w.data, [DAY]).map((row) => row.cells.get(DAY)?.[0]);
    expect(cells[1]?.slots.map((s) => s.status)).toEqual(["requested"]);
    expect(cells[1]?.status).toBe("partial");
  });
});

describe("実施量の違いの印", () => {
  const rp = { rpNumber: 1, performs: [{ kind: "completed" }, { kind: "notDone" }] } as never;
  const line = (ordered: string, performed: string[], scaled = false) => ({ name: "A", ordered, performed, scaled }) as never;

  it("完了した実施で、指示と量が違うものに付ける", () => {
    expect(comparedAmountDiffers(rp, line("1瓶", ["1瓶", ""]), 0)).toBe(false);
    expect(comparedAmountDiffers(rp, line("1瓶", ["2瓶", ""]), 0)).toBe(true);
    expect(comparedAmountDiffers(rp, line("1瓶", ["1瓶", ""]), 1)).toBe(false);
  });

  it("スケールのインスリンは、量が決まっていれば付けない", () => {
    expect(comparedAmountDiffers(rp, line("スケール", ["2単位", ""], true), 0)).toBe(false);
    expect(comparedAmountDiffers(rp, line("スケール", ["", ""], true), 0)).toBe(true);
  });
});

describe("登録の前の確認", () => {
  it("ハブに枠の拡張を付ける", () => {
    const w = ward(insulinOrder());
    w.save(w.open(`${DAY}T08:02`));
    expect(w.data.procedures[0].extension).toEqual([
      {
        url: INJECTION_PERFORM_SLOT_EXT_URL,
        extension: [
          { url: "rp", valueString: "1" },
          { url: "time", valueTime: "08:00:00" },
        ],
      },
    ]);
  });

  it("注射日と違う日・未来の時刻を知らせる", () => {
    const now = `${DAY}T12:00`;
    expect(performTimeWarnings(DAY, { outcome: "completed", startedAt: `${DAY}T11:50`, endedAt: "" }, now)).toEqual([]);
    expect(performTimeWarnings("2026-12-22", { outcome: "completed", startedAt: `${DAY}T11:50`, endedAt: "" }, now)).toHaveLength(1);
    expect(performTimeWarnings(DAY, { outcome: "completed", startedAt: `${DAY}T12:01`, endedAt: `${DAY}T13:00` }, now)).toHaveLength(2);
  });

  it("開いたあとに中止・変更・ほかの実施があれば止める", () => {
    const { order } = insulinOrder();
    const opened = { order, performIds: ["a"] };
    const latest = { order, task: undefined, performIds: ["a"] };
    expect(injectionPerformConflict(opened, latest)).toBeNull();
    expect(injectionPerformConflict(opened, { ...latest, order: undefined })).toContain("削除");
    expect(injectionPerformConflict(opened, { ...latest, order: { ...order, status: "revoked" } })).toContain("中止");
    const changed = { ...order, meta: { versionId: "9" } };
    expect(injectionPerformConflict(opened, { ...latest, order: changed })).toContain("変更");
    expect(injectionPerformConflict(opened, { ...latest, performIds: ["a", "b"] })).toContain("実施記録");
  });
});
