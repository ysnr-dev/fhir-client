// 歯科の処置前の確認。約 3 年の内科外来の経過のあとに、歯科で抜歯が要る患者。
// 心房細動でワルファリンを飲み、PT-INR が安定せず 1 年 3 か月でアピキサバンに替える。腎機能が落ちて
// Cre が 1.5 を超え、体重 60kg 以下と合わせてアピキサバンを減量する。骨粗鬆症はアレンドロン酸の内服から
// 1 年半でデノスマブ(6 か月ごとの皮下注射)に替える。血小板はゆっくり下がる。
// 3 週間前に歯科で慢性根尖性歯周炎(抜歯予定)と分かり、1 週間前に内科で処置前の採血をする。
// チャートは院内共通の「歯科処置前チェック」(プリセット)で見る。

import {
  at,
  createPatient,
  createProblem,
  daysAgo,
  departmentOf,
  DrugMaster,
  findDisease,
  LabMaster,
  labResultBundle,
  outpatientVisitEntries,
  post,
  prescriptionBundle,
  requesterOf,
  subcutaneousInjection,
  vitalEntries,
  weekday,
  type RpSpec,
  type SeedEnv,
} from "./base";
import { addDays } from "../lib/dates";

export const LAB = {
  inr: "160012010-03",
  wbc: "160008010-01",
  plt: "160008010-05",
  a1c: "160010010",
  cre: "160019210",
};
export const MED = {
  warfarin1: "613330003",
  warfarin05: "620002332",
  apixaban5: "622225001",
  apixaban25: "622224901",
  alendronate5: "610451021",
  denosumab: "622239101",
  amlodipine5: "620007818",
};
const QD = "１日１回朝食後　服用";
const BID = "１日２回朝夕食後　服用";
const WAKE = "１日１回起床時　服用";
const START_DAYS_AGO = 1050;

/** 内科の外来。day は起点からの日数。 */
type Visit = [day: number, inr: number, wbc: number, plt: number, a1c: number, cre: number, systolic: number, diastolic: number, weight: number];

const VISITS: Visit[] = [
  // ワルファリン 3mg。PT-INR が揺れる。
  [0, 2.1, 5.8, 214, 6.9, 0.88, 138, 80, 53.8],
  [56, 2.4, 6.1, 220, 7.0, 0.9, 134, 78, 53.6],
  [112, 1.9, 5.6, 208, 7.1, 0.91, 136, 80, 53.5],
  [168, 2.6, 6.3, 216, 7.0, 0.94, 132, 76, 53.4],
  // PT-INR 3.2 → 2.5mg に減量。
  [224, 3.2, 5.9, 205, 7.2, 0.96, 140, 82, 53.2],
  [280, 2.4, 6.0, 210, 7.1, 0.97, 136, 78, 53.3],
  [336, 2.0, 5.7, 202, 7.3, 1.0, 138, 80, 53.1],
  [392, 1.6, 6.2, 198, 7.2, 1.03, 134, 78, 53.0],
  // 安定しないのでアピキサバン 5mg に替える。
  [448, 2.9, 5.8, 204, 7.0, 1.05, 136, 80, 52.8],
  [504, 1.1, 6.0, 196, 6.9, 1.09, 132, 76, 52.7],
  // アレンドロン酸 → デノスマブ。
  [560, 1.2, 5.5, 190, 7.1, 1.13, 138, 80, 52.6],
  [616, 1.1, 5.9, 188, 7.2, 1.18, 140, 82, 52.4],
  [672, 1.2, 6.1, 184, 7.4, 1.24, 142, 84, 52.3],
  [728, 1.1, 5.7, 180, 7.3, 1.29, 136, 80, 52.1],
  [784, 1.2, 5.4, 176, 7.2, 1.35, 134, 78, 52.0],
  [840, 1.1, 5.8, 172, 7.1, 1.44, 138, 80, 51.8],
  // Cre 1.5 超え・体重 60kg 以下 → アピキサバン 2.5mg に減量。
  [896, 1.2, 5.6, 168, 7.0, 1.53, 140, 82, 51.6],
  [952, 1.1, 5.3, 164, 7.2, 1.55, 136, 78, 51.5],
  [1008, 1.1, 5.5, 158, 7.3, 1.58, 138, 80, 51.3],
  // 歯科の処置前の採血(処方はしない)。
  [1043, 1.2, 5.4, 156, 7.4, 1.6, 142, 84, 51.2],
];

const WARFARIN_REDUCED_FROM = 224;
const APIXABAN_FROM = 448;
const APIXABAN_REDUCED_FROM = 896;
const DENOSUMAB_FROM = 560;
const DENOSUMAB_DAYS = [560, 742, 924];
const DENTAL_VISIT = 1029;
const PRE_PROCEDURE_VISIT = 1043;

