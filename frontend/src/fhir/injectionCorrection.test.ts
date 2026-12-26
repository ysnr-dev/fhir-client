import { describe, expect, it } from "vitest";
import {
  buildInjectionPerformBundle,
  buildInjectionPerformCancelEntries,
  buildInjectionPerformCorrectionBundle,
  emptyInjectionPerformForm,
  injectionCorrectionConflict,
  injectionPerformFormOf,
  injectionPerformsByOrderId,
  injectionPerformSlotLabel,
  ownGlucoseObservation,
  recordedScaleMeasurement,
  type InjectionPerformFormValues,
  type InsulinPerformContext,
} from "./injectionPerformHelpers";
import { buildInjectionTaskUpdate } from "./injectionTaskHelpers";
import { INJECTION_VERIFICATION_EXT_URL } from "./injectionVerificationHelpers";
import { injectionValues, medicine, rpValues, savedInjection } from "./injectionTestSupport";

const DAY = "2026-12-21";

/** RP1(生食 + ビタミン)が 10 時、RP2(セファゾリン)が 10 時と 18 時。 */
const { order, mrs } = savedInjection(
  injectionValues(DAY, [
    rpValues([medicine("1", "生理食塩液", "袋"), medicine("2", "ビタミン", "管")], ["10:00"]),
    rpValues([medicine("3", "セファゾリン", "瓶")], ["10:00", "18:00"]),
  ]),
)[0];

const performer = { performerId: "nurse", performerName: "看護 花子" };

/** 登録の Bundle を保存後の実施記録にする。 */
function saved(id: string, values: InjectionPerformFormValues, insulin?: InsulinPerformContext) {
  const resources = (buildInjectionPerformBundle(values, order, mrs, undefined, [], insulin).entry ?? []).map(
    (entry) => entry.resource as fhir4.FhirResource,
  );
  const hub = { ...(resources[0] as fhir4.Procedure), id, meta: { versionId: "1" } };
  const administrations = resources
    .filter((r): r is fhir4.MedicationAdministration => r.resourceType === "MedicationAdministration")
    .map((a, i) => ({ ...a, id: `${id}-${i + 1}`, meta: { versionId: "1" }, partOf: [{ reference: `Procedure/${id}` }] }));
  return injectionPerformsByOrderId([hub], administrations).get(order.id ?? "")![0];
}

const open = (at: string, plannedTime?: string) => ({
  ...emptyInjectionPerformForm(order, mrs, [], { startedAt: `${DAY}T${at}`, plannedTime }),
  ...performer,
});
const morning = saved("p1", {
  ...open("10:05"),
  verification: { status: "verified", patientMatched: true, performerFromLogin: true, rpNumbers: [1, 2], at: "" },
});
const evening = saved("p2", open("18:10", "18:00"));
const completed: fhir4.Task = { ...buildInjectionTaskUpdate(undefined, order, "completed"), id: "t" };

const requests = (entries: fhir4.BundleEntry[] | undefined) =>
  (entries ?? []).map((entry) => `${entry.request?.method} ${entry.request?.url}`);
const correct = (values: InjectionPerformFormValues, performs = [morning, evening], task: fhir4.Task | undefined = completed) =>
  buildInjectionPerformCorrectionBundle(values, order, mrs, task, performs, performs[0]);

