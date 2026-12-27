// 操作マニュアル(別リポジトリ fhir-client-docs)の画面写真に写す、架空の患者・職員・病棟。
//
// 撮影はブラウザの時計を SHOOTING_DATE に固定して行う(開発データの無い日にして、一覧に検証用の
// 患者が写り込まないようにする)。入院などの日付は実行日からの相対ではなく、この日を基準にする。
// fhir-client-docs の shots/lib/session.mjs の撮影日と揃える。
//
// 開発環境専用。既定の全シナリオには入れず、`--only manualShots` で明示したときだけ流す。
// 主治医は撮影の医師(医師 四郎)、看護の患者の担当看護師は撮影の看護師(看護 次郎)にする。開発の検証に使う医師は通知やホームの設定を持っていて写真に写るので、
// 撮影の医師はこのシナリオで作った、ほかで使わないアカウントにする。流すアカウントは医療従事者なら誰でもよい。
// 職員のログインは、fhir-client-docs の .env の SHOTS_<役割>_LOGIN / SHOTS_<役割>_PASSWORD が環境変数にあるときだけ作る
// (無ければ医療従事者だけ作る)。

import { upsertLoginAccount } from "../api/authClient";
import { fetchFacilitySettings, updateFacilitySettings } from "../api/facilityClient";
import { createResource, postBundle, searchResource } from "../api/fhirClient";
import {
  createSupervisorGroup,
  createSupervisorGroupMember,
  fetchSupervisorGroups,
  holidayClient,
  searchJfagyAllergens,
  searchNursingObservations,
  vaccineProductClient,
  vaccineTypeClient,
  type NursingObservation,
} from "../api/masterClient";
import { emptyAdmissionRoute } from "../fhir/admissionRouteHelpers";
import { buildAllergy, emptyAllergyForm } from "../fhir/allergyHelpers";
import type { ProblemRef } from "../fhir/conditionHelpers";
import { buildAdmissionEncounter } from "../fhir/encounterHelpers";
import {
  buildImmunizationCreateBundle,
  emptyImmunizationForm,
  emptyImmunizationRow,
  type ImmunizationOrigin,
} from "../fhir/immunizationHelpers";
import { buildOrganization, emptyOrganizationForm } from "../fhir/organizationHelpers";
import {
  buildInjectionBundle,
  emptyInjectionForm,
  emptyInjectionRp,
  isInjectionServiceRequest,
  methodForRoute,
} from "../fhir/injectionHelpers";
import {
  buildInjectionPerformBundle,
  emptyInjectionPerformForm,
  performRecordOfForm,
} from "../fhir/injectionPerformHelpers";
import {
  INJECTION_RECEIPT_TASK_CODE,
  injectionReceiptEntry,
  injectionReceiptsByOrderId,
  injectionReceiptState,
} from "../fhir/injectionReceiptHelpers";
import type { InjectionPerformRecord } from "../fhir/injectionSlotHelpers";
import { withInsulinUnit, type InsulinScaleRow } from "../fhir/insulinScaleHelpers";
import {
  buildNursingOrderBundle,
  emptyNursingOrderLine,
  type NursingItemRef,
} from "../fhir/nursingOrderHelpers";
import {
  buildNursingPerformBundle,
  emptyNursingPerformForm,
  nursingObservationInputSpec,
  type NursingObservationInputSpec,
} from "../fhir/nursingPerformHelpers";
import type { NursingScheduleValues } from "../fhir/nursingScheduleHelpers";
import type { OrderAttribution } from "../fhir/orderHeader";
import {
  buildPractitionerSaveBundle,
  createdPractitionerId,
  emptyPractitionerForm,
  type TraineeLevel,
} from "../fhir/practitionerHelpers";
import {
  buildSchedule,
  buildSlotCreateBundle,
  emptyScheduleForm,
  generateSlots,
  isWithinHorizon,
  scheduleName,
  serviceTypeCode,
  slotPatternOf,
  type SlotPattern,
} from "../fhir/scheduleHelpers";
import {
  BED_PHYSICAL_TYPE,
  WARD_PHYSICAL_TYPE,
  bedDisplayName,
  bedNumber,
  buildRoomSaveBundle,
  buildWard,
  emptyRoomForm,
  emptyWardForm,
} from "../fhir/wardHelpers";
import { resourcesOfType } from "../fhir/shared";
import { addDays } from "../lib/dates";
import {
  at,
  createdOf,
  createPatient,
  createProblem,
  departmentOf,
  DrugMaster,
  findDisease,
  LabMaster,
  labResultBundle,
  post,
  prescriptionBundle,
  requesterOf,
  SHOOTING_WARD_NAME,
  stampAuthoredOn,
  vitalEntries,
  type Named,
  type PatientSpec,
  type SeedEnv,
} from "./base";

export const SHOOTING_DATE = "2027-02-01";

const ROOM_NAME = "101";
const BED_COUNT = 2;
// 入院患者一覧・病棟マップ・ベッドスケジュールの写真で、空床への入院と転床に使う病室。撮影用データでは誰も入れない。
const SPARE_ROOM_NAME = "102";
const SPARE_BED_COUNT = 2;

const OUTPATIENT: PatientSpec = {
  familyKanji: "見本",
  givenKanji: "花子",
  familyKana: "ミホン",
  givenKana: "ハナコ",
  gender: "female",
  birthDate: "1972-04-10",
};

const INPATIENT: PatientSpec = {
  familyKanji: "見本",
  givenKanji: "太郎",
  familyKana: "ミホン",
  givenKana: "タロウ",
  gender: "male",
  birthDate: "1958-09-03",
};

// 化学療法の写真に使う外来の患者。結腸癌で、撮影日にレジメンを適用する(適用はシーンが画面で行う)。
const CHEMO_PATIENT: PatientSpec = {
  familyKanji: "見本",
  givenKanji: "次郎",
  familyKana: "ミホン",
  givenKana: "ジロウ",
  gender: "male",
  birthDate: "1963-06-15",
};

// 外来患者一覧の写真に並べる外来の患者と、入院患者一覧の写真で入院する・入院予定を入れる患者。記録は持たせず、
// 予約・受付・入院はシーンが撮影日に作って消す。
const VISIT_PATIENTS: PatientSpec[] = [
  { familyKanji: "見本", givenKanji: "健一", familyKana: "ミホン", givenKana: "ケンイチ", gender: "male", birthDate: "1984-11-20" },
  { familyKanji: "見本", givenKanji: "和子", familyKana: "ミホン", givenKana: "カズコ", gender: "female", birthDate: "1949-03-08" },
];

// 救急患者一覧の写真で救急受付する患者。受診はシーンが撮影日に作って消す。
const EMERGENCY_PATIENTS: PatientSpec[] = [
  { familyKanji: "見本", givenKanji: "勇", familyKana: "ミホン", givenKana: "イサム", gender: "male", birthDate: "1951-07-02" },
  { familyKanji: "見本", givenKanji: "秀子", familyKana: "ミホン", givenKana: "ヒデコ", gender: "female", birthDate: "1940-01-25" },
];

// ピクトグラムの写真に使う外来の患者。記録は持たせず、帯にピクトグラムを出す記録はシーンが作って消す
// (透析・化学療法などの一覧に出る記録も作るので、ほかのシーンの患者と分ける)。
const PICTOGRAM_PATIENT: PatientSpec = {
  familyKanji: "見本",
  givenKanji: "恵子",
  familyKana: "ミホン",
  givenKana: "ケイコ",
  gender: "female",
  birthDate: "1956-04-10",
};

// 予防接種の写真に使う小児の外来患者(撮影日に 1 歳 1 か月)。接種歴を持ち、撮影日の接種はシーンが登録する。
const CHILD_PATIENT: PatientSpec = {
  familyKanji: "見本",
  givenKanji: "さくら",
  familyKana: "ミホン",
  givenKana: "サクラ",
  gender: "female",
  birthDate: "2025-12-15",
};

