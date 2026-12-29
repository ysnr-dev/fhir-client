import { useMemo } from "react";
import {
  useActiveAllergies,
  useActiveBroughtMedications,
  useActiveConditions,
  useActiveInjections,
  useActiveMedications,
  useAntimicrobialCourses,
  useAntimicrobialMedicineCodes,
  useBodyMeasures,
  usePatient,
  usePrescriptionCheckSettings,
  useRecentLabResults,
  useSelfDepartments,
} from "../api/queries";
import {
  useAllergyDrugGroups,
  useDrugDiseaseRules,
  useDrugDoseRules,
  useDrugIncompatibilities,
  useDrugInteractions,
  useDrugRouteRules,
  useIngredientIndex,
  useMedicineAttributeLookup,
  useMedicineDoseFactors,
  useRuleDrugGroups,
  useYakkaCodes,
} from "../api/masterQueries";
import { buildAntimicrobialWarnings } from "../fhir/antimicrobialHelpers";
import { summarizeBodyMeasures, summarizeRenal } from "../fhir/bodyMeasureHelpers";
import { substitutionBlockMark, type SubstitutionBlock } from "../fhir/prescriptionHelpers";
import { broughtActiveMedications, summarizeBroughtMedication } from "../fhir/broughtMedicationHelpers";
import { conditionDiagnoses } from "../fhir/conditionHelpers";
import { departmentCode, departmentDisplayName } from "../fhir/departmentHelpers";
import { buildDrugCheckWarnings, type PatientFactors } from "../fhir/drugCheckHelpers";
import {
  buildPrescriptionCheckWarnings,
  type Dispensing,
  type MedicationCheckRp,
} from "../fhir/prescriptionCheckHelpers";
import type { Advisory } from "../fhir/advisoryHelpers";
import {
  buildMedicationWarnings,
  checkByGroups,
  medicationAdvisories,
  medicineCautions,
  needsYakkaLookup,
  type MedicationWarning,
} from "../fhir/medicationSafetyHelpers";
import { calculateAge } from "../fhir/patientHelpers";
import { addDays } from "../lib/dates";
import type { Medicine } from "../api/masterClient";

// 薬剤オーダーの安全性チェック(`docs/order-common-backlog.md` §3)。処方・注射のフォームが同じ hook を使い、
// 結果は共通の警告(docs/advisory-design.md)に写して `AdvisoryInlineMarks` で行の下に出す。
// 重篤なアレルギー・併用禁忌・上限超過は登録時に理由の確認を要する。
// 相互作用・用量と患者条件・病名は施設マスタ、採用区分・診療科・粉砕分割・剤形と用法は薬剤付加情報と
// 施設設定で照合する(docs/drug-check-master-design.md)。

/**
 * フォームの薬剤行に出す警告を全行ぶんまとめて出す。
 * 戻り値は `rps` と同じ形([RP][薬剤])なので、行を描くところで添字で引く。
 */
