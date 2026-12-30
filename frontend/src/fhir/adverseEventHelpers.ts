import { REGIMEN_ORDER_EXT_URL } from "./regimenOrderHelpers";

/**
 * 治療による有害事象(CTCAE Grade)の記録(docs/chemo-regimen-design.md §7.6 C-3、
 * docs/radiotherapy-order-design.md §6.3)。
 *
 * 患者 × 治療 × 用語 × Grade × 発現日 を 1 件の Observation で持つ。上流に AdverseEvent
 * リソースが無い(JP Core プロファイルも無い)ので、患者コンパートメントの検索が効き、
 * 上流改修が要らない Observation を使う。
 *
 * - category: 独自の `adverse-event`(検体検査・バイタルの一覧に混ざらないように)
 * - code.text: CTCAE 用語(自由記述。用語マスタは §7.6 F)
 * - valueInteger: Grade(1〜5)
 * - effectivePeriod: start = 発現日、end = 回復日(継続中なら無し)
 * - **basedOn: 原因となった治療のヘッダ**(レジメン適用 / 放射線治療の治療処方 / 放射線検査)。
 *   カルテの右ペインで登録する有害事象(docs/safety-report-design.md §2.4)は原因で分かれる:
 *   薬剤(種別 `medication`)は被疑薬の処方・注射のヘッダと、その薬剤(MedicationRequest)の両方、
 *   部門オーダー(種別 `order`)はそのオーダーのヘッダ、予防接種(種別 `immunization`)とその他(種別 `other`)は持たない
 * - **partOf: 原因の接種記録(Immunization)**。種別 `immunization` の記録だけが持つ(`basedOn` は Immunization を指せない)
 * - extension `treatment-context`: 治療の種別と名前の写し、化学療法ならクール。部門オーダーは
 *   オーダー種別(`orderType`)と日付(`date`)も持つ
 * - extension `adverse-event-suspect-drug`: 被疑薬(薬剤への参照と、販売名・投与経路・投与量・
 *   投与期間・使用理由の写し)。種別 `medication` の記録だけが持つ
 * - extension `adverse-event-vaccine`: 原因のワクチン(接種記録への参照と、種類・販売名・製造販売業者・ロット番号・
 *   接種回数・接種日時・部位の写し)。種別 `immunization` の記録だけが持つ
 * - performer: 記録した医療従事者
 *
 * ［決定］記録者は Provenance ではなく `performer` に置く。オーダーではなく**臨床上の観察**で、
 * 「誰が診て記録したか」は観察そのものの属性だから(承認の対象にもしない。§8.14 N-10)。
 *
 * 治療への参照は `basedOn` に置く(拡張の中の参照は検索できない)。`basedOn` を持たず
 * `regimen-order` 拡張に適用ヘッダへの参照を持つ化学療法の記録も読める。
 */

const OBSERVATION_CATEGORY_SYSTEM = "http://fhir-client.local/CodeSystem/observation-category";
export const ADVERSE_EVENT_CATEGORY = { code: "adverse-event", display: "有害事象" };

/** 原因となった治療の種別と名前の写し(参照そのものは `basedOn`)。 */
export const TREATMENT_CONTEXT_EXT_URL = "http://fhir-client.local/StructureDefinition/treatment-context";

/** 被疑薬(種別 `medication` の記録が持つ。薬剤 1 つで 1 要素)。 */
export const SUSPECT_DRUG_EXT_URL = "http://fhir-client.local/StructureDefinition/adverse-event-suspect-drug";

/** 原因のワクチン(種別 `immunization` の記録が持つ。接種記録 1 件で 1 要素)。 */
export const SUSPECT_VACCINE_EXT_URL = "http://fhir-client.local/StructureDefinition/adverse-event-vaccine";

/**
 * 治療の種別。治療に付ける記録はオーダー種別(`order-type`)の code をそのまま使う。
 * 残りはカルテの右ペインで登録する有害事象の原因: `medication` は薬剤(処方・注射。被疑薬を持つ)、
 * `order` は部門オーダー(処置・手術・輸血など)、`immunization` は予防接種(接種記録を持つ)、
 * `other` はそれ以外・原因不明(名前は自由記載)。
 */