export const REQUIREMENTS = {
  labs: Object.values(LAB),
  medicines: Object.values(MED),
  usages: [QD, BID, WAKE],
  diseases: ["心房細動", "骨粗鬆症", "高血圧症", "２型糖尿病", "慢性根尖性歯周炎"],
};

function anticoagulantRps(day: number, days: number): RpSpec[] {
  if (day >= APIXABAN_FROM) {
    // 用量は 1 日量(1 回 1 錠を 1 日 2 回)。
    return [{ usage: BID, days, medicines: [[day >= APIXABAN_REDUCED_FROM ? MED.apixaban25 : MED.apixaban5, 2]] }];
  }
  const warfarin: [string, number][] =
    day >= WARFARIN_REDUCED_FROM ? [[MED.warfarin1, 2], [MED.warfarin05, 1]] : [[MED.warfarin1, 3]];
  return [{ usage: QD, days, medicines: warfarin }];
}

export async function seedDentalPreProcedure(env: SeedEnv): Promise<void> {
  const patient = await createPatient(env, {
    familyKanji: "伊藤",
    givenKanji: "和子",
    familyKana: "イトウ",
    givenKana: "カズコ",
    gender: "female",
    birthDate: "1949-06-03",
  });
  if (!patient?.id) return;
  const patientId = patient.id;
  const internal = departmentOf(env, "循環器内科", "循環器科", "内科");
  const requester = requesterOf(env, internal);
  const dental = departmentOf(env, "歯科口腔外科", "歯科", "内科");

  const labs = new LabMaster();
  await labs.load(Object.values(LAB));
  const drugs = new DrugMaster();
  await drugs.load(Object.values(MED), [QD, BID, WAKE]);

  const t0 = weekday(daysAgo(START_DAYS_AGO));
  const dateOf = (day: number) => weekday(addDays(t0, day));
  const af = await createProblem(patientId, 1, { disease: await findDisease("心房細動"), start: addDays(t0, -200) });
  const osteoporosis = await createProblem(patientId, 2, { disease: await findDisease("骨粗鬆症"), start: addDays(t0, -400) });
  await createProblem(patientId, 3, { disease: await findDisease("高血圧症"), start: addDays(t0, -2000) });
  await createProblem(patientId, 4, { disease: await findDisease("２型糖尿病"), start: addDays(t0, -1500) });

  const visits = VISITS.filter(([day]) => dateOf(day) <= daysAgo(0));
  for (const [index, [day, inr, wbc, plt, a1c, cre, systolic, diastolic, weight]] of visits.entries()) {
    const date = dateOf(day);
    const lab = labResultBundle(env, labs, patient, internal, date, [
      [LAB.inr, inr],
      [LAB.wbc, wbc],
      [LAB.plt, plt],
      [LAB.a1c, a1c],
      [LAB.cre, cre],
    ]);
    const prescriptions: fhir4.BundleEntry[] = [];
    if (day !== PRE_PROCEDURE_VISIT) {
      const next = visits.slice(index + 1).find(([d]) => d !== PRE_PROCEDURE_VISIT)?.[0];
      const days = next != null ? next - day : 56;
      const cardio = prescriptionBundle(drugs, patientId, requester, date, [
        { usage: QD, days, medicines: [[MED.amlodipine5, 1]] },
        ...anticoagulantRps(day, days),
      ], af);
      prescriptions.push(...(cardio.entry ?? []));
      if (day < DENOSUMAB_FROM) {
        const bone = prescriptionBundle(drugs, patientId, requester, date, [
          { usage: WAKE, days, medicines: [[MED.alendronate5, 1]] },
        ], osteoporosis);
        prescriptions.push(...(bone.entry ?? []));
      }
    }
    const vitals = vitalEntries(patientId, internal, at(date, "09:30"), { weight, systolic, diastolic });
    await post({
      resourceType: "Bundle",
      type: "transaction",
      entry: [
        ...outpatientVisitEntries(patient, internal, env.practitioner, date, index === 0),
        ...(lab?.entry ?? []),
        ...prescriptions,
        ...vitals,
      ],
    });
  }

  const injections = DENOSUMAB_DAYS.filter((day) => dateOf(day) <= daysAgo(0));
  for (const day of injections) {
    await subcutaneousInjection(env, patientId, requester, osteoporosis, dateOf(day), drugs.medicine(MED.denosumab));
  }

  if (dateOf(DENTAL_VISIT) <= daysAgo(0)) {
    const date = dateOf(DENTAL_VISIT);
    await createProblem(patientId, 5, { disease: await findDisease("慢性根尖性歯周炎"), start: date });
    await post({
      resourceType: "Bundle",
      type: "transaction",
      entry: outpatientVisitEntries(patient, dental, env.practitioner, date, true),
    });
  }

  env.log(
    `歯科の処置前: 内科外来 ${visits.length} 回・デノスマブ ${injections.length} 回・歯科受診 1 回を登録(チャートは院内共通の「歯科処置前チェック」)`,
  );
}