export function useMedicationWarnings(args: {
  patientId: string;
  /** 投与開始日。この日に効いている処方と突き合わせる。 */
  startDate: string;
  /**
   * 投与の最後の日。この日までに施行日がある注射と突き合わせる。省くと RP の日数の最大から出す
   * (日数を持たない RP だけなら開始日)。
   */
  endDate?: string;
  /** 照合するオーダーの種別。注射では投与中の注射との重複を出さない(`buildMedicationWarnings`)。 */
  orderKind?: "prescription" | "injection";
  /** 行に `dose` を渡すと施設マスタの用量上限とも比べる。 */
  rps: MedicationCheckRp[];
  /** 編集中のオーダー(自分自身との重複は出さない)。 */
  excludeOrderId?: string;
  /** 編集中の注射の束ね(ServiceRequest.requisition の値)。同じ束ねの他の日と重複させない。 */
  excludeSeriesId?: string;
  /** 継続して処方に起こしている最中の持参薬。 */
  excludeBroughtIds?: string[];
  /** 調剤の場所(採用区分の照合)。院内のときだけ院内採用薬かを見る。 */
  dispensing?: Dispensing;
  /** 依頼科(診療科 Organization.id)。処方できる診療科と照合する。 */
  departmentId?: string;
  /** 処方区分(施設設定の日数の上限を引く)と表示名。 */
  category?: { code: string; display: string } | null;
  /** rps が医薬品を選ぶ候補の一覧(1 RP に 1 剤)。候補どうしは照合せず、1 剤ずつ別に調べる。 */
  candidates?: boolean;
  /**
   * 一緒に投与する RP の組(rps の添字)。投与日ごとに入る薬が違うレジメンで渡す。組の中だけで照合し、
   * 承認した組み合わせなので RP どうしの同一成分は出さない。呼び出し側で useMemo する。
   */
  groups?: readonly (readonly number[])[];
  /** フォームに入力した患者の値。測定・検査から引いた値の代わりに使う。呼び出し側で useMemo する。 */
  factors?: Partial<PatientFactors>;
}): MedicationWarning[][][] {
  const {
    patientId,
    startDate,
    orderKind = "prescription",
    excludeOrderId,
    excludeSeriesId,
    excludeBroughtIds,
    dispensing = null,
    departmentId,
    category,
    candidates = false,
    groups,
    factors,
  } = args;
  const endDate = args.endDate && args.endDate >= startDate ? args.endDate : checkEndDate(startDate, args.rps);
  const { allergies } = useActiveAllergies(patientId);
  const allergyDrugGroups = useAllergyDrugGroups(allergies);
  const { medications } = useActiveMedications(patientId, startDate);
  const { medications: injections } = useActiveInjections(patientId || undefined, startDate, endDate);
  const { statements: broughtStatements } = useActiveBroughtMedications(patientId);
  const measured = usePatientFactors(patientId);
  const patient = useMemo(() => ({ ...measured, ...factors }), [measured, factors]);

  // YJ コードを持たない薬(統一名収載品など)は薬価基準コードで成分を補う。医薬品検索で
  // 選んだ行は持っているが、保存済みのオーダーから起こした行(編集・DO)と持参薬は持たない。
  const { data: yakkaCodes } = useYakkaCodes([
    ...args.rps.flatMap((rp) =>
      rp.medicines.flatMap((m) => (needsYakkaLookup(m.medicine) ? [m.medicine!.medicine_code] : [])),
    ),
    ...broughtStatements.flatMap((statement) => {
      const medicine = summarizeBroughtMedication(statement).medicine;
      return needsYakkaLookup(medicine) ? [medicine!.medicine_code] : [];
    }),
  ]);
  const rps = useMemo(() => withYakkaCodes(args.rps, yakkaCodes), [args.rps, yakkaCodes]);

  // 施設マスタ(相互作用・用量規則)。患者が決まらない画面(オーダーセットの内容入力)では読まない。
  const enabled = Boolean(patientId);
  const { data: interactions } = useDrugInteractions("", enabled);
  const { data: doseRules } = useDrugDoseRules("", enabled);
  const { data: diseaseRules } = useDrugDiseaseRules("", enabled);
  // 配合変化と投与経路は注射だけ(処方の RP は同時に飲むまとまりで、混ぜる薬ではない)。
  const injectionEnabled = enabled && (orderKind === "injection" || args.rps.some((rp) => rp.orderKind === "injection"));
  const { data: incompatibilities } = useDrugIncompatibilities("", injectionEnabled);
  const { data: routeRules } = useDrugRouteRules("", injectionEnabled);
  const { conditions } = useActiveConditions(enabled && (diseaseRules?.length ?? 0) > 0 ? patientId : undefined);
  const diagnoses = useMemo(() => conditionDiagnoses(conditions), [conditions]);
  const checkSettings = usePrescriptionCheckSettings();
  const ingredients = useIngredientIndex();
  const ruleCodes = useMemo(
    () => [
      ...(interactions ?? []).flatMap((rule) => [rule.code_a, rule.code_b]),
      ...(doseRules ?? []).map((rule) => rule.code),
      ...(diseaseRules ?? []).map((rule) => rule.code),
      ...(incompatibilities ?? []).flatMap((rule) => [rule.code_a, rule.code_b]),
      ...(routeRules ?? []).map((rule) => rule.code),
    ],
    [interactions, doseRules, diseaseRules, incompatibilities, routeRules],
  );
  const drugGroups = useRuleDrugGroups(ruleCodes);
  const { departments } = useSelfDepartments();
  const departmentNames = useMemo(
    () => new Map(departments.map((d) => [departmentCode(d), departmentDisplayName(d)])),
    [departments],
  );
  const orderDepartment = departments.find((d) => d.id === departmentId);
  const orderDepartmentCode = orderDepartment ? departmentCode(orderDepartment) : undefined;
  const categoryDays = category ? (checkSettings.days_limits[category.code] ?? 0) : 0;
  const { data: conversions } = useMedicineDoseFactors(
    enabled && !candidates && (doseRules?.length ?? 0) > 0
      ? rps.flatMap((rp) =>
          rp.medicines.flatMap((m) => (m.medicine ? [m.medicine.medicine_code] : [])),
        )
      : [],
  );

  // 抗菌薬(特定抗菌薬の区分と長期投与)。患者が決まらない画面では出さない。
  const antimicrobialCodes = useAntimicrobialMedicineCodes(enabled);
  const { courses } = useAntimicrobialCourses(enabled ? patientId : undefined, startDate);
  const attributes = useMedicineAttributeLookup(
    enabled ? rps.flatMap((rp) => rp.medicines.flatMap((m) => (m.medicine ? [m.medicine.medicine_code] : []))) : [],
  );

  const active = useMemo(
    () => [...medications, ...injections, ...broughtActiveMedications(broughtStatements, yakkaCodes)],
    [medications, injections, broughtStatements, yakkaCodes],
  );
  const exclusions = useMemo(
    () => ({ excludeOrderId, excludeSeriesId, excludeBroughtIds }),
    [excludeOrderId, excludeSeriesId, excludeBroughtIds],
  );

  return useMemo(() => {
    const check = (rps: MedicationCheckRp[]) => {
      const base = buildMedicationWarnings({
        rps,
        allergies,
        active,
        orderKind,
        ignoreWithin: Boolean(groups),
        ingredients,
        allergyDrugGroups,
        ...exclusions,
      });
      if (!enabled) return base;
      const checks = buildDrugCheckWarnings({
        rps: rps.map((rp) => ({
          medicines: rp.medicines.map((line) => ({ ...line, days: line.days ?? rp.days })),
          infusion: rp.infusion,
          route: rp.route,
          label: rp.label,
          orderKind: rp.orderKind,
        })),
        active,
        interactions: interactions ?? [],
        doseRules: doseRules ?? [],
        diseaseRules: diseaseRules ?? [],
        diagnoses,
        incompatibilities: injectionEnabled ? incompatibilities : [],
        routeRules: injectionEnabled ? routeRules : [],
        patient,
        conversions,
        ingredients,
        drugGroups,
        ...exclusions,
      });
      const antimicrobial = buildAntimicrobialWarnings({ rps, startDate, courses, attributes, antimicrobialCodes });
      const facility = buildPrescriptionCheckWarnings({
        rps,
        attributes,
        dispensing,
        startDate,
        departmentCode: orderDepartmentCode,
        departmentNames,
        checkAdoption: checkSettings.check_adoption,
        categoryDaysLimit: category && categoryDays > 0 ? { label: category.display, days: categoryDays } : null,
      });
      return base.map((rp, i) =>
        rp.map((line, j) => [
          ...line,
          ...(checks[i]?.[j] ?? []),
          ...(antimicrobial[i]?.[j] ?? []),
          ...(facility[i]?.[j] ?? []),
        ]),
      );
    };
    if (groups) return checkByGroups(rps, groups, check);
    return candidates ? rps.flatMap((rp) => check([rp])) : check(rps);
  }, [
    candidates,
    groups,
    diseaseRules,
    diagnoses,
    injectionEnabled,
    incompatibilities,
    routeRules,
    dispensing,
    orderDepartmentCode,
    departmentNames,
    checkSettings.check_adoption,
    category,
    categoryDays,
    startDate,
    courses,
    attributes,
    antimicrobialCodes,
    rps,
    allergies,
    allergyDrugGroups,
    active,
    orderKind,
    exclusions,
    enabled,
    interactions,
    doseRules,
    patient,
    conversions,
    ingredients,
    drugGroups,
  ]);
}