export type TreatmentType = "chemo-regimen" | "radiotherapy" | "rad" | "medication" | "order" | "immunization" | "other";

/** カルテの右ペインで登録・編集する有害事象の原因(治療の側の記録モーダルを持たない種別)。 */
export type AdverseEventCause = Extract<TreatmentType, "medication" | "order" | "immunization" | "other">;

export const ADVERSE_EVENT_CAUSE_OPTIONS: { value: AdverseEventCause; label: string }[] = [
  { value: "medication", label: "薬剤" },
  { value: "order", label: "オーダー" },
  { value: "immunization", label: "予防接種" },
  { value: "other", label: "その他" },
];

export function isAdverseEventCause(type: TreatmentType): type is AdverseEventCause {
  return type === "medication" || type === "order" || type === "immunization" || type === "other";
}

const UNCYCLED_TREATMENT_TYPES: readonly TreatmentType[] = [
  "radiotherapy",
  "rad",
  "medication",
  "order",
  "immunization",
  "other",
];

/** 原因のワクチンの数の上限。副反応疑い報告書のワクチンの枠の数に合わせる。 */
export const MAX_SUSPECT_VACCINES = 4;

/** 原因のワクチン。種類から部位までは記録した時点の接種記録の写しで、報告書の初期値に使う。 */
export interface SuspectVaccine {
  /** 接種記録(Immunization)。 */
  immunizationId: string;
  /** ワクチンの種類(「麻しん風しん混合」)。 */
  type: string;
  /** 販売名。 */
  name: string;
  manufacturer: string;
  lot: string;
  /** 接種回数(「2」)。 */
  doseNumber: string;
  /** 接種日時(FHIR の値)。 */
  occurredAt: string;
  /** 接種部位。 */
  site: string;
}

/** 被疑薬の数の上限。医薬品安全性情報報告書の被疑薬の枠の数に合わせる。 */
export const MAX_SUSPECT_DRUGS = 3;

/** 被疑薬。販売名から使用理由までは記録した時点の写しで、報告書の初期値に使う。 */
export interface SuspectDrug {
  /** 薬剤(MedicationRequest)。同じ薬が続けて出ていれば、発現日までで最後のもの。 */
  requestId: string;
  /** その薬剤の処方・注射のヘッダ(ServiceRequest)。 */
  orderId: string;
  orderType: "prescription" | "injection";
  name: string;
  /** 投与経路(「経口」「静脈内」)。 */
  route: string;
  /** 投与量と用法(「3錠 1日3回毎食後」)。 */
  dose: string;
  /** 投与開始日・終了日。 */
  start: string;
  end: string;
  /** 使用理由(オーダーの対象プロブレム)。 */
  reason: string;
}

/** 原因の部門オーダー。名前はオーダーの種別と項目(「輸血 赤血球液-LR「日赤」2単位」)。 */
export interface CauseOrder {
  orderId: string;
  /** オーダー種別(`order-type`)のコード。 */
  orderType: string;
  name: string;
  /** オーダーの日付。 */
  date: string;
}

export interface AdverseEventRecord {
  id: string;
  /** 原因となった治療のヘッダ(レジメン適用 / 治療処方 / オーダー)。原因が「その他」なら空。 */
  treatmentSrId: string;
  treatmentType: TreatmentType;
  /** 治療の名前の写し(レジメン名 /「第1コース 左乳房」)。 */
  treatmentName: string;
  /** 化学療法のクール。放射線治療では持たない。 */
  cycle: number | undefined;
  term: string;
  grade: number;
  /** 発現日。 */
  onset: string;
  /** 回復日。継続中なら空。 */
  resolved: string;
  note: string;
  /** 被疑薬。種別が `medication` の記録だけが持つ。 */
  suspectDrugs: SuspectDrug[];
  /** 原因の部門オーダー。種別が `order` の記録だけが持つ。 */
  causeOrder: CauseOrder | undefined;
  /** 原因のワクチン。種別が `immunization` の記録だけが持つ。 */
  vaccines: SuspectVaccine[];
  /** 記録した医療従事者。編集で上書きしないよう読み書きする(§8.14 N-10)。 */
  performer: fhir4.Reference | undefined;
  /** 元の Observation(カルテのカードの FHIRリソース表示)。 */
  observation: fhir4.Observation;
}