// 小児の患者の接種歴。2・3 か月は母子健康手帳からの転記、4 か月からは自院で撮影の医師が接種した記録。
// 4 か月の小児用肺炎球菌には撮影日より前の次回接種予定日を入れ、予定超過の写真に使う。
const CHILD_IMMUNIZATIONS: {
  date: string;
  origin?: ImmunizationOrigin;
  vaccines: { type: string; dose: number; lot?: string; nextDue?: string }[];
}[] = [
  {
    date: "2026-02-16",
    origin: "record",
    vaccines: [
      { type: "dpt-ipv-hib", dose: 1 },
      { type: "pcv", dose: 1 },
      { type: "hepb", dose: 1 },
      { type: "rota", dose: 1 },
    ],
  },
  {
    date: "2026-03-16",
    origin: "record",
    vaccines: [
      { type: "dpt-ipv-hib", dose: 2 },
      { type: "pcv", dose: 2 },
      { type: "hepb", dose: 2 },
      { type: "rota", dose: 2 },
    ],
  },
  {
    date: "2026-04-20",
    vaccines: [
      { type: "dpt-ipv-hib", dose: 3, lot: "MH0420A" },
      { type: "pcv", dose: 3, lot: "MP0420B", nextDue: "2027-01-04" },
      { type: "rota", dose: 3, lot: "MR0420C" },
    ],
  },
  { date: "2026-06-15", vaccines: [{ type: "bcg", dose: 1, lot: "MB0615A" }] },
  { date: "2026-08-17", vaccines: [{ type: "hepb", dose: 3, lot: "MK0817A" }] },
];

// 小児の患者の撮影日の接種で選ぶ採用製品(種類ごとに 1 つなので、種類を選ぶと製品も入る)。
const CHILD_VACCINE_PRODUCTS = [
  { type: "mr", hotCode: "182050801", name: "乾燥弱毒生麻しん風しん混合ワクチン「タケダ」", manufacturer: "武田薬品" },
  { type: "varicella", hotCode: "182037901", name: "乾燥弱毒生水痘ワクチン「ビケン」", manufacturer: "阪大微研" },
];

// 適用の体格と、投与前チェック(白血球・血小板・総ビリルビン・クレアチニン)に使う撮影日の 2 日前の測定。
const CHEMO_WORKUP_DAYS_BEFORE = 2;
const CHEMO_VITALS = { height: 168, weight: 62.5, systolic: 128, diastolic: 78, pulse: 70 };
const CHEMO_LABS: [code: string, value: number][] = [
  ["160008010-01", 5.6],
  ["160008010-05", 218],
  ["160017010", 0.6],
  ["160019210", 0.82],
];

// 入院の見本 太郎の入院時の測定(食事の熱量の目安などに使う)。
const INPATIENT_ADMISSION_VITALS = { height: 170, weight: 64.2, systolic: 132, diastolic: 80, pulse: 74, temperature: 36.8, spo2: 97 };

// 看護の写真に使う入院の患者。誤嚥性肺炎で撮影日の 3 日前に入院し、2 型糖尿病がある。看護指示(指示受け済み)と
// 抗菌薬の点滴を持ち、入院日から撮影日の朝(深夜勤の 8 時前)までの実施を記録してある。撮影日のそれより後の予定は
// 未実施のまま残す。看護のシーンは撮影日に自分で作った記録だけを消して使う(オーダーを丸ごと消すシーンでは使わない)。
const NURSING_PATIENT: PatientSpec = {
  familyKanji: "見本",
  givenKanji: "秋子",
  familyKana: "ミホン",
  givenKana: "アキコ",
  gender: "female",
  birthDate: "1946-10-08",
};
const NURSING_ADMISSION_DAYS_BEFORE = 3;
const NURSING_ADMISSION_TIME = "09:30";
const NURSING_PATIENT_BODY = { height: 148, weight: 46.5 };

// 撮影日は、この時刻より前の予定(深夜勤の分)だけを実施済みにする。
const NURSING_SHOOTING_DAY_DONE_BEFORE = "08:00";

// 入院日から撮影日の朝までの測定の値。[日][予定の何回目か](日は入院日を 0 とする)。熱が下がっていく経過にする。
const NURSING_TEMPERATURE = [["", "38.4", "38.1"], ["37.9", "37.8", "37.6"], ["37.4", "37.2", "37.1"], ["36.9"]];
const NURSING_PULSE = [["", "102", "98"], ["94", "92", "88"], ["86", "84", "80"], ["78"]];
const NURSING_BLOOD_PRESSURE = [["", "138/76", "134/78"], ["130/74", "128/72", "126/74"], ["124/70", "122/72", "120/70"], ["118/68"]];
const NURSING_SPO2 = [["", "92", "93"], ["93", "94", "94"], ["95", "96", "96"], ["97"]];
const NURSING_GLUCOSE = [["", "212", "238", "196"], ["168", "224", "205", "182"], ["152", "198", "186", "170"], ["148"]];

const THREE_TIMES: NursingScheduleValues = { kind: "daily", timesPerDay: 3, times: ["06:00", "14:00", "20:00"] };

interface StandingNursingOrder {
  /** 看護観察の管理番号、看護行為は 16 桁コード。null は自由記載。 */
  observation?: string;
  act?: { code16: string; manageNo: string; display: string };
  text?: string;
  schedule: NursingScheduleValues;
  condition?: string;
  /** 対象プロブレム(0: 誤嚥性肺炎、1: 2 型糖尿病)。 */
  problem: 0 | 1;
  /** 入院日から数えた日と、その日の予定の何回目かから、記録する値。空なら記録しない。行為は "done"。 */
  value: (day: number, slot: number) => string;
}

const STANDING_NURSING_ORDERS: StandingNursingOrder[] = [
  { observation: "31001368", schedule: THREE_TIMES, problem: 0, value: (d, s) => NURSING_TEMPERATURE[d]?.[s] ?? "" },
  { observation: "31001390", schedule: THREE_TIMES, problem: 0, value: (d, s) => NURSING_PULSE[d]?.[s] ?? "" },
  { observation: "31002365", schedule: THREE_TIMES, problem: 0, value: (d, s) => NURSING_BLOOD_PRESSURE[d]?.[s] ?? "" },
  {
    observation: "31000001",
    schedule: THREE_TIMES,
    condition: "90%未満で報告",
    problem: 0,
    value: (d, s) => NURSING_SPO2[d]?.[s] ?? "",
  },
  {
    observation: "31000303",
    schedule: { kind: "times", times: ["07:30", "11:30", "17:30", "21:00"] },
    condition: "70未満・300以上で報告",
    problem: 1,
    value: (d, s) => NURSING_GLUCOSE[d]?.[s] ?? "",
  },
  {
    act: { code16: "A001B001C011D000", manageNo: "12000020", display: "口腔清拭" },
    schedule: { kind: "daily", timesPerDay: 3, times: ["08:30", "12:30", "18:30"] },
    problem: 0,
    value: () => "done",
  },
  { text: "安静度: 病棟内歩行(付き添い)", schedule: null, problem: 0, value: () => "" },
];

// 血糖スケールのインスリン(ヒューマリンR)。撮影日から 7 日、毎食前に血糖値で単位を決める(血糖インスリンの写真に使う)。
const NURSING_INSULIN = "620008909";
const NURSING_INSULIN_TIMES = ["07:30", "11:30", "17:30"];
const NURSING_INSULIN_DAYS = 7;
const NURSING_INSULIN_SCALE: InsulinScaleRow[] = [
  { low: "", high: "150", condition: "", dose: "0", note: "" },
  { low: "151", high: "200", condition: "", dose: "2", note: "" },
  { low: "201", high: "250", condition: "", dose: "4", note: "" },
  { low: "251", high: "300", condition: "", dose: "6", note: "" },
  { low: "301", high: "", condition: "", dose: "8", note: "Drコール" },
];