describe("実施記録の訂正", () => {
  const form = injectionPerformFormOf(morning, mrs, [morning, evening]);

  it("記録の内容から始める", () => {
    expect(form.startedAt).toBe(`${DAY}T10:05`);
    expect(form.slots).toEqual({ 1: "at:10:00", 2: "at:10:00" });
    expect(form.medicines.map((m) => [m.name, m.dose, m.skipped, m.administrationId])).toEqual([
      ["生理食塩液", "1", false, "p1-1"],
      ["ビタミン", "1", false, "p1-2"],
      ["セファゾリン", "1", false, "p1-3"],
    ]);
    expect(injectionPerformFormOf(evening, mrs, [morning, evening]).slots).toEqual({ 1: "none", 2: "at:18:00" });
    expect(injectionPerformSlotLabel(evening)).toBe("RP2 18:00");
  });

  it("量だけを直すと、同じ記録を書き換え、実施済のままにする", () => {
    const medicines = form.medicines.map((m) => (m.name === "生理食塩液" ? { ...m, dose: "0.5" } : m));
    const { entry } = correct({ ...form, medicines });
    expect(requests(entry)).toEqual([
      "PUT Procedure/p1",
      "PUT MedicationAdministration/p1-1",
      "PUT MedicationAdministration/p1-2",
      "PUT MedicationAdministration/p1-3",
    ]);
    const hub = entry?.[0].resource as fhir4.Procedure;
    const saline = entry?.[1].resource as fhir4.MedicationAdministration;
    expect(saline.dosage?.dose?.value).toBe(0.5);
    expect(saline.meta?.versionId).toBe("1");
    // 施用した人と照合の結果は元のまま。
    expect(hub.performer?.[0].actor.display).toBe("看護 花子");
    expect(hub.extension?.some((e) => e.url === INJECTION_VERIFICATION_EXT_URL)).toBe(true);
  });

  it("施用から外した薬の記録は消し、足した薬は新しく作る", () => {
    const [saline, vitamin, cefazolin] = form.medicines;
    const added = { ...saline, administrationId: undefined, medicationRequestId: "", code: "9", name: "KCL", added: true };
    const { entry } = correct({ ...form, medicines: [saline, { ...vitamin, skipped: true }, added, cefazolin] });
    expect(requests(entry)).toEqual([
      "PUT Procedure/p1",
      "PUT MedicationAdministration/p1-1",
      "POST MedicationAdministration",
      "PUT MedicationAdministration/p1-3",
      "DELETE MedicationAdministration/p1-2",
    ]);
  });

  it("実施せず に直すと、薬の記録を消して依頼済に戻す", () => {
    const { entry } = correct({ ...form, outcome: "not-done", reason: "患者拒否" });
    expect(requests(entry)).toEqual([
      "PUT Procedure/p1",
      "DELETE MedicationAdministration/p1-1",
      "DELETE MedicationAdministration/p1-2",
      "DELETE MedicationAdministration/p1-3",
      "PUT Task/t",
    ]);
    expect((entry?.[4].resource as fhir4.Task | undefined)?.status).toBe("requested");
  });

  it("実施せず を 実施 に直して枠が埋まれば、実施済にする", () => {
    const notDone = saved("p3", { ...open("10:05"), outcome: "not-done", reason: "不在" });
    const values = injectionPerformFormOf(notDone, mrs, [notDone, evening]);
    expect(values.medicines.every((m) => !m.skipped)).toBe(true);
    const { entry } = correct({ ...values, outcome: "completed" }, [notDone, evening], { ...completed, status: "in-progress" });
    expect((entry?.[entry.length - 1].resource as fhir4.Task | undefined)?.status).toBe("completed");
    // 中止した注射は中止のまま。
    const cancelled = correct({ ...values, outcome: "completed" }, [notDone, evening], { ...completed, status: "cancelled" });
    expect(requests(cancelled.entry)).not.toContain("PUT Task/t");
  });

  it("枠が揃っていない実施済の日は、コメントを直しても動かさない", () => {
    expect(requests(correct({ ...form, comment: "追記" }, [morning]).entry)).not.toContain("PUT Task/t");
  });

  it("実施で足した薬も戻す", () => {
    const base = open("10:05");
    const extra = { ...base.medicines[0], medicationRequestId: "", code: "9", name: "KCL", dose: "2", unit: "管", added: true };
    const perform = saved("p4", { ...base, medicines: [...base.medicines, extra] });
    const line = injectionPerformFormOf(perform, mrs, [perform]).medicines.find((m) => m.added);
    expect([line?.name, line?.dose, line?.unit, line?.code, line?.rpNumber]).toEqual(["KCL", "2", "管", "9", 1]);
  });

  it("ほかで訂正・取消されていれば止める", () => {
    const opened = [morning, evening];
    const changed = { ...morning, hub: { ...morning.hub, meta: { versionId: "2" } } };
    expect(injectionCorrectionConflict(morning, opened, opened)).toBeNull();
    expect(injectionCorrectionConflict(morning, opened, [changed, evening])).toContain("訂正されています");
    expect(injectionCorrectionConflict(morning, opened, [evening])).toContain("取り消されています");
    expect(injectionCorrectionConflict(morning, opened, [morning])).toContain("登録・取消されています");
  });
});