export interface AdverseEventFormValues {
  term: string;
  grade: string;
  onset: string;
  resolved: string;
  note: string;
}

export function emptyAdverseEventForm(onset: string): AdverseEventFormValues {
  return { term: "", grade: "1", onset, resolved: "", note: "" };
}

export function isAdverseEventObservation(observation: fhir4.Observation): boolean {
  return (observation.category ?? []).some((c) =>
    (c.coding ?? []).some((x) => x.system === OBSERVATION_CATEGORY_SYSTEM && x.code === ADVERSE_EVENT_CATEGORY.code),
  );
}

function subString(ext: fhir4.Extension | undefined, url: string): string | undefined {
  return ext?.extension?.find((e) => e.url === url)?.valueString;
}

function subInt(ext: fhir4.Extension | undefined, url: string): number | undefined {
  return ext?.extension?.find((e) => e.url === url)?.valueInteger;
}

function suspectDrugOf(ext: fhir4.Extension): SuspectDrug | null {
  const sub = (url: string) => ext.extension?.find((e) => e.url === url);
  const reference = (url: string) => sub(url)?.valueReference?.reference?.split("/").pop() ?? "";
  const requestId = reference("request");
  if (!requestId) return null;
  return {
    requestId,
    orderId: reference("order"),
    orderType: sub("orderType")?.valueCode === "injection" ? "injection" : "prescription",
    name: sub("name")?.valueString ?? "",
    route: sub("route")?.valueString ?? "",
    dose: sub("dose")?.valueString ?? "",
    start: sub("start")?.valueDate ?? "",
    end: sub("end")?.valueDate ?? "",
    reason: sub("reason")?.valueString ?? "",
  };
}

function suspectDrugExtension(drug: SuspectDrug): fhir4.Extension {
  const text = (url: string, value: string): fhir4.Extension[] => (value ? [{ url, valueString: value }] : []);
  const date = (url: string, value: string): fhir4.Extension[] => (value ? [{ url, valueDate: value }] : []);
  return {
    url: SUSPECT_DRUG_EXT_URL,
    extension: [
      { url: "request", valueReference: { reference: `MedicationRequest/${drug.requestId}` } },
      { url: "order", valueReference: { reference: `ServiceRequest/${drug.orderId}` } },
      { url: "orderType", valueCode: drug.orderType },
      ...text("name", drug.name),
      ...text("route", drug.route),
      ...text("dose", drug.dose),
      ...date("start", drug.start),
      ...date("end", drug.end),
      ...text("reason", drug.reason),
    ],
  };
}

function suspectVaccineOf(ext: fhir4.Extension): SuspectVaccine | null {
  const sub = (url: string) => ext.extension?.find((e) => e.url === url);
  const immunizationId = sub("immunization")?.valueReference?.reference?.split("/").pop() ?? "";
  if (!immunizationId) return null;
  return {
    immunizationId,
    type: sub("type")?.valueString ?? "",
    name: sub("name")?.valueString ?? "",
    manufacturer: sub("manufacturer")?.valueString ?? "",
    lot: sub("lot")?.valueString ?? "",
    doseNumber: sub("doseNumber")?.valueString ?? "",
    occurredAt: sub("occurredAt")?.valueDateTime ?? "",
    site: sub("site")?.valueString ?? "",
  };
}

function suspectVaccineExtension(vaccine: SuspectVaccine): fhir4.Extension {
  const text = (url: string, value: string): fhir4.Extension[] => (value ? [{ url, valueString: value }] : []);
  return {
    url: SUSPECT_VACCINE_EXT_URL,
    extension: [
      { url: "immunization", valueReference: { reference: `Immunization/${vaccine.immunizationId}` } },
      ...text("type", vaccine.type),
      ...text("name", vaccine.name),
      ...text("manufacturer", vaccine.manufacturer),
      ...text("lot", vaccine.lot),
      ...text("doseNumber", vaccine.doseNumber),
      ...(vaccine.occurredAt ? [{ url: "occurredAt", valueDateTime: vaccine.occurredAt }] : []),
      ...text("site", vaccine.site),
    ],
  };
}

