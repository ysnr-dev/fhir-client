import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { rxInquiryTasksByOrderId } from "../../fhir/rxInquiryHelpers";
import {
  isRxVerificationTarget,
  rxVerificationGroupOf,
  rxVerificationTasksByOrderId,
} from "../../fhir/rxVerificationHelpers";
import { regimenDecisionsByOrderId } from "../../fhir/regimenDecisionHelpers";
import { isLabelSpecimen } from "../../fhir/labResultHelpers";
import {
  buildInjectionTaskUpdate,
  injectionTasksByOrderId,
  injectionTaskStatus,
} from "../../fhir/injectionTaskHelpers";
import { INJECTION_ORDER_TYPE, isInjectionServiceRequest } from "../../fhir/injectionHelpers";
import { labOrderItemRequests } from "../../fhir/labOrderHelpers";
import {
  type ArrivalRecorder,
  buildSpecimenArrival,
  buildSpecimenArrivalCancel,
  LAB_LABEL_NUMBER_SYSTEM,
  labelSpecimensByOrderId,
} from "../../fhir/labSpecimenHelpers";
import { labTasksByOrderId } from "../../fhir/labTaskHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import { isRegimenDayStop, type RegimenDayStopStatus } from "../../fhir/regimenOrderHelpers";
import { buildRxTaskUpdate, rxOrderCancelEntries, rxTaskStatus, type RxTaskStatus } from "../../fhir/rxTaskHelpers";
import { DEFAULT_IDENTIFIER_SYSTEM } from "../../fhir/patientHelpers";
import { MEAL_INTAKE_STAPLE_MANAGE_NO } from "../../fhir/flowsheetMealHelpers";
import { NURSING_OBSERVATION_CODE_SYSTEM, NURSING_ORDER_TYPE } from "../../fhir/nursingOrderHelpers";
import { NURSING_GLUCOSE_MANAGE_NO } from "../../fhir/nursingPerformHelpers";
import { LOINC_SYSTEM } from "../../fhir/shared";
import { CAPILLARY_GLUCOSE } from "../../fhir/vitalHelpers";
import { addDays } from "../../lib/dates";
import { postBundle, searchResource } from "../fhirClient";
import { postInjectionLabelsPdf, postInjectionsPdf, postPrescriptionsPdf } from "../reportsClient";
import { fetchRxWorklist, type RxWorklistRow } from "./prescription";
import {
  comparePatientNumber,
  fetchWorklistBundles,
  taskBundleEntry,
  worklistParams,
} from "./worklist";
import { resourcesOfType } from "./core";
import { fetchRxVerificationByGroups } from "./rxVerification";
import { useFacilitySettings } from "./organization";
import { invalidateAppointments } from "./appointment";
import { invalidateProvenance } from "./provenance";
import { useRegimenDayStopEntries } from "./regimen";
import {
  DEFAULT_INJECTION_DOUBLE_CHECK,
  type InjectionDoubleCheckSettings,
} from "../../fhir/injectionDoubleCheckHelpers";
import {
  DEFAULT_INJECTION_VERIFICATION,
  type InjectionVerificationSettings,
} from "../../fhir/injectionVerificationHelpers";

// ---- 注射一覧(部門ワークリスト) ----
//
// 注射日(occurrence)で 1 日ぶんの注射オーダーを読む。注射は 1 日 1 オーダー(連日は
// 日ごとに展開済み)なので、注射日で引けばその日の施用ぶんがそのまま並ぶ。
// 残りの絞り込みは画面側(理由は useRxWorklist と同じ)。

export interface InjectionWorklistRow {
  order: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  patient?: fhir4.Patient;
  /** 進捗。部門がまだ触っていないオーダーには無い(= 依頼済)。 */
  task?: fhir4.Task;
  /** 疑義照会(fhir/rxInquiryHelpers.ts)。 */
  inquiries: fhir4.Task[];
  /** 処方監査(fhir/rxVerificationHelpers.ts)。連日の注射は束ねに 1 件なので、束ねの全日に同じ Task が付く。 */
  verification?: fhir4.Task;
  /** 化学療法の当日の投与可否(fhir/regimenDecisionHelpers.ts)。 */
  decision?: fhir4.Task;
}