// 抗菌薬の点滴(スルバクタム・アンピシリン)。入院日から 7 日、1 日 2 回。
const NURSING_ANTIBIOTIC = "620004776";
const NURSING_ANTIBIOTIC_TIMES = ["10:00", "22:00"];
const NURSING_ANTIBIOTIC_DAYS = 7;

interface StaffSpec {
  familyKanji: string;
  givenKanji: string;
  familyKana: string;
  givenKana: string;
  roleCode: string;
  department: string;
  /** ログインの ID とパスワードを読む環境変数の役割(SHOTS_<役割>_LOGIN / SHOTS_<役割>_PASSWORD)。 */
  account: string;
  /** 研修区分。研修医は指導医のカウンターサインの対象になる。 */
  traineeLevel?: TraineeLevel;
}

const DOCTOR: StaffSpec = {
  familyKanji: "医師",
  givenKanji: "四郎",
  familyKana: "イシ",
  givenKana: "シロウ",
  roleCode: "doctor",
  department: "内科",
  account: "DOCTOR",
};

const RESIDENT: StaffSpec = {
  familyKanji: "研修",
  givenKanji: "五郎",
  familyKana: "ケンシュウ",
  givenKana: "ゴロウ",
  roleCode: "doctor",
  department: "内科",
  account: "RESIDENT",
  traineeLevel: "resident",
};

// 撮影の看護師。看護の患者の担当看護師で、指示受けと実施の記録の記録者。
const NURSE: StaffSpec = {
  familyKanji: "看護",
  givenKanji: "次郎",
  familyKana: "カンゴ",
  givenKana: "ジロウ",
  roleCode: "nurse",
  department: "内科",
  account: "NURSE",
};

// 看護サマリーを承認する看護師(書いた人と別の看護職でないと承認できない)。
const HEAD_NURSE: StaffSpec = {
  familyKanji: "看護",
  givenKanji: "夏子",
  familyKana: "カンゴ",
  givenKana: "ナツコ",
  roleCode: "nurse",
  department: "内科",
  account: "HEAD_NURSE",
};

// 研修医のカルテ承認の写真に使う。指導医は撮影の医師。
const SUPERVISOR_GROUP_NAME = "見本 内科研修";

const STAFF: StaffSpec[] = [
  DOCTOR,
  RESIDENT,
  NURSE,
  HEAD_NURSE,
  // 診療記録の代行入力の写真で、撮影の医師の記録を書く医師事務作業補助者。
  {
    familyKanji: "事務",
    givenKanji: "梅子",
    familyKana: "ジム",
    givenKana: "ウメコ",
    roleCode: "medical-clerk",
    department: "内科",
    account: "CLERK",
  },
  {
    familyKanji: "薬剤",
    givenKanji: "三郎",
    familyKana: "ヤクザイ",
    givenKana: "サブロウ",
    roleCode: "pharmacist",
    department: "薬剤部",
    account: "PHARMACIST",
  },
  // 検査部の写真(検体検査一覧・到着確認・結果取込)を撮る臨床検査技師。
  {
    familyKanji: "検査",
    givenKanji: "春子",
    familyKana: "ケンサ",
    givenKana: "ハルコ",
    roleCode: "medical-technologist",
    department: "臨床検査科",
    account: "LAB_TECH",
  },
  // 病理の写真で診断レポートを書く病理医。
  {
    familyKanji: "病理",
    givenKanji: "六郎",
    familyKana: "ビョウリ",
    givenKana: "ロクロウ",
    roleCode: "doctor",
    department: "病理診断科",
    account: "PATHOLOGIST",
  },
  // 放射線部の写真(放射線検査の実施入力・放射線治療カレンダー)を撮る診療放射線技師。
  {
    familyKanji: "放射",
    givenKanji: "七郎",
    familyKana: "ホウシャ",
    givenKana: "シチロウ",
    roleCode: "radiological-technologist",
    department: "放射線科",
    account: "RAD_TECH",
  },
  // 放射線検査の読影レポートを書く放射線科医。
  {
    familyKanji: "読影",
    givenKanji: "八郎",
    familyKana: "ドクエイ",
    givenKana: "ハチロウ",
    roleCode: "doctor",
    department: "放射線科",
    account: "RADIOLOGIST",
  },
  // 手術の写真で麻酔科医に立ち、麻酔チャートと術前診察を書く麻酔科医。
  {
    familyKanji: "麻酔",
    givenKanji: "九郎",
    familyKana: "マスイ",
    givenKana: "クロウ",
    roleCode: "doctor",
    department: "麻酔科",
    account: "ANESTHESIOLOGIST",
  },
  // リハビリ一覧で実施を記録する理学療法士。
  {
    familyKanji: "理学",
    givenKanji: "冬子",
    familyKana: "リガク",
    givenKana: "フユコ",
    roleCode: "physio",
    department: "リハビリテーション科",
    account: "THERAPIST",
  },
  // 透析一覧で透析の記録を付ける臨床工学技士。
  {
    familyKanji: "工学",
    givenKanji: "十郎",
    familyKana: "コウガク",
    givenKana: "ジュウロウ",
    roleCode: "clinical-engineer",
    department: "血液透析科",
    account: "CLINICAL_ENGINEER",
  },
  // 栄養指導・食事・栄養管理の写真を撮る管理栄養士。
  {
    familyKanji: "栄養",
    givenKanji: "桃子",
    familyKana: "エイヨウ",
    givenKana: "モモコ",
    roleCode: "dietitian",
    department: "栄養指導科",
    account: "DIETITIAN",
  },
  // 地域連携の台帳を回す地域連携室の職員(社会福祉士)。
  {
    familyKanji: "連携",
    givenKanji: "菊子",
    familyKana: "レンケイ",
    givenKana: "キクコ",
    roleCode: "social-worker",
    department: "地域医療連携部",
    account: "LIAISON",
  },
];

// 外来の見本 花子の受診歴(カルテの見方の写真に使う)。高血圧症で 4 週ごとに通い、アムロジピンを出している。
const AMLODIPINE_5MG = "620007818";
const AFTER_BREAKFAST = "１日１回朝食後　服用";
const OUTPATIENT_VISITS = [
  { daysBefore: 56, systolic: 148, diastolic: 92, pulse: 76, weight: 58.4 },
  { daysBefore: 28, systolic: 136, diastolic: 84, pulse: 72, weight: 58.1 },
];

const PHYSICAL_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/location-physical-type";

// 撮影の医師の診察予約の枠。平日午前の 15 分枠で、撮影日から 8 週ぶん。
const SCHEDULE_NAME = "内科 午前";
const SCHEDULE_PATTERN: SlotPattern = {
  weekdays: [1, 2, 3, 4, 5],
  blocks: [{ start: "09:00", end: "12:00" }],
  durationMinutes: 15,
  capacity: 1,
};
const SCHEDULE_WEEKS = 8;

// 部門の予約(検査・リハビリ・栄養指導・透析)の写真に使う枠。開発環境の部門の枠表に、撮影日から 4 週ぶんの枠を足す。
const DEPARTMENT_SERVICE_TYPES = ["exam", "rehab", "nutrition-guidance", "dialysis"];
const DEPARTMENT_SLOT_WEEKS = 4;

// 地域連携の写真に使う連携先の医療機関(架空)。
const PARTNER_CLINIC = {
  name: "見本内科クリニック",
  phone: "03-0000-1234",
  postalCode: "100-0000",
  addressText: "東京都見本区見本町 1-2-3",
};

// 外注検査の写真に使う検体検査の外注先(架空)。施設の既定の外注先にする。
const CLINICAL_LAB = {
  name: "見本検査センター",
  phone: "03-0000-5678",
  postalCode: "100-0000",
  addressText: "東京都見本区見本町 4-5-6",
};

