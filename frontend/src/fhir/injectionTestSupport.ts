import type { Medicine } from "../api/masterClient";
import {
  buildInjectionBundle,
  emptyInjectionForm,
  emptyInjectionRp,
  type InjectionFormValues,
  type InjectionRpValues,
} from "./injectionHelpers";
import type { OrderContext } from "../orderContext";

// 注射のテストで使う、フォームの値と保存済みのオーダー。

export const NO_REQUESTER: OrderContext = {
  departmentId: "",
  departmentName: "",
  practitionerId: "",
  practitionerName: "",
};

export function medicine(code: string, name: string, unit: string): Medicine {
  return { medicine_code: code, name, unit_name: unit, yj_code: null } as Medicine;
}

/** ワンショットの RP。薬剤の量は 1。 */
export function rpValues(medicines: Medicine[], times: string[]): InjectionRpValues {
  return {
    ...emptyInjectionRp,
    usageType: "one-shot",
    routeCode: "SC",
    methodCode: "32",
    times: times.map((start) => ({ start, end: "" })),
    medicines: medicines.map((m) => ({ medicine: m, dose: "1", comment: "" })),
  };
}

export function injectionValues(startDate: string, rps: InjectionRpValues[], endDate = startDate): InjectionFormValues {
  return { ...emptyInjectionForm(null, "inpatient"), category: "regular", startDate, endDate, rps };
}

/** 登録の Bundle に id と版を振って、保存した後の日ごとのオーダーにする。 */
export function savedInjection(
  values: InjectionFormValues,
): { order: fhir4.ServiceRequest; mrs: fhir4.MedicationRequest[] }[] {
  const entries = buildInjectionBundle(values, "p1", NO_REQUESTER).entry ?? [];
  const references = new Map(
    entries.map((entry, i) => [entry.fullUrl ?? "", `${entry.resource?.resourceType}/${i + 1}`]),
  );
  const resources = entries.map((entry, i) => {
    const text = JSON.stringify(entry.resource, (_key, value) => references.get(value) ?? value);
    return { ...JSON.parse(text), id: String(i + 1), meta: { versionId: "3" } } as fhir4.FhirResource;
  });
  const mrs = resources.filter((r) => r.resourceType === "MedicationRequest");
  return resources
    .filter((r) => r.resourceType === "ServiceRequest")
    .map((order) => ({
      order,
      mrs: mrs.filter((mr) => mr.basedOn?.[0]?.reference === `ServiceRequest/${order.id}`),
    }));
}