export function parseAdverseEvent(observation: fhir4.Observation): AdverseEventRecord | null {
  if (!observation.id || !isAdverseEventObservation(observation)) return null;
  const context = observation.extension?.find((e) => e.url === TREATMENT_CONTEXT_EXT_URL);
  // basedOn を持たず、適用ヘッダへの参照を拡張の中に持つ化学療法の記録。
  const legacy = observation.extension?.find((e) => e.url === REGIMEN_ORDER_EXT_URL);
  const reference =
    observation.basedOn?.find((ref) => ref.reference?.startsWith("ServiceRequest/"))?.reference ??
    legacy?.extension?.find((e) => e.url === "regimen")?.valueReference?.reference ??
    "";
  const treatmentSrId = reference.split("/").pop() ?? "";

  const typeCode = context?.extension?.find((e) => e.url === "type")?.valueCode;
  const treatmentType: TreatmentType =
    UNCYCLED_TREATMENT_TYPES.find((type) => type === typeCode) ?? "chemo-regimen";
  // 原因が「予防接種」「その他」の記録は治療のヘッダを指さない。
  if (!treatmentSrId && treatmentType !== "other" && treatmentType !== "immunization") return null;
  const cycle = subInt(context, "cycle") ?? subInt(legacy, "cycle");
  // 化学療法はクールが記録の単位なので、無ければ読めない記録として落とす。
  if (treatmentType === "chemo-regimen" && cycle === undefined) return null;

  return {
    id: observation.id,
    treatmentSrId,
    treatmentType,
    treatmentName: subString(context, "name") ?? subString(legacy, "name") ?? "",
    cycle: treatmentType === "chemo-regimen" ? cycle : undefined,
    term: observation.code?.text ?? "",
    grade: observation.valueInteger ?? 0,
    onset: observation.effectivePeriod?.start?.slice(0, 10) ?? observation.effectiveDateTime?.slice(0, 10) ?? "",
    resolved: observation.effectivePeriod?.end?.slice(0, 10) ?? "",
    note: observation.note?.[0]?.text ?? "",
    suspectDrugs:
      treatmentType === "medication"
        ? (observation.extension ?? [])
            .filter((e) => e.url === SUSPECT_DRUG_EXT_URL)
            .flatMap((e) => suspectDrugOf(e) ?? [])
        : [],
    causeOrder:
      treatmentType === "order"
        ? {
            orderId: treatmentSrId,
            orderType: context?.extension?.find((e) => e.url === "orderType")?.valueCode ?? "",
            name: subString(context, "name") ?? "",
            date: context?.extension?.find((e) => e.url === "date")?.valueDate ?? "",
          }
        : undefined,
    vaccines:
      treatmentType === "immunization"
        ? (observation.extension ?? [])
            .filter((e) => e.url === SUSPECT_VACCINE_EXT_URL)
            .flatMap((e) => suspectVaccineOf(e) ?? [])
        : [],
    performer: observation.performer?.[0],
    observation,
  };
}

export interface AdverseEventRef {
  /** 原因となった治療のヘッダ。原因が「その他」なら空。 */
  treatmentSrId: string;
  treatmentType: TreatmentType;
  /** 治療の名前の写し。 */
  name: string;
  /** 化学療法のクール。放射線治療では渡さない。 */
  cycle?: number;
  /** 被疑薬。種別が `medication` のときだけ渡す。 */
  suspectDrugs?: SuspectDrug[];
  /** 原因の部門オーダーの種別(`order-type`)と日付。種別が `order` のときだけ渡す。 */
  orderType?: string;
  date?: string;
  /** 原因のワクチン。種別が `immunization` のときだけ渡す。 */
  vaccines?: SuspectVaccine[];
}

/** 原因のワクチンから記録の宛先を作る。治療のヘッダは持たず、名前は種類を並べたもの。 */
export function immunizationAdverseEventRef(vaccines: SuspectVaccine[]): AdverseEventRef {
  return {
    treatmentSrId: "",
    treatmentType: "immunization",
    name: vaccines.map((vaccine) => vaccine.type || vaccine.name).join("、"),
    vaccines,
  };
}