export async function seedManualShots(env: SeedEnv): Promise<void> {
  const selfOrganizationId = (await fetchFacilitySettings()).self_organization_id ?? "";
  const staff = [];
  for (const spec of STAFF) staff.push(await ensureStaff(env, spec, selfOrganizationId));
  const doctor = staff[STAFF.indexOf(DOCTOR)];
  const nurse = staff[STAFF.indexOf(NURSE)];
  await ensureSupervisorGroup(env, doctor, staff[STAFF.indexOf(RESIDENT)]);
  const { ward, beds } = await ensureWard(env, selfOrganizationId);
  await ensureDoctorSchedule(env, doctor);
  await ensureDepartmentSlots(env);
  await ensurePartnerClinic(env);
  await ensureClinicalLab(env);

  const outpatient = await createPatient(env, OUTPATIENT);
  if (outpatient?.id) await addDrugAllergy(env, outpatient.id);
  await ensureOutpatientHistory(env, doctor);

  await createPatient(env, CHEMO_PATIENT);
  await ensureChemoWorkup(env, doctor);
  for (const spec of [...VISIT_PATIENTS, ...EMERGENCY_PATIENTS, PICTOGRAM_PATIENT]) await createPatient(env, spec);
  await createPatient(env, CHILD_PATIENT);
  await ensureChildImmunizations(env, doctor);
  await ensureChildVaccineProducts(env);

  const inpatient = await createPatient(env, INPATIENT);
  if (inpatient?.id) {
    const bed = beds[0];
    const department = departmentOf(env, "内科");
    const encounter = buildAdmissionEncounter(
      inpatient,
      {
        bedId: bed.id,
        bedLabel: bed.label,
        departmentName: department.name,
        practitionerName: doctor.name,
        nurses: [],
      },
      {
        departmentId: department.id,
        practitionerId: doctor.id,
        nurseIds: [],
        admissionDate: `${addDays(SHOOTING_DATE, -4)}T10:00`,
        note: "",
        route: emptyAdmissionRoute(),
      },
    );
    await createResource(encounter);
    env.log(`${INPATIENT.familyKanji} ${INPATIENT.givenKanji} を ${bed.label} に入院(${addDays(SHOOTING_DATE, -4)}〜)`);
  }
  await ensureInpatientRecords(env);

  const nursingPatient = await createPatient(env, NURSING_PATIENT);
  if (nursingPatient?.id) {
    const bed = beds[1] ?? beds[0];
    const department = departmentOf(env, "内科");
    const admitted = addDays(SHOOTING_DATE, -NURSING_ADMISSION_DAYS_BEFORE);
    const encounter = buildAdmissionEncounter(
      nursingPatient,
      { bedId: bed.id, bedLabel: bed.label, departmentName: department.name, practitionerName: doctor.name, nurses: [nurse] },
      {
        departmentId: department.id,
        practitionerId: doctor.id,
        nurseIds: [nurse.id],
        admissionDate: `${admitted}T${NURSING_ADMISSION_TIME}`,
        note: "",
        route: emptyAdmissionRoute(),
      },
    );
    await createResource(encounter);
    env.log(`${NURSING_PATIENT.familyKanji} ${NURSING_PATIENT.givenKanji} を ${bed.label} に入院(${admitted}〜)`);
  }
  await ensureNursingRecords(env, doctor, nurse, ward);
  await ensureNursingInsulin(env, doctor, ward);
  await ensureNursingInjectionReceipts(env, nurse);
}

/** 看護の患者の注射を、出した日時に指示受け済みにする。いまの指示を受けているオーダーはそのまま。 */
async function ensureNursingInjectionReceipts(env: SeedEnv, nurse: Named): Promise<void> {
  const patient = await findPatient(NURSING_PATIENT);
  if (!patient?.id) return;
  const { data: orderBundle } = await searchResource<fhir4.ServiceRequest>(
    "ServiceRequest",
    new URLSearchParams({ patient: patient.id, status: "active", _count: "500" }),
  );
  const orders = resourcesOfType<fhir4.ServiceRequest>(orderBundle, "ServiceRequest").filter(isInjectionServiceRequest);
  const { data: taskBundle } = await searchResource<fhir4.Task>(
    "Task",
    new URLSearchParams({ patient: patient.id, code: INJECTION_RECEIPT_TASK_CODE.code, _count: "500" }),
  );
  const receipts = injectionReceiptsByOrderId(resourcesOfType<fhir4.Task>(taskBundle, "Task"));
  const entries = orders.flatMap((order) => {
    const receipt = receipts.get(order.id ?? "");
    if (injectionReceiptState(order, receipt, undefined) === "accepted") return [];
    const entry = injectionReceiptEntry(order, receipt, { practitionerId: nurse.id, display: nurse.name });
    return stampTasks({ resourceType: "Bundle", type: "transaction", entry: [entry] }, order.authoredOn ?? "").entry ?? [];
  });
  if (entries.length === 0) return;
  await post({ resourceType: "Bundle", type: "transaction", entry: entries });
  env.log(`${NURSING_PATIENT.familyKanji} ${NURSING_PATIENT.givenKanji} の注射 ${entries.length} 件を指示受け済みに`);
}

/** 看護の患者の血糖スケールのインスリン。撮影日から始まる指示で、まだ無いときだけ作る。 */
async function ensureNursingInsulin(env: SeedEnv, doctor: Named, ward: Named): Promise<void> {
  const patient = await findPatient(NURSING_PATIENT);
  if (!patient?.id) return;
  const name = `${NURSING_PATIENT.familyKanji} ${NURSING_PATIENT.givenKanji}`;
  const { data: requests } = await searchResource<fhir4.MedicationRequest>(
    "MedicationRequest",
    new URLSearchParams({ patient: patient.id, code: NURSING_INSULIN, _summary: "count" }),
  );
  if (requests.total) {
    env.log(`${name} はインスリンの指示があるので作りません`);
    return;
  }
  const { data: encounters } = await searchResource<fhir4.Encounter>(
    "Encounter",
    new URLSearchParams({ patient: patient.id, status: "in-progress" }),
  );
  const encounterId = encounters.entry?.find((e) => e.resource?.resourceType === "Encounter")?.resource?.id;
  const { data: conditions } = await searchResource<fhir4.Condition>("Condition", new URLSearchParams({ patient: patient.id }));
  const diabetes = conditions.entry?.map((e) => e.resource).find((c) => c?.code?.text === "２型糖尿病");
  const department = departmentOf(env, "内科");
  const requester: OrderAttribution = { ...requesterOf(env, department, doctor), wardId: ward.id, wardName: ward.name, encounterId };
  const drugs = new DrugMaster();
  await drugs.load([NURSING_INSULIN], []);
  const values = {
    ...emptyInjectionForm(diabetes?.id ? { conditionId: diabetes.id, display: "#2 ２型糖尿病" } : null, "inpatient"),
    startDate: SHOOTING_DATE,
    endDate: addDays(SHOOTING_DATE, NURSING_INSULIN_DAYS - 1),
    rps: [
      {
        ...emptyInjectionRp,
        usageType: "one-shot" as const,
        routeCode: "SC",
        methodCode: methodForRoute("SC", ""),
        times: NURSING_INSULIN_TIMES.map((time) => ({ start: time, end: "" })),
        medicines: [
          {
            medicine: withInsulinUnit(drugs.medicine(NURSING_INSULIN)),
            dose: "",
            comment: "",
            insulinScale: { kind: "glucose" as const, rows: NURSING_INSULIN_SCALE },
          },
        ],
      },
    ],
  };
  const orderedAt = at(addDays(SHOOTING_DATE, -1), "16:00");
  await post(stampTasks(stampAuthoredOn(buildInjectionBundle(values, patient.id, requester), orderedAt), orderedAt));
  env.log(`${name} に血糖スケールのインスリン(${SHOOTING_DATE}〜)を登録`);
}