/** `useMedicationWarnings` の結果を共通の警告(行の位置つき)にしたもの。 */
export function useMedicationAdvisories(args: Parameters<typeof useMedicationWarnings>[0]): Advisory[] {
  const warnings = useMedicationWarnings(args);
  return useMemo(() => medicationAdvisories(warnings, args.rps), [warnings, args.rps]);
}

/** RP の日数の最大から出す投与の最後の日。日数を持たない RP だけなら開始日。 */
export function checkEndDate(startDate: string, rps: MedicationCheckRp[]): string {
  const days = Math.max(1, ...rps.map((rp) => rp.days ?? 0));
  return startDate ? addDays(startDate, days - 1) : "";
}

function withYakkaCodes(
  rps: MedicationCheckRp[],
  yakkaCodes: Map<string, string> | undefined,
): MedicationCheckRp[] {
  if (!yakkaCodes || yakkaCodes.size === 0) return rps;
  return rps.map((rp) => ({
    ...rp,
    medicines: rp.medicines.map((line) => {
      const yakka = line.medicine && needsYakkaLookup(line.medicine) ? yakkaCodes.get(line.medicine.medicine_code) : undefined;
      return yakka ? { ...line, medicine: { ...line.medicine!, yakka_code: yakka } } : line;
    }),
  }));
}