async function fetchInjectionWorklist(date: string): Promise<RxWorklistResultLike<InjectionWorklistRow>> {
  const orders: fhir4.ServiceRequest[] = [];
  const medicationRequests: fhir4.MedicationRequest[] = [];

  const { patientsById, tasks, truncated } = await fetchWorklistBundles(
    (page) => {
      const params = worklistParams(`${ORDER_TYPE_SYSTEM}|${INJECTION_ORDER_TYPE.code}`, date, page);
      params.set("_revinclude", "MedicationRequest:based-on");
      params.append("_revinclude", "Task:focus");
      return params;
    },
    (resource) => {
      if (resource.resourceType === "MedicationRequest") {
        medicationRequests.push(resource as fhir4.MedicationRequest);
      } else if (resource.resourceType === "ServiceRequest") {
        const request = resource as fhir4.ServiceRequest;
        if (isInjectionServiceRequest(request)) {
          orders.push(request);
          return true;
        }
      }
      return false;
    },
  );

  const taskByOrderId = injectionTasksByOrderId(tasks);
  const inquiriesByOrderId = rxInquiryTasksByOrderId(tasks);
  const decisionsByOrderId = regimenDecisionsByOrderId(tasks);
  const mrsByOrderId = new Map<string, fhir4.MedicationRequest[]>();
  for (const mr of medicationRequests) {
    for (const reference of mr.basedOn ?? []) {
      const orderId = reference.reference?.match(/^ServiceRequest\/(.+)$/)?.[1];
      if (!orderId) continue;
      const list = mrsByOrderId.get(orderId);
      if (list) list.push(mr);
      else mrsByOrderId.set(orderId, [mr]);
    }
  }

  const verificationByGroup = await fetchRxVerificationByGroups(
    orders.filter(isRxVerificationTarget).map((order) => rxVerificationGroupOf(order) ?? ""),
  );
  const verificationByOrderId = rxVerificationTasksByOrderId(tasks);

  const rows = orders.map((order) => ({
    order,
    medicationRequests: mrsByOrderId.get(order.id ?? "") ?? [],
    patient: patientsById.get(order.subject?.reference?.split("/").pop() ?? ""),
    task: taskByOrderId.get(order.id ?? ""),
    inquiries: inquiriesByOrderId.get(order.id ?? "") ?? [],
    verification:
      verificationByGroup.get(rxVerificationGroupOf(order) ?? "") ?? verificationByOrderId.get(order.id ?? ""),
    decision: decisionsByOrderId.get(order.id ?? ""),
  }));
  rows.sort(comparePatientNumber);
  return { rows, truncated };
}

interface RxWorklistResultLike<Row> {
  rows: Row[];
  truncated: boolean;
}

/** 注射日 1 日ぶんの注射オーダー。日付が未選択の間は読みに行かない。 */
export function useInjectionWorklist(date: string) {
  return useQuery({
    queryKey: ["ServiceRequest", "injection-worklist", date],
    queryFn: () => fetchInjectionWorklist(date),
    enabled: Boolean(date),
    placeholderData: keepPreviousData,
  });
}

/**
 * 注射の払出登録。払出結果(MedicationDispense)と払出済の Task を 1 つの transaction で
 * 書き込む。Bundle の組み立ては injectionDispenseHelpers を参照。
 */
export function useRegisterInjectionDispense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bundle: fhir4.Bundle) => postBundle(bundle),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "injection-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "detail"] });
      queryClient.invalidateQueries({ queryKey: ["Task", "search", "order-tasks"] });
    },
  });
}

/** 処方日 1 日ぶんの処方オーダー。日付が未選択の間は読みに行かない。 */
export function useRxWorklist(date: string) {
  return useQuery({
    queryKey: ["ServiceRequest", "rx-worklist", date],
    queryFn: () => fetchRxWorklist(date),
    enabled: Boolean(date),
    placeholderData: keepPreviousData,
  });
}

/**
 * 処方箋発行などの進捗を書き込む。中止・中止取消ではオーダーの status も同じ transaction で
 * 揃える(一覧が読んだ版を postBundle が ifMatch に添えるので、先に編集されていれば 412)。
 * 化学療法の日オーダーの中止・中止取消は、投与日パネルと同じ書き込みにする。
 */