/**
 * 看護の患者の病名・入院時の身長と体重・看護指示・抗菌薬の点滴と、入院日から撮影日の前日までの実施の記録。
 * 病名がまだ無いときだけ作る(撮影日の記録はシーンが作って消す)。
 */
async function ensureNursingRecords(env: SeedEnv, doctor: Named, nurse: Named, ward: Named): Promise<void> {
  const patient = await findPatient(NURSING_PATIENT);
  if (!patient?.id) return;
  const patientId = patient.id;
  const name = `${NURSING_PATIENT.familyKanji} ${NURSING_PATIENT.givenKanji}`;
  const { data: conditions } = await searchResource<fhir4.Condition>(
    "Condition",
    new URLSearchParams({ patient: patientId, _summary: "count" }),
  );
  if (conditions.total) {
    env.log(`${name} は病名があるので看護の記録を作りません`);
    return;
  }
  const { data: encounters } = await searchResource<fhir4.Encounter>(
    "Encounter",
    new URLSearchParams({ patient: patientId, status: "in-progress" }),
  );
  const encounterId = encounters.entry?.find((e) => e.resource?.resourceType === "Encounter")?.resource?.id;
  if (!encounterId) throw new Error(`${name} の入院が見つかりません`);

  const admitted = addDays(SHOOTING_DATE, -NURSING_ADMISSION_DAYS_BEFORE);
  const problems: ProblemRef[] = [
    await createProblem(patientId, 1, { disease: await findDisease("誤嚥性肺炎"), start: admitted }),
    await createProblem(patientId, 2, { disease: await findDisease("２型糖尿病"), start: addDays(SHOOTING_DATE, -3650) }),
  ];
  const department = departmentOf(env, "内科");
  await post({
    resourceType: "Bundle",
    type: "transaction",
    entry: vitalEntries(patientId, department, at(admitted, "10:00"), NURSING_PATIENT_BODY),
  });

  const requester: OrderAttribution = {
    ...requesterOf(env, department, doctor),
    wardId: ward.id,
    wardName: ward.name,
    encounterId,
  };
  const orders = await createStandingNursingOrders(patientId, requester, encounterId, problems, nurse, admitted);
  await recordNursingPerforms(orders, nurse, admitted);
  await createAntibiotic(patientId, requester, problems[0], nurse, admitted);
  env.log(`${name} に病名・看護指示 ${orders.length} 件・抗菌薬の点滴と ${admitted}〜${SHOOTING_DATE} の朝の実施を登録`);
}

/** 継続中の看護指示を、入院日に指示受け済みで出す。対象プロブレムごとに 1 回の登録にする。 */
async function createStandingNursingOrders(
  patientId: string,
  requester: OrderAttribution,
  encounterId: string,
  problems: ProblemRef[],
  nurse: Named,
  admitted: string,
): Promise<{ spec: StandingNursingOrder; order: fhir4.ServiceRequest; master?: NursingObservation }[]> {
  const masters = new Map<string, NursingObservation>();
  for (const spec of STANDING_NURSING_ORDERS) {
    if (!spec.observation) continue;
    const { items } = await searchNursingObservations({ manage_no: spec.observation, per: 1 });
    if (!items[0]) throw new Error(`看護観察マスタに ${spec.observation} がありません`);
    masters.set(spec.observation, items[0]);
  }
  const created: { spec: StandingNursingOrder; order: fhir4.ServiceRequest; master?: NursingObservation }[] = [];
  for (const problemIndex of [0, 1] as const) {
    const specs = STANDING_NURSING_ORDERS.filter((spec) => spec.problem === problemIndex);
    const lines = specs.map((spec) => {
      const master = spec.observation ? masters.get(spec.observation) : undefined;
      const item: NursingItemRef = master
        ? { kind: "observation", manageNo: master.manage_no, display: master.name }
        : spec.act
          ? { kind: "act", ...spec.act }
          : null;
      return {
        ...emptyNursingOrderLine(),
        item,
        text: master?.name ?? spec.act?.display ?? spec.text ?? "",
        schedule: spec.schedule,
        condition: spec.condition ?? "",
        startDate: admitted,
      };
    });
    const bundle = buildNursingOrderBundle({ lines, problem: problems[problemIndex] }, patientId, requester, encounterId, {
      practitionerId: nurse.id,
      display: nurse.name,
    });
    const ids = await post(stampTasks(stampAuthoredOn(bundle, at(admitted, NURSING_ADMISSION_TIME)), at(admitted, NURSING_ADMISSION_TIME)));
    const orders = (await createdOf(ids, "ServiceRequest")) as fhir4.ServiceRequest[];
    // 応答の順は登録の順。指示の文言で突き合わせる。
    for (const spec of specs) {
      const master = spec.observation ? masters.get(spec.observation) : undefined;
      const text = master?.name ?? spec.act?.display ?? spec.text ?? "";
      const order = orders.find((o) => o.code?.text === text || o.code?.coding?.some((c) => c.display === text));
      if (!order) throw new Error(`看護指示「${text}」が作れませんでした`);
      created.push({ spec, order, master });
    }
  }
  return created;
}

/** 入院日から撮影日の朝まで、予定の時刻ごとに 1 回の記録(その時刻の指示をまとめて)を入れる。 */
async function recordNursingPerforms(
  orders: { spec: StandingNursingOrder; order: fhir4.ServiceRequest; master?: NursingObservation }[],
  nurse: Named,
  admitted: string,
): Promise<void> {
  const specs = new Map<string, NursingObservationInputSpec>(
    orders.map(({ order, master }) => [order.id ?? "", nursingObservationInputSpec(master)]),
  );
  const entries: fhir4.BundleEntry[] = [];
  for (let day = 0; day <= NURSING_ADMISSION_DAYS_BEFORE; day++) {
    const date = addDays(admitted, day);
    const slots = new Map<string, { order: fhir4.ServiceRequest; value: string }[]>();
    for (const { spec, order } of orders) {
      const times = spec.schedule && "times" in spec.schedule ? spec.schedule.times : [];
      times.forEach((time, slot) => {
        if (day === 0 && time <= NURSING_ADMISSION_TIME) return;
        if (date === SHOOTING_DATE && time >= NURSING_SHOOTING_DAY_DONE_BEFORE) return;
        const value = spec.value(day, slot);
        if (!value) return;
        slots.set(time, [...(slots.get(time) ?? []), { order, value }]);
      });
    }
    for (const [time, items] of slots) {
      const targets = items.map((item) => item.order);
      const values = { ...emptyNursingPerformForm(targets, `${date}T${time}`), performerId: nurse.id, performerName: nurse.name };
      for (const { order, value } of items) {
        const id = order.id ?? "";
        if (values.acts[id]) values.acts[id] = { done: true, note: "" };
        else values.observations[id] = { values: value.includes("/") ? (value.split("/") as [string, string]) : [value, ""], note: "" };
      }
      entries.push(...(buildNursingPerformBundle(values, targets, specs).entry ?? []));
    }
  }
  for (let i = 0; i < entries.length; i += 100) {
    await post({ resourceType: "Bundle", type: "transaction", entry: entries.slice(i, i + 100) });
  }
}