/** 被疑薬から記録の宛先を作る。治療のヘッダは 1 剤目のオーダー、名前は販売名を並べたもの。 */
export function medicationAdverseEventRef(drugs: SuspectDrug[]): AdverseEventRef {
  return {
    treatmentSrId: drugs[0]?.orderId ?? "",
    treatmentType: "medication",
    name: drugs.map((drug) => drug.name).join("、"),
    suspectDrugs: drugs,
  };
}

/** 原因の部門オーダーから記録の宛先を作る。 */
export function orderAdverseEventRef(order: CauseOrder): AdverseEventRef {
  return {
    treatmentSrId: order.orderId,
    treatmentType: "order",
    name: order.name,
    orderType: order.orderType,
    date: order.date,
  };
}

/** 薬剤・オーダー以外(院外の薬・医療機器・原因不明など)。原因は自由記載で、空なら原因不明。 */
export function otherAdverseEventRef(cause: string): AdverseEventRef {
  return { treatmentSrId: "", treatmentType: "other", name: cause.trim() };
}

function uniqueReferences(references: string[]): fhir4.Reference[] {
  return [...new Set(references)].filter((reference) => !reference.endsWith("/")).map((reference) => ({ reference }));
}

export function buildAdverseEvent(
  values: AdverseEventFormValues,
  patientId: string,
  ref: AdverseEventRef,
  id?: string,
  /** 記録者。編集では元の記録者をそのまま渡す(編集した人で上書きしない)。 */
  performer?: fhir4.Reference,
): fhir4.Observation {
  const drugs = ref.suspectDrugs ?? [];
  const vaccines = ref.vaccines ?? [];
  const observation: fhir4.Observation = {
    resourceType: "Observation",
    status: "final",
    category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, ...ADVERSE_EVENT_CATEGORY }] }],
    code: { text: values.term.trim() },
    subject: { reference: `Patient/${patientId}` },
    effectivePeriod: {
      start: values.onset,
      ...(values.resolved ? { end: values.resolved } : {}),
    },
    valueInteger: Number(values.grade),
    // 治療のヘッダを先頭に置く(検索と `based-on.category` の絞り込みはヘッダで効く)。
    // 原因が「その他」の記録は何も指さない(`based-on:missing=true` で引ける)。
    basedOn: uniqueReferences([
      `ServiceRequest/${ref.treatmentSrId}`,
      ...drugs.map((drug) => `ServiceRequest/${drug.orderId}`),
      ...drugs.map((drug) => `MedicationRequest/${drug.requestId}`),
    ]),
    extension: [
      {
        url: TREATMENT_CONTEXT_EXT_URL,
        extension: [
          { url: "type", valueCode: ref.treatmentType },
          { url: "name", valueString: ref.name },
          ...(ref.cycle === undefined ? [] : [{ url: "cycle", valueInteger: ref.cycle }]),
          ...(ref.orderType ? [{ url: "orderType", valueCode: ref.orderType }] : []),
          ...(ref.date ? [{ url: "date", valueDate: ref.date }] : []),
        ],
      },
      ...drugs.map(suspectDrugExtension),
      ...vaccines.map(suspectVaccineExtension),
    ],
  };
  if (!observation.basedOn?.length) delete observation.basedOn;
  // 原因の接種記録。basedOn は Immunization を指せないので partOf に置く(`part-of=Immunization/<id>` で引ける)。
  if (vaccines.length > 0) {
    observation.partOf = vaccines.map((vaccine) => ({ reference: `Immunization/${vaccine.immunizationId}` }));
  }
  if (id) observation.id = id;
  if (performer) observation.performer = [performer];
  if (values.note.trim()) observation.note = [{ text: values.note.trim() }];
  return observation;
}

/** 記録が指している治療(編集で書き戻すときの宛先)。 */
export function adverseEventRefOf(record: AdverseEventRecord): AdverseEventRef {
  return {
    treatmentSrId: record.treatmentSrId,
    treatmentType: record.treatmentType,
    name: record.treatmentName,
    cycle: record.cycle,
    ...(record.treatmentType === "medication" ? { suspectDrugs: record.suspectDrugs } : {}),
    ...(record.causeOrder ? { orderType: record.causeOrder.orderType, date: record.causeOrder.date } : {}),
    ...(record.treatmentType === "immunization" ? { vaccines: record.vaccines } : {}),
  };
}