export function useUpdateRxTaskStatus() {
  const queryClient = useQueryClient();
  const regimenDayStopEntries = useRegimenDayStopEntries();
  return useMutation({
    mutationFn: async ({ row, status }: { row: RxWorklistRow; status: RxTaskStatus }) =>
      postBundle({
        resourceType: "Bundle",
        type: "transaction",
        entry: isRxRegimenStop(row, status)
          ? await regimenDayStopEntries(
              [
                {
                  kind: "prescription",
                  serviceRequest: row.order,
                  medicationRequests: row.medicationRequests,
                  task: row.task,
                },
              ],
              status as RegimenDayStopStatus,
            )
          : [
              taskBundleEntry(buildRxTaskUpdate(row.task, row.order, status)),
              ...rxOrderCancelEntries(row.order, row.medicationRequests, status === "cancelled"),
            ],
      }),
    onSuccess: (_result, { row, status }) => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "rx-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "detail"] });
      if (isRxRegimenStop(row, status)) {
        invalidateAppointments(queryClient);
        invalidateProvenance(queryClient);
      }
    },
  });
}

function isRxRegimenStop(row: RxWorklistRow, status: RxTaskStatus): boolean {
  return isRegimenDayStop(row.order, rxTaskStatus(row.task), status);
}

/**
 * 複数オーダーの処方箋をまとめて発行し、PDF を返す。行の「処方箋発行」と同じく発行が
 * 受付を兼ねるので、依頼済のオーダーを 1 つの transaction で受付済へ進める。
 * PDF の生成には副作用が無いので、進捗の書き込みに失敗してもそのまま発行し直せる。
 */
export function useIssuePrescriptions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (rows: RxWorklistRow[]) => {
      const pdf = await postPrescriptionsPdf(rows.map((row) => row.order.id ?? ""));
      const requested = rows.filter((row) => rxTaskStatus(row.task) === "requested");
      if (requested.length > 0) {
        await postBundle({
          resourceType: "Bundle",
          type: "transaction",
          entry: requested.map((row) =>
            taskBundleEntry(buildRxTaskUpdate(row.task, row.order, "accepted")),
          ),
        });
      }
      return pdf;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "rx-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
    },
  });
}

/**
 * 複数オーダーの注射箋と注射ラベルをまとめて発行し、[注射箋, 注射ラベル] の PDF を返す。
 * 行の「注射箋発行」と同じく発行が受付を兼ねる(useIssuePrescriptions と同じ順)。
 */
export function useIssueInjections() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (rows: InjectionWorklistRow[]) => {
      const orderIds = rows.map((row) => row.order.id ?? "");
      const pdfs = await Promise.all([postInjectionsPdf(orderIds), postInjectionLabelsPdf(orderIds)]);
      const requested = rows.filter((row) => injectionTaskStatus(row.task) === "requested");
      if (requested.length > 0) {
        await postBundle({
          resourceType: "Bundle",
          type: "transaction",
          entry: requested.map((row) =>
            taskBundleEntry(buildInjectionTaskUpdate(row.task, row.order, "accepted")),
          ),
        });
      }
      return pdfs;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "injection-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "detail"] });
    },
  });
}

/**
 * 調剤登録。調剤結果(MedicationDispense)と調剤済の Task を 1 つの transaction で
 * 書き込む。Bundle の組み立ては rxDispenseHelpers を参照。
 */
export function useRegisterRxDispense() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (bundle: fhir4.Bundle) => postBundle(bundle),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "rx-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
      queryClient.invalidateQueries({ queryKey: ["MedicationDispense"] });
    },
  });
}

/**
 * 検体到着確認のための 1 オーダーぶんの文脈。スキャンした番号の逆引き結果
 * (order id)から、患者・検査項目・進捗を 1 リクエストで揃える
 * (docs/lab-arrival-design.md §4-1)。
 */
export interface LabArrivalContext {
  order: fhir4.ServiceRequest;
  itemRequests: fhir4.ServiceRequest[];
  patient?: fhir4.Patient;
  task?: fhir4.Task;
  /** 管(ラベル発行が作った Specimen)。到着の揃い判定に使う。 */
  specimens: fhir4.Specimen[];
  /** このオーダーに紐付いている検査結果の id。空なら結果がまだ無い。 */
  reportId: string;
}