/** 抗菌薬の点滴を入院日から出し、撮影日の前日までの回を実施済みにする。 */
async function createAntibiotic(
  patientId: string,
  requester: OrderAttribution,
  problem: ProblemRef,
  nurse: Named,
  admitted: string,
): Promise<void> {
  const drugs = new DrugMaster();
  await drugs.load([NURSING_ANTIBIOTIC], []);
  const values = {
    ...emptyInjectionForm(problem, "inpatient"),
    startDate: admitted,
    endDate: addDays(admitted, NURSING_ANTIBIOTIC_DAYS - 1),
    rps: [
      {
        ...emptyInjectionRp,
        usageType: "drip" as const,
        routeCode: "IV",
        methodCode: "30",
        lineCode: "peripheral",
        rate: "200",
        times: NURSING_ANTIBIOTIC_TIMES.map((time) => ({ start: time, end: "" })),
        medicines: [{ medicine: drugs.medicine(NURSING_ANTIBIOTIC), dose: "1", comment: "" }],
      },
    ],
  };
  const orderedAt = at(admitted, NURSING_ADMISSION_TIME);
  const ids = await post(stampTasks(stampAuthoredOn(buildInjectionBundle(values, patientId, requester), orderedAt), orderedAt));
  const orders = (await createdOf(ids, "ServiceRequest")) as fhir4.ServiceRequest[];
  const requests = (await createdOf(ids, "MedicationRequest")) as fhir4.MedicationRequest[];
  const entries: fhir4.BundleEntry[] = [];
  for (const order of orders) {
    const day = order.occurrenceDateTime?.slice(0, 10) ?? "";
    if (!day || day >= SHOOTING_DATE) continue;
    const own = requests.filter((mr) => mr.basedOn?.some((ref) => ref.reference === `ServiceRequest/${order.id}`));
    const performs: InjectionPerformRecord[] = [];
    NURSING_ANTIBIOTIC_TIMES.forEach((time) => {
      const perform = {
        ...emptyInjectionPerformForm(order, own, performs, { startedAt: `${day}T${time}` }),
        performerId: nurse.id,
        performerName: nurse.name,
      };
      const bundle = buildInjectionPerformBundle(perform, order, own, undefined, performs);
      performs.push(performRecordOfForm(perform));
      entries.push(...(stampTasks(bundle, at(day, time)).entry ?? []));
    });
  }
  if (entries.length) await post({ resourceType: "Bundle", type: "transaction", entry: entries });
}

/** 組み立て関数が「いま」を入れる Task の日時(指示受けや進捗の日時として画面に出る)を、記録の日時に合わせる。 */
function stampTasks(bundle: fhir4.Bundle, dateTime: string): fhir4.Bundle {
  for (const entry of bundle.entry ?? []) {
    const task = entry.resource as fhir4.Task | undefined;
    if (task?.resourceType !== "Task") continue;
    if (!task.id) task.authoredOn = dateTime;
    task.lastModified = dateTime;
    if (task.executionPeriod?.start) task.executionPeriod.start = dateTime;
    if (task.executionPeriod?.end) task.executionPeriod.end = dateTime;
  }
  return bundle;
}

/** 氏名と生年月日で登録済みの患者を引く。 */
async function findPatient(spec: PatientSpec): Promise<fhir4.Patient | undefined> {
  const { data } = await searchResource<fhir4.Patient>(
    "Patient",
    new URLSearchParams({ family: spec.familyKanji, given: spec.givenKanji, birthdate: spec.birthDate }),
  );
  return (data.entry ?? [])
    .map((entry) => entry.resource)
    .find(
      (p) =>
        p?.birthDate === spec.birthDate &&
        p.name?.some((n) => n.family === spec.familyKanji && n.given?.includes(spec.givenKanji)),
    );
}

/** 外来の患者の病名と受診歴。プロブレムがまだ無いときだけ作る。依頼医師は撮影の医師。 */
async function ensureOutpatientHistory(env: SeedEnv, doctor: Named): Promise<void> {
  const patient = await findPatient(OUTPATIENT);
  if (!patient?.id) return;
  const { data } = await searchResource<fhir4.Condition>("Condition", new URLSearchParams({ patient: patient.id }));
  if (data.entry?.length) {
    env.log(`${OUTPATIENT.familyKanji} ${OUTPATIENT.givenKanji} は病名があるので受診歴を作りません`);
    return;
  }
  const department = departmentOf(env, "内科");
  const requester = requesterOf(env, department, doctor);
  const drugs = new DrugMaster();
  await drugs.load([AMLODIPINE_5MG], [AFTER_BREAKFAST]);
  const firstVisit = addDays(SHOOTING_DATE, -OUTPATIENT_VISITS[0].daysBefore);
  const hypertension = await createProblem(patient.id, 1, {
    disease: await findDisease("高血圧症"),
    start: firstVisit,
  });
  for (const visit of OUTPATIENT_VISITS) {
    const date = addDays(SHOOTING_DATE, -visit.daysBefore);
    const rx = prescriptionBundle(
      drugs,
      patient.id,
      requester,
      date,
      [{ usage: AFTER_BREAKFAST, days: 28, medicines: [[AMLODIPINE_5MG, 1]] }],
      hypertension,
    );
    const { daysBefore: _, ...values } = visit;
    await post({
      resourceType: "Bundle",
      type: "transaction",
      entry: [...(rx.entry ?? []), ...vitalEntries(patient.id, department, at(date, "09:30"), values)],
    });
  }
  env.log(`${OUTPATIENT.familyKanji} ${OUTPATIENT.givenKanji} に高血圧症と受診 ${OUTPATIENT_VISITS.length} 回を登録`);
}

/** 小児の患者の接種歴。接種記録がまだ無いときだけ作る。 */
async function ensureChildImmunizations(env: SeedEnv, doctor: Named): Promise<void> {
  const patient = await findPatient(CHILD_PATIENT);
  if (!patient?.id) return;
  const { data } = await searchResource<fhir4.Immunization>("Immunization", new URLSearchParams({ patient: patient.id }));
  if (data.entry?.length) {
    env.log(`${CHILD_PATIENT.familyKanji} ${CHILD_PATIENT.givenKanji} は接種記録があるので接種歴を作りません`);
    return;
  }
  const { items: types } = await vaccineTypeClient.search({ per: 100 });
  const department = departmentOf(env, "小児科", "内科");
  for (const visit of CHILD_IMMUNIZATIONS) {
    const transcribed = visit.origin !== undefined;
    const visitTypes = visit.vaccines.map((vaccine) => {
      const type = types.find((t) => t.code === vaccine.type);
      if (!type) throw new Error(`ワクチン種類 ${vaccine.type} がマスタにありません`);
      return type;
    });
    const values = {
      ...emptyImmunizationForm(transcribed ? visit.date : `${visit.date}T10:00`),
      ...(transcribed
        ? { transcribed: true, origin: visit.origin as ImmunizationOrigin }
        : { performerId: doctor.id, performerName: doctor.name, screenerId: doctor.id, screenerName: doctor.name }),
      rows: visit.vaccines.map((vaccine, index) => ({
        ...emptyImmunizationRow(),
        typeCode: vaccine.type,
        doseNumber: String(vaccine.dose),
        program: visitTypes[index].program ?? "",
        routeCode: transcribed ? "" : (visitTypes[index].route ?? ""),
        lotNumber: vaccine.lot ?? "",
        nextDue: vaccine.nextDue ?? "",
      })),
    };
    await post(
      buildImmunizationCreateBundle(values, visitTypes, {
        patientId: patient.id,
        department: { departmentId: department.id, departmentName: department.name },
        recorded: at(visit.date, "10:00"),
      }),
    );
  }
  env.log(`${CHILD_PATIENT.familyKanji} ${CHILD_PATIENT.givenKanji} に接種歴 ${CHILD_IMMUNIZATIONS.length} 回を登録`);
}

/** 小児の患者の撮影日の接種で選ぶ採用製品。種類にその製品がまだ無いときだけ足す。 */
async function ensureChildVaccineProducts(env: SeedEnv): Promise<void> {
  const { items: types } = await vaccineTypeClient.search({ per: 100 });
  for (const spec of CHILD_VACCINE_PRODUCTS) {
    const type = types.find((t) => t.code === spec.type);
    if (!type) throw new Error(`ワクチン種類 ${spec.type} がマスタにありません`);
    if (type.products.some((p) => p.hot_code === spec.hotCode)) continue;
    await vaccineProductClient.create({
      vaccine_type_id: type.id,
      hot_code: spec.hotCode,
      name: spec.name,
      manufacturer: spec.manufacturer,
    });
    env.log(`ワクチン種類 ${type.name} に採用製品 ${spec.name} を追加`);
  }
}