export function validateAdverseEvent(values: AdverseEventFormValues): string | null {
  if (!values.term.trim()) return "有害事象の用語を入力してください";
  const grade = Number(values.grade);
  if (!Number.isInteger(grade) || grade < 1 || grade > 5) return "Grade は 1〜5 で選んでください";
  if (!values.onset) return "発現日を入力してください";
  if (values.resolved && values.resolved < values.onset) return "回復日は発現日以降にしてください";
  return null;
}

export function validateSuspectDrugs(drugs: SuspectDrug[]): string | null {
  if (drugs.length === 0) return "被疑薬を選んでください";
  if (drugs.length > MAX_SUSPECT_DRUGS) return `被疑薬は ${MAX_SUSPECT_DRUGS} 剤までです`;
  return null;
}

export function validateSuspectVaccines(vaccines: SuspectVaccine[]): string | null {
  if (vaccines.length === 0) return "原因の接種記録を選んでください";
  if (vaccines.length > MAX_SUSPECT_VACCINES) return `原因のワクチンは ${MAX_SUSPECT_VACCINES} 件までです`;
  return null;
}

/** 被疑薬の投与期間(「2026-11-01 〜 2026-11-07」)。1 日だけなら日付 1 つ。 */
export function suspectDrugPeriod(drug: Pick<SuspectDrug, "start" | "end">): string {
  return drug.end && drug.end !== drug.start ? `${drug.start} 〜 ${drug.end}` : drug.start;
}

export function formValuesOf(record: AdverseEventRecord): AdverseEventFormValues {
  return {
    term: record.term,
    grade: String(record.grade),
    onset: record.onset,
    resolved: record.resolved,
    note: record.note,
  };
}

/** 治療(化学療法はクールも)で絞る。発現日の新しい順。 */
export function adverseEventsOf(
  records: AdverseEventRecord[],
  treatmentSrId: string,
  cycle?: number,
): AdverseEventRecord[] {
  return records
    .filter((r) => r.treatmentSrId === treatmentSrId && (cycle === undefined || r.cycle === cycle))
    .sort((a, b) => b.onset.localeCompare(a.onset) || b.grade - a.grade);
}

/** 次のクールを決めるときに見る有害事象。前のクールの記録と、それより前から継続しているもの。 */
export function adverseEventsBeforeCycle(
  records: AdverseEventRecord[],
  treatmentSrId: string,
  cycle: number,
): AdverseEventRecord[] {
  return sortAdverseEventsForReview(
    adverseEventsOf(records, treatmentSrId).filter((r) => r.cycle === cycle - 1 || !r.resolved),
  );
}

/**
 * 原因となった治療(「mFOLFOX6 第 2 クール」「第1コース 左乳房」。薬剤の記録は被疑薬の販売名、オーダーの記録は
 * オーダーの種別と項目)。原因が「その他」で記載が無ければ「原因不明」。
 */
export function adverseEventTreatmentLabel(
  record: Pick<AdverseEventRecord, "treatmentName" | "cycle"> & { treatmentType?: TreatmentType },
): string {
  if (record.treatmentType === "other" && !record.treatmentName) return "原因不明";
  return `${record.treatmentName}${record.cycle ? ` 第 ${record.cycle} クール` : ""}`;
}

/** 継続中(回復日が無い)を先に、Grade の高い順、発現日の新しい順。 */
export function sortAdverseEventsForReview(records: AdverseEventRecord[]): AdverseEventRecord[] {
  return [...records].sort(
    (a, b) =>
      Number(Boolean(a.resolved)) - Number(Boolean(b.resolved)) ||
      b.grade - a.grade ||
      b.onset.localeCompare(a.onset),
  );
}

/** 「末梢性感覚ニューロパチー G2」。 */
export function adverseEventLabel(record: Pick<AdverseEventRecord, "term" | "grade">): string {
  return `${record.term} G${record.grade}`;
}