export async function fetchLabArrivalContext(orderId: string): Promise<LabArrivalContext | null> {
  const params = new URLSearchParams();
  params.set("_id", orderId);
  params.set("_count", "100");
  params.set("_revinclude:iterate", "ServiceRequest:based-on");
  params.append("_revinclude", "Task:focus");
  params.append("_revinclude", "Specimen:request");
  params.append("_revinclude", "DiagnosticReport:based-on");
  params.set("_include", "ServiceRequest:subject");

  const { data: bundle } = await searchResource<fhir4.Resource>("ServiceRequest", params);

  let order: fhir4.ServiceRequest | undefined;
  const items: fhir4.ServiceRequest[] = [];
  const tasks: fhir4.Task[] = [];
  const specimens: fhir4.Specimen[] = [];
  let patient: fhir4.Patient | undefined;
  let reportId = "";
  for (const entry of bundle.entry ?? []) {
    const resource = entry.resource;
    if (!resource) continue;
    if (resource.resourceType === "Patient") patient = resource as fhir4.Patient;
    else if (resource.resourceType === "Task") tasks.push(resource as fhir4.Task);
    else if (resource.resourceType === "Specimen") specimens.push(resource as fhir4.Specimen);
    else if (resource.resourceType === "DiagnosticReport") reportId ||= resource.id ?? "";
    else if (resource.resourceType === "ServiceRequest") {
      const request = resource as fhir4.ServiceRequest;
      if (request.id === orderId) order = request;
      else items.push(request);
    }
  }
  if (!order) return null;

  return {
    order,
    itemRequests: labOrderItemRequests(items, orderId),
    patient,
    task: labTasksByOrderId(tasks).get(orderId),
    specimens: labelSpecimensByOrderId(specimens).get(orderId) ?? [],
    reportId,
  };
}

/**
 * 患者番号(取込ファイルの PID-3)から患者を引く。同じ値の別体系の識別子が当たることが
 * あるので、院内の患者番号(DEFAULT_IDENTIFIER_SYSTEM)の一致を優先する。
 */
export async function fetchPatientByNumber(number: string): Promise<fhir4.Patient | null> {
  if (!number) return null;
  const params = new URLSearchParams();
  params.set("identifier", number);
  params.set("_count", "10");

  const { data: bundle } = await searchResource<fhir4.Patient>("Patient", params);
  const patients = resourcesOfType<fhir4.Patient>(bundle, "Patient");
  const exact = patients.find((patient) =>
    patient.identifier?.some(
      (identifier) =>
        identifier.system === DEFAULT_IDENTIFIER_SYSTEM && identifier.value === number,
    ),
  );
  return exact ?? patients[0] ?? null;
}

/** ラベル番号から管(Specimen)を引く。到着確認のスキャン逆引き。 */
export async function fetchLabelSpecimenByNumber(number: string): Promise<fhir4.Specimen | null> {
  const params = new URLSearchParams();
  params.set("accession", `${LAB_LABEL_NUMBER_SYSTEM}|${number}`);

  const { data: bundle } = await searchResource<fhir4.Specimen>("Specimen", params);
  return resourcesOfType<fhir4.Specimen>(bundle, "Specimen")[0] ?? null;
}

/** オーダーの管(ラベル発行が作った Specimen)の一覧。orderId が空なら空配列。 */
export async function fetchLabelSpecimens(orderId: string): Promise<fhir4.Specimen[]> {
  if (!orderId) return [];
  const params = new URLSearchParams();
  params.set("request", `ServiceRequest/${orderId}`);
  params.set("_count", "100");

  const { data: bundle } = await searchResource<fhir4.Specimen>("Specimen", params);
  return resourcesOfType<fhir4.Specimen>(bundle, "Specimen")
    .filter(isLabelSpecimen);
}

/**
 * 検体到着の記録・取消。管・容器の Specimen(receivedTime)と、必要ならオーダーの進捗
 * (Task)を 1 つの transaction で書き込む(「最後の管の到着」と「進捗の遷移」が
 * 片方だけ成功する事態を避けるため)。task は呼び出し側が種別ごとの組み立て
 * (buildLabTaskUpdate / buildMicroTaskUpdate)で作って渡す。specimen を省くと進捗だけを書く
 * (二重スキャンで、前回取りこぼした進捗を回収するとき)。
 */