/** 用量規則の条件に使う患者の値(年齢・最新の体重・腎機能)。プロファイルの身体区画と同じ引き方。 */
export function usePatientFactors(patientId: string): PatientFactors {
  const patient = usePatient(patientId || undefined).data?.data;
  const bodyMeasures = useBodyMeasures(patientId || undefined);
  const labResults = useRecentLabResults(patientId || undefined);

  return useMemo(() => {
    const age = patient?.birthDate ? calculateAge(patient.birthDate) : undefined;
    const weight = summarizeBodyMeasures(bodyMeasures.observations).weight;
    const renal = summarizeRenal(labResults.observations, {
      age,
      gender: patient?.gender,
      weight: weight?.value ?? null,
    });
    return {
      age: age ?? null,
      weight: weight ? { value: weight.value, date: weight.date } : null,
      egfr: renal.egfr,
      ccr: renal.ccr,
    };
  }, [patient, bodyMeasures.observations, labResults.observations]);
}

/** 医薬品名の後ろに出す印(麻薬・毒薬・向精神薬・生物由来製品・造影剤・ハイリスク薬)。 */
export function MedicineCautionMarks({ medicine }: { medicine: Medicine | null }) {
  const cautions = medicineCautions(medicine);
  if (cautions.length === 0) return null;

  return (
    <>
      {cautions.map((c) => (
        <span
          key={c.kind}
          className={`medicine-caution${c.strong ? " medicine-caution--strong" : ""}`}
        >
          {c.label}
        </span>
      ))}
    </>
  );
}

/** 院内フォーミュラリの推奨順位の印(docs/formulary-design.md)。載っていない薬には何も出さない。 */
export function FormularyMark({ medicine }: { medicine: Pick<Medicine, "formulary_rank"> | null }) {
  if (!medicine?.formulary_rank) return null;
  return <span className="medicine-caution formulary-mark">第{medicine.formulary_rank}選択</span>;
}

/** 後発品変更不可の印(処方箋の「変更不可」「患者希望」)。変更可なら何も出さない。 */
/** 用量が力価(原薬量)であることの印。単位の直後に置く。 */
export function PotencyMark({ potency }: { potency: boolean | undefined }) {
  if (!potency) return null;
  return <span className="medicine-caution potency-mark">力価</span>;
}

export function SubstitutionBlockMark({ block }: { block: SubstitutionBlock | null | undefined }) {
  if (!block) return null;
  return <span className="medicine-caution substitution-mark">{substitutionBlockMark(block)}</span>;
}