describe("実施記録の取消", () => {
  it("選んだ記録だけを消し、枠が空けば依頼済に戻す", () => {
    expect(requests(buildInjectionPerformCancelEntries(order, mrs, completed, [morning, evening], ["p2"]))).toEqual([
      "DELETE MedicationAdministration/p2-1",
      "DELETE Procedure/p2",
      "PUT Task/t",
    ]);
  });

  it("枠を埋めていない記録を消しても、進捗は動かさない", () => {
    const extra = saved("p5", { ...open("20:00"), slots: { 1: "none", 2: "extra" } });
    const entries = buildInjectionPerformCancelEntries(order, mrs, completed, [morning, evening, extra], ["p5"]);
    expect(requests(entries)).not.toContain("PUT Task/t");
  });
});

describe("スケールのインスリンの訂正", () => {
  const row = { low: "", high: "", condition: "", dose: "", note: "" };
  const insulin = rpValues([medicine("111", "ノボラピッド", "単位")], ["08:00"]);
  const scaleOrder = savedInjection(
    injectionValues(DAY, [
      {
        ...insulin,
        medicines: insulin.medicines.map((m) => ({
          ...m,
          dose: "",
          insulinScale: {
            kind: "glucose" as const,
            rows: [
              { ...row, low: "151", high: "200", dose: "2" },
              { ...row, low: "201", dose: "4" },
            ],
          },
        })),
      },
    ]),
  )[0];

  const base = emptyInjectionPerformForm(scaleOrder.order, scaleOrder.mrs, [], { startedAt: `${DAY}T08:00` });
  const entries =
    buildInjectionPerformBundle(
      { ...base, ...performer, medicines: base.medicines.map((m) => ({ ...m, dose: "3", doseReason: "食欲低下" })) },
      scaleOrder.order,
      scaleOrder.mrs,
      undefined,
      [],
      { glucose: { value: 180 }, meal: null },
    ).entry ?? [];
  const resourceOf = <T extends fhir4.FhirResource>(type: T["resourceType"]) =>
    entries.map((entry) => entry.resource as fhir4.FhirResource).find((r) => r.resourceType === type) as T;
  const glucose = { ...resourceOf<fhir4.Observation>("Observation"), id: "bs" };
  const perform = injectionPerformsByOrderId(
    [{ ...resourceOf<fhir4.Procedure>("Procedure"), id: "p1" }],
    [
      {
        ...resourceOf<fhir4.MedicationAdministration>("MedicationAdministration"),
        id: "a1",
        partOf: [{ reference: "Procedure/p1" }],
        supportingInformation: [{ reference: "Observation/bs" }],
      },
    ],
  ).get(scaleOrder.order.id ?? "")![0];

  it("記録した量・理由と、使った血糖値を戻す", () => {
    const [line] = injectionPerformFormOf(perform, scaleOrder.mrs, [perform]).medicines;
    expect([line.dose, line.doseTouched, line.doseReason]).toEqual(["3", true, "食欲低下"]);
    expect(recordedScaleMeasurement(perform, [glucose], "glucose")?.value).toBe(180);
  });

  it("この実施入力で書いた血糖値は書き換え、看護指示の記録は書き換えない", () => {
    const own = ownGlucoseObservation(perform, [glucose]);
    expect(own?.id).toBe("bs");
    expect(ownGlucoseObservation(perform, [{ ...glucose, effectiveDateTime: `${DAY}T07:40:00+09:00` }])).toBeUndefined();

    const form = injectionPerformFormOf(perform, scaleOrder.mrs, [perform]);
    const correctWith = (value: number) =>
      buildInjectionPerformCorrectionBundle(form, scaleOrder.order, scaleOrder.mrs, undefined, [perform], perform, {
        glucose: { value, own },
        meal: null,
      }).entry ?? [];
    const changed = correctWith(280).find((entry) => entry.request?.url === "Observation/bs");
    expect((changed?.resource as fhir4.Observation | undefined)?.valueQuantity?.value).toBe(280);
    expect(requests(correctWith(180)).filter((request) => request.includes("Observation"))).toEqual([]);
  });
});