/** 化学療法の患者の病名と、適用前の体格・検査値。プロブレムがまだ無いときだけ作る。 */
async function ensureChemoWorkup(env: SeedEnv, doctor: Named): Promise<void> {
  const patient = await findPatient(CHEMO_PATIENT);
  if (!patient?.id) return;
  const name = `${CHEMO_PATIENT.familyKanji} ${CHEMO_PATIENT.givenKanji}`;
  const { data } = await searchResource<fhir4.Condition>("Condition", new URLSearchParams({ patient: patient.id }));
  if (data.entry?.length) {
    env.log(`${name} は病名があるので体格と検査値を作りません`);
    return;
  }
  const department = departmentOf(env, "内科");
  const date = addDays(SHOOTING_DATE, -CHEMO_WORKUP_DAYS_BEFORE);
  await createProblem(patient.id, 1, { disease: await findDisease("結腸癌"), start: addDays(SHOOTING_DATE, -42) });
  const labs = new LabMaster();
  await labs.load(CHEMO_LABS.map(([code]) => code));
  const labBundle = labResultBundle({ ...env, practitioner: doctor }, labs, patient, department, date, CHEMO_LABS);
  await post({
    resourceType: "Bundle",
    type: "transaction",
    entry: [...(labBundle?.entry ?? []), ...vitalEntries(patient.id, department, at(date, "09:30"), CHEMO_VITALS)],
  });
  env.log(`${name} に結腸癌と ${date} の体格・検査値を登録`);
}

/**
 * 入院の患者の病名(早期胃癌。胃 ESD のクリニカルパスの対象病名)と、入院時の身長・体重・バイタル。
 * それぞれ、まだ無いときだけ作る。
 */
async function ensureInpatientRecords(env: SeedEnv): Promise<void> {
  const patient = await findPatient(INPATIENT);
  if (!patient?.id) return;
  const name = `${INPATIENT.familyKanji} ${INPATIENT.givenKanji}`;
  const { data: conditions } = await searchResource<fhir4.Condition>(
    "Condition",
    new URLSearchParams({ patient: patient.id, _summary: "count" }),
  );
  if (!conditions.total) {
    await createProblem(patient.id, 1, { disease: await findDisease("早期胃癌"), start: addDays(SHOOTING_DATE, -18) });
    env.log(`${name} に早期胃癌を登録`);
  }
  const { data } = await searchResource<fhir4.Observation>(
    "Observation",
    new URLSearchParams({ patient: patient.id, category: "vital-signs", _summary: "count" }),
  );
  if (data.total) {
    env.log(`${name} は測定があるので入院時のバイタルを作りません`);
    return;
  }
  const department = departmentOf(env, "内科");
  const dateTime = at(addDays(SHOOTING_DATE, -4), "11:00");
  await post({ resourceType: "Bundle", type: "transaction", entry: vitalEntries(patient.id, department, dateTime, INPATIENT_ADMISSION_VITALS) });
  env.log(`${name} に入院時の身長・体重・バイタルを登録`);
}

/** 外来の患者の薬剤アレルギー(処方の警告の写真に使う)。 */
async function addDrugAllergy(env: SeedEnv, patientId: string): Promise<void> {
  const { items } = await searchJfagyAllergens({ name: "ロキソプロフェンナトリウム水和物", domain: "M", per: 5 });
  const allergen = items.find((item) => item.name === "ロキソプロフェンナトリウム水和物") ?? items[0];
  if (!allergen) {
    env.log("アレルゲン「ロキソプロフェンナトリウム水和物」がマスタに無いので、アレルギーは作りません");
    return;
  }
  const values = {
    ...emptyAllergyForm(),
    allergen,
    criticality: "high" as const,
    recordedDate: addDays(SHOOTING_DATE, -90),
    reaction: "蕁麻疹",
  };
  await createResource(buildAllergy(values, patientId));
  env.log(`薬剤アレルギー ${allergen.name} を登録`);
}

/** 同じ氏名の医療従事者がいなければ作る。ログインは環境変数に ID とパスワードがあるときだけ作る。 */
async function ensureStaff(env: SeedEnv, staff: StaffSpec, selfOrganizationId: string): Promise<Named> {
  const { data } = await searchResource<fhir4.Practitioner>(
    "Practitioner",
    new URLSearchParams({ family: staff.familyKanji, given: staff.givenKanji }),
  );
  const existing = (data.entry ?? [])
    .map((entry) => entry.resource)
    .find((p) => p?.name?.some((n) => n.family === staff.familyKanji && n.given?.includes(staff.givenKanji)));
  let practitionerId = existing?.id;
  if (practitionerId) {
    env.log(`${staff.familyKanji} ${staff.givenKanji} は登録済みなので作りません`);
  } else {
    const department = departmentOf(env, staff.department);
    const bundle = buildPractitionerSaveBundle({
      values: {
        ...emptyPractitionerForm,
        familyKanji: staff.familyKanji,
        givenKanji: staff.givenKanji,
        familyKana: staff.familyKana,
        givenKana: staff.givenKana,
        roleCode: staff.roleCode,
        traineeLevel: staff.traineeLevel ?? "",
        organizationId: selfOrganizationId,
        departments: [{ organizationId: department.id, name: department.name, code: department.code, primary: true }],
      },
    });
    const { data: response } = await postBundle(bundle);
    practitionerId = createdPractitionerId(response);
    env.log(`医療従事者 ${staff.familyKanji} ${staff.givenKanji}(${department.name})を作成`);
  }

  if (!practitionerId) throw new Error(`${staff.familyKanji} ${staff.givenKanji} を作れませんでした`);
  const variables = globalThis.process?.env ?? {};
  const loginId = variables[`SHOTS_${staff.account}_LOGIN`];
  const password = variables[`SHOTS_${staff.account}_PASSWORD`];
  // 流しているアカウント自身は設定し直さない(パスワードを入れ直すとセッションが切れる)。
  if (loginId && password && practitionerId !== env.practitioner.id) {
    await upsertLoginAccount({ practitionerId, loginId, password });
    env.log(`ログイン ${loginId} を設定`);
  }
  return { id: practitionerId, name: `${staff.familyKanji} ${staff.givenKanji}` };
}

/** 撮影の医師を指導医、研修医を研修医にした指導医グループ。同じ名前のグループがあれば足りないメンバーだけ足す。 */
async function ensureSupervisorGroup(env: SeedEnv, supervisor: Named, trainee: Named): Promise<void> {
  let group = (await fetchSupervisorGroups()).find((g) => g.name === SUPERVISOR_GROUP_NAME);
  if (!group) {
    group = await createSupervisorGroup({ name: SUPERVISOR_GROUP_NAME });
    env.log(`指導医グループ ${SUPERVISOR_GROUP_NAME} を作成`);
  }
  for (const [member, role] of [
    [supervisor, "supervisor"],
    [trainee, "trainee"],
  ] as const) {
    if (group.members.some((m) => m.practitioner_fhir_id === member.id)) continue;
    await createSupervisorGroupMember({
      supervisor_group_id: group.id,
      practitioner_fhir_id: member.id,
      display_name: member.name,
      role,
    });
    env.log(`${SUPERVISOR_GROUP_NAME} に ${member.name} を追加`);
  }
}

/**
 * 撮影の医師の診察予約の枠表と枠(予約の写真に使う)。枠表が無ければ作り、撮影日から SCHEDULE_WEEKS 週の枠を
 * 足りない分だけ作る(祝日・休診日には作らない)。予約の担当医の選択肢にほかの医師の枠表を写さないため、撮影の医師の枠表を持たせる。
 */