export function useUpdateLabArrival() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      specimen,
      cancel,
      recorder,
      task,
    }: {
      specimen?: fhir4.Specimen;
      cancel?: boolean;
      recorder?: ArrivalRecorder;
      task?: fhir4.Task;
    }) => {
      const entries: fhir4.BundleEntry[] = [];
      if (specimen) {
        const resource = cancel
          ? buildSpecimenArrivalCancel(specimen)
          : buildSpecimenArrival(specimen, recorder);
        entries.push({ resource, request: { method: "PUT", url: `Specimen/${specimen.id}` } });
      }
      if (task) {
        entries.push({
          resource: task,
          request: task.id
            ? { method: "PUT", url: `Task/${task.id}` }
            : { method: "POST", url: "Task" },
        });
      }
      return postBundle({ resourceType: "Bundle", type: "transaction", entry: entries });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "lab-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "micro-worklist"] });
      queryClient.invalidateQueries({ queryKey: ["ServiceRequest", "search"] });
    },
  });
}

// ---- インスリンの実施入力 ----

/**
 * スケールのインスリンを施用する日の前後の簡易血糖・主食の摂取量と、有効な血糖測定の看護指示。
 * 案内量の元になる直近の記録は画面で施用時刻から選ぶ(latestScaleMeasurement)。
 */
export function useInsulinScaleInputs(patientId: string | undefined, day: string, enabled: boolean) {
  return useQuery({
    queryKey: ["Observation", "search", "insulin-scale", patientId, day],
    queryFn: async () => {
      const observationParams = new URLSearchParams();
      observationParams.set("patient", `Patient/${patientId}`);
      observationParams.set(
        "code",
        [
          `${LOINC_SYSTEM}|${CAPILLARY_GLUCOSE.code}`,
          `${NURSING_OBSERVATION_CODE_SYSTEM}|${NURSING_GLUCOSE_MANAGE_NO}`,
          `${NURSING_OBSERVATION_CODE_SYSTEM}|${MEAL_INTAKE_STAPLE_MANAGE_NO}`,
        ].join(","),
      );
      observationParams.append("date", `ge${addDays(day, -1)}`);
      observationParams.append("date", `le${addDays(day, 1)}`);
      observationParams.set("_count", "200");

      const orderParams = new URLSearchParams();
      orderParams.set("subject", `Patient/${patientId}`);
      orderParams.set("category", `${ORDER_TYPE_SYSTEM}|${NURSING_ORDER_TYPE.code}`);
      orderParams.set("code", `${NURSING_OBSERVATION_CODE_SYSTEM}|${NURSING_GLUCOSE_MANAGE_NO}`);
      orderParams.set("status", "active");
      orderParams.set("_count", "50");

      const [{ data: observationBundle }, { data: orderBundle }] = await Promise.all([
        searchResource<fhir4.Observation>("Observation", observationParams),
        searchResource<fhir4.ServiceRequest>("ServiceRequest", orderParams),
      ]);
      return {
        observations: resourcesOfType<fhir4.Observation>(observationBundle, "Observation"),
        glucoseOrders: resourcesOfType<fhir4.ServiceRequest>(orderBundle, "ServiceRequest"),
      };
    },
    enabled: enabled && Boolean(patientId) && Boolean(day),
  });
}

/**
 * 注射の3点認証の施設設定。読み込み中は undefined(照合を出すかが決まるまで実施入力を描かない)。
 * 読めなかったときは既定(照合なし)にする。
 */
export function useInjectionVerificationSettings(): InjectionVerificationSettings | undefined {
  const settings = useFacilitySettings();
  if (settings.isPending) return undefined;
  return settings.data?.injection_verification ?? DEFAULT_INJECTION_VERIFICATION;
}

/** 注射のダブルチェックの施設設定。読み込み中は undefined、読めなかったときは既定(対象なし)にする。 */
export function useInjectionDoubleCheckSettings(): InjectionDoubleCheckSettings | undefined {
  const settings = useFacilitySettings();
  if (settings.isPending) return undefined;
  return settings.data?.injection_double_check ?? DEFAULT_INJECTION_DOUBLE_CHECK;
}