async function ensureDoctorSchedule(env: SeedEnv, doctor: Named): Promise<void> {
  const department = departmentOf(env, "内科");
  const { data } = await searchResource<fhir4.Schedule>(
    "Schedule",
    new URLSearchParams({ actor: `Practitioner/${doctor.id}` }),
  );
  let schedule = (data.entry ?? [])
    .map((entry) => entry.resource)
    .find((s) => s?.resourceType === "Schedule" && scheduleName(s) === SCHEDULE_NAME);
  if (!schedule) {
    const { data: created } = await createResource(
      buildSchedule(
        {
          ...emptyScheduleForm,
          name: SCHEDULE_NAME,
          practitionerId: doctor.id,
          departmentCode: department.code,
          departmentName: department.name,
          pattern: SCHEDULE_PATTERN,
        },
        { practitioner: doctor.name },
      ),
    );
    schedule = created;
    env.log(`予約枠表 ${SCHEDULE_NAME} を作成`);
  }
  await ensureSlots(env, schedule, SCHEDULE_PATTERN, SCHEDULE_WEEKS);
}

/** 部門の枠表(枠のパターンを持つもの)に、撮影日から DEPARTMENT_SLOT_WEEKS 週の枠を足りない分だけ作る。 */
async function ensureDepartmentSlots(env: SeedEnv): Promise<void> {
  const { data } = await searchResource<fhir4.Schedule>(
    "Schedule",
    new URLSearchParams({ "service-type": DEPARTMENT_SERVICE_TYPES.join(","), active: "true", _count: "100" }),
  );
  const schedules = (data.entry ?? [])
    .map((entry) => entry.resource)
    .filter((s): s is fhir4.Schedule => s?.resourceType === "Schedule")
    .filter((s) => s.active !== false && DEPARTMENT_SERVICE_TYPES.includes(serviceTypeCode(s)))
    .filter((s) => isWithinHorizon(s, SHOOTING_DATE));
  for (const schedule of schedules) {
    const pattern = slotPatternOf(schedule);
    if (pattern) await ensureSlots(env, schedule, pattern, DEPARTMENT_SLOT_WEEKS);
  }
}

/** 枠表に、撮影日から weeks 週の枠を足りない分だけ作る(祝日・休診日には作らない)。 */
async function ensureSlots(env: SeedEnv, schedule: fhir4.Schedule, pattern: SlotPattern, weeks: number): Promise<void> {
  const scheduleId = schedule.id ?? "";
  const range = { from: SHOOTING_DATE, to: addDays(SHOOTING_DATE, weeks * 7 - 1) };
  const { data: existing } = await searchResource<fhir4.Slot>(
    "Slot",
    new URLSearchParams([
      ["schedule", `Schedule/${scheduleId}`],
      ["start", `ge${range.from}`],
      ["start", `lt${addDays(range.to, 1)}`],
      ["_count", "500"],
    ]),
  );
  const existingSlots = (existing.entry ?? [])
    .map((entry) => entry.resource)
    .filter((r): r is fhir4.Slot => r?.resourceType === "Slot");
  const closedDays = new Map((await holidayClient.search(range.from, range.to)).map((h) => [h.holiday_date, h]));
  const slots = generateSlots(scheduleId, pattern, range, existingSlots, closedDays);
  for (let i = 0; i < slots.length; i += 200) await post(buildSlotCreateBundle(slots.slice(i, i + 200)));
  if (slots.length) env.log(`${scheduleName(schedule)}: 予約枠 ${slots.length} 件を作成(${range.from}〜${range.to})`);
}

/** 地域連携の写真に使う連携先の医療機関。同じ名前の医療機関があればそれを使う。 */
async function ensurePartnerClinic(env: SeedEnv): Promise<void> {
  const { data } = await searchResource<fhir4.Organization>(
    "Organization",
    new URLSearchParams({ name: PARTNER_CLINIC.name, "partof:missing": "true", _count: "10" }),
  );
  if (data.entry?.some((entry) => entry.resource?.name === PARTNER_CLINIC.name)) return;
  await createResource(buildOrganization({ ...emptyOrganizationForm, ...PARTNER_CLINIC }));
  env.log(`連携先 ${PARTNER_CLINIC.name} を作成`);
}

/**
 * 外注検査の写真に使う検査委託先。同じ名前の医療機関があればそれを使う。施設の既定の外注先を
 * これにそろえる(外注の項目のうち、項目に外注先を決めていないものがここに出る)。
 */
async function ensureClinicalLab(env: SeedEnv): Promise<void> {
  const { data } = await searchResource<fhir4.Organization>(
    "Organization",
    new URLSearchParams({ name: CLINICAL_LAB.name, "partof:missing": "true", _count: "10" }),
  );
  let id = data.entry?.find((entry) => entry.resource?.name === CLINICAL_LAB.name)?.resource?.id;
  if (!id) {
    const { data: created } = await createResource(
      buildOrganization({ ...emptyOrganizationForm, ...CLINICAL_LAB, clinicalLab: true }),
    );
    id = created.id;
    env.log(`検査委託先 ${CLINICAL_LAB.name} を作成`);
  }
  if (!id) return;
  const settings = await fetchFacilitySettings();
  if (settings.lab_outsource.default_organization_id === id) return;
  await updateFacilitySettings({ lab_outsource: { default_organization_id: id } });
  env.log(`施設の既定の外注先を ${CLINICAL_LAB.name} にした`);
}

/** 撮影用の病棟・病室・ベッド。同じ名前の病棟があればそれを使う。病棟と、ベッドを番号順に返す。 */
async function ensureWard(
  env: SeedEnv,
  selfOrganizationId: string,
): Promise<{ ward: Named; beds: { id: string; label: string }[] }> {
  const locations = async (params: Record<string, string>) => {
    const { data } = await searchResource<fhir4.Location>("Location", new URLSearchParams({ _count: "100", ...params }));
    return (data.entry ?? []).map((entry) => entry.resource).filter((r): r is fhir4.Location => Boolean(r));
  };
  const isPhysical = (location: fhir4.Location, code: string) =>
    location.physicalType?.coding?.some((c) => c.system === PHYSICAL_TYPE_SYSTEM && c.code === code) ?? false;

  let ward = (await locations({ name: SHOOTING_WARD_NAME })).find(
    (l) => l.name === SHOOTING_WARD_NAME && isPhysical(l, WARD_PHYSICAL_TYPE.code),
  );
  if (!ward) {
    const { data } = await createResource(
      buildWard({ ...emptyWardForm, name: SHOOTING_WARD_NAME, managingOrganizationId: selfOrganizationId }),
    );
    ward = data;
    env.log(`病棟 ${SHOOTING_WARD_NAME} を作成`);
  }
  const wardId = ward.id ?? "";

  const ensureRoom = async (name: string, bedCount: number) => {
    let room = (await locations({ partof: `Location/${wardId}` })).find((l) => l.name === name);
    if (!room) {
      await postBundle(
        buildRoomSaveBundle({
          values: { ...emptyRoomForm, name, bedCount: String(bedCount), managingOrganizationId: selfOrganizationId },
          wardId,
        }),
      );
      room = (await locations({ partof: `Location/${wardId}` })).find((l) => l.name === name);
      env.log(`病室 ${name}(${bedCount} 床)を作成`);
    }
    if (!room?.id) throw new Error(`病室 ${name} を作れませんでした`);
    return room;
  };
  const room = await ensureRoom(ROOM_NAME, BED_COUNT);
  await ensureRoom(SPARE_ROOM_NAME, SPARE_BED_COUNT);

  const beds = (await locations({ partof: `Location/${room.id}` }))
    .filter((l) => isPhysical(l, BED_PHYSICAL_TYPE.code))
    .sort((a, b) => (bedNumber(a) ?? 0) - (bedNumber(b) ?? 0));
  if (beds.length === 0) throw new Error(`病室 ${ROOM_NAME} にベッドがありません`);
  return {
    ward: { id: wardId, name: ward.name ?? SHOOTING_WARD_NAME },
    beds: beds.map((bed) => ({ id: bed.id ?? "", label: bedDisplayName(bed, ROOM_NAME) })),
  };
}
