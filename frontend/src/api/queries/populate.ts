import { useMemo, useState } from "react";
import { excludeNursingProblems } from "../../fhir/conditionHelpers";
import { useQueries, useQuery } from "@tanstack/react-query";
import { RESULT_ITEM_SYSTEM } from "../../fhir/labResultHelpers";
import { collectLabCodes, populateLabRow } from "../../fhir/populateLab";
import { fetchYakkaCodes, type PatientCaution } from "../masterClient";
import {
  useDrugGroups,
  useMedicineIngredients,
  usePatientCautions,
  usePopulateVariables,
  useYakkaCodes,
} from "../masterQueries";
import { answerTargetKey, resolveCustomReferences } from "../../fhir/populateCustomVariables";
import { HAS_LAB_MAPPED_TYPES, summarizeInfections } from "../../fhir/infectionHelpers";
import {
  DRUG_GROUP_POPULATE_VARIABLES,
  IMPLANT_POPULATE_VARIABLES,
  SUSPECT_DEVICE_POPULATE_VARIABLES,
  LINE_DRAIN_POPULATE_VARIABLES,
  RENAL_POPULATE_VARIABLES,
  usesVariables,
  type PopulateSources,
} from "../../fhir/populateContext";
import { LINE_DRAIN_CATEGORY, LINE_DRAIN_CATEGORY_SYSTEM } from "../../fhir/lineDrainHelpers";
import { IMPLANT_CATEGORY, IMPLANT_CATEGORY_SYSTEM } from "../../fhir/implantHelpers";
import { ADVERSE_EVENT_POPULATE_VARIABLES } from "../../fhir/safetyReportHelpers";
import { NOTIFIABLE_POPULATE_VARIABLES } from "../../fhir/infectiousDiseaseReportHelpers";
import { ORDER_TYPE_SYSTEM } from "../../fhir/orderHeader";
import { PRESCRIPTION_ORDER_TYPE } from "../../fhir/prescriptionHelpers";
import { medicineCodesWithoutYj, REGIMEN_POPULATE_VARIABLES } from "../../fhir/populateRegimen";
import { REGIMEN_ORDER_TYPE } from "../../fhir/regimenOrderHelpers";
import { RADIOTHERAPY_ORDER_TYPE } from "../../fhir/radiotherapyOrderHelpers";
import { SURGERY_ORDER_TYPE, surgeryOrderItemRequests } from "../../fhir/surgeryOrderHelpers";
import { anesthesiaPreopsByOrderId } from "../../fhir/anesthesiaPreopHelpers";
import { CANCER_POPULATE_VARIABLES, type CancerPopulateSources } from "../../fhir/cancerRegistryHelpers";
import { pathoDiagnosisResponseIdOf } from "../../fhir/pathoResultHelpers";
import { ADMISSION_CLASS_CODE } from "../../fhir/encounterHelpers";
import { SURGERY_POPULATE_VARIABLES, type SurgeryPopulateSources } from "../../fhir/populateSurgery";
import { ORAL_EXAM_POPULATE_VARIABLES } from "../../fhir/populateOralExam";
import { ORAL_EXAM_CODE_SYSTEM, summarizeOralExamHeader } from "../../fhir/oralExamHelpers";
import { useOralExamSnapshot } from "./oralExam";
import { isSurgeryProcedure } from "../../fhir/surgeryResultHelpers";
import { addDays, today as todayString } from "../../lib/dates";
import { useAuthSession } from "../authQueries";
import { searchResource } from "../fhirClient";
import { usePatientAdverseEvents } from "./adverseEvent";
import { useActiveAllergies } from "./dischargeSummary";
import { useActiveMedications, usePatientAdmission } from "./encounter";
import { useKarteConditions } from "./micro";
import { useSelfOrganization } from "./organization";
import {
  useActiveFlags,
  useBloodType,
  useBodyMeasures,
  useLabInfectionResults,
  useManualInfections,
  useRecentLabResults,
} from "./patientProfile";
import { usePractitioner, usePractitionerRoles } from "./practitioner";
import { useRegimenApplications, useRegimenDayOrders } from "./regimen";
import { resourcesOfType, searchAllPages, setOrderPeriod } from "./core";
import {
  MEDICATION_HISTORY_DAYS,
  MEDICATION_HISTORY_POPULATE_VARIABLES,
  medicationHistoryCodesWithoutIngredient,
  medicationHistoryEntries,
  medicationHistoryLines,
  type MedicationHistoryEntry,
} from "../../fhir/medicationHistory";
import { buildDrugGroupLookup } from "../../fhir/drugGroupHelpers";
import { buildIngredientIndex } from "../../fhir/ingredientIndex";
import { isMealServiceRequest, MEAL_ORDER_TYPE } from "../../fhir/mealOrderHelpers";
import { isRehabServiceRequest, REHAB_ORDER_TYPE, REHAB_POPULATE_VARIABLES } from "../../fhir/rehabOrderHelpers";
import {
  ORAL_FUNCTION_CODES,
  ORAL_FUNCTION_ITEM_SYSTEM,
  ORAL_FUNCTION_POPULATE_VARIABLES,
} from "../../fhir/populateOralFunction";

/** 項目ごとの最新値を拾うのに読むバイタルの件数(新しい順)。測定 10 回ぶん程度。 */
const VITAL_COUNT = 50;

/**
 * テンプレート回答フォームの初期値式(populateContext.ts の %変数)の元データ取得。
 *
 * 傷病名はアクティブなもの全件(上流の _count 上限 500 まで)、検査結果・処方は最新 1 件を
 * _sort + _count + _include/_revinclude の 1 リクエストで関連リソースごと取る
 * (この組み合わせは上流の回帰 spec で保証済み)。アレルギー・注意・血液型・感染症・
 * 身長体重・入院は患者帯やプロファイルと同じ取得を使い回す(キャッシュも共有される)。
 * 自院は施設設定、作成者はログイン中の医療従事者から取る(administrator ログインのように
 * 紐付く医療従事者が無ければ作成者は null)。
 * 検査項目の最新値(%labs)は、テンプレートが式の中で参照している結果項目コード(labCodes)だけを
 * コードごとに最新 1 件ずつ取る(呼び出し側が populateLab.ts の collectLabCodes で集める)。
 *
 * 腫瘍・病理(病理レポート・手術・レジメン・放射線治療)、手術(対象の手術と入院)、口腔診査(最新の診査)、最終来院日、
 * 記入回数(同じテンプレートの記入済みの回答)、この入院の回答、いまの食事、化学療法のレジメンは、式がそれらの変数を参照しているときだけ読む。
 *
 * 初期回答はフォームのマウント時に一度だけ確定するので、呼び出し側は isLoading が
 * 落ちてから buildPopulateContext に渡す。
 */
const NO_EXPRESSIONS: readonly string[] = [];

export function usePopulateSources(
  patientId: string | undefined,
  options: {
    /** テンプレートの式(初期値式・計算式・プレースホルダー)。呼び出し側で useMemo して渡す。 */
    expressions?: readonly (string | undefined)[];
    /** 記入を始めたときの対象プロブレム(一覧から渡した病名)。腫瘍・届出対象の感染症の変数が対象を決めるのに使う。 */
    focusConditionId?: string;
    /** 記入を始めた手術(ハブ Procedure)の id。無ければ患者の最新の手術が手術の変数の対象。 */
    focusProcedureId?: string;
    /**
     * 記入を始めた記録(Observation)の id。有害事象の記録・輸血副作用なら有害事象の変数の対象、
     * 届出対象の検査結果(分離菌・感染症の陽性)なら発生届の変数の対象。
     */
    focusObservationId?: string;
    /** 記入を始めた薬剤アレルギー(AllergyIntolerance)の id。有害事象の変数の対象。 */
    focusAllergyId?: string;
    /** 記入を始めたオーダーの id(回答の basedOn)。手術の前に書く記録が予定の変数に使う。 */
    focusOrderId?: string;
    /** 記入しているテンプレートの canonical(版付きと版なし)。記入回数に使う。 */
    canonicals?: string[];
    /** 回答を結び付ける入院。無ければ今の入院が %admissionAnswers の対象。 */
    encounterId?: string;
    /** 作成者(%authorName など)にする医療従事者。省くとログイン中の医療従事者、null なら空にする(代行入力の指示医師)。 */
    authorId?: string | null;
  } = {},
) {
  // 施設の変数。式の変数は中の式が読む元データも要るので、参照の判定には中の式を足したものを使う。
  const customVariables = usePopulateVariables();
  const customVariableItems = customVariables.items;
  const custom = useMemo(
    () => resolveCustomReferences(options.expressions ?? NO_EXPRESSIONS, customVariableItems),
    [options.expressions, customVariableItems],
  );
  const expressions = custom.expressions;
  const labCodes = useMemo(() => collectLabCodes(expressions ?? []), [expressions]);
  const cancer = useMemo(() => usesVariables(expressions ?? [], CANCER_POPULATE_VARIABLES), [expressions]);
  const surgery = useMemo(() => usesVariables(expressions ?? [], SURGERY_POPULATE_VARIABLES), [expressions]);
  const oralExam = useMemo(() => usesVariables(expressions ?? [], ORAL_EXAM_POPULATE_VARIABLES), [expressions]);
  const lastVisit = useMemo(() => usesVariables(expressions ?? [], ["lastVisitDate"]), [expressions]);
  const canonicals = options.canonicals ?? [];
  const sequence = useMemo(() => usesVariables(expressions ?? [], ["responseSequence"]), [expressions]);
  const admissionAnswers = useMemo(() => usesVariables(expressions ?? [], ["admissionAnswers"]), [expressions]);
  const mealDiet = useMemo(() => usesVariables(expressions ?? [], ["mealDiet"]), [expressions]);
  const renal = useMemo(() => usesVariables(expressions ?? [], RENAL_POPULATE_VARIABLES), [expressions]);
  const devices = useMemo(() => usesVariables(expressions ?? [], LINE_DRAIN_POPULATE_VARIABLES), [expressions]);
  const implantsUsed = useMemo(() => usesVariables(expressions ?? [], IMPLANT_POPULATE_VARIABLES), [expressions]);
  const suspectDevice = useMemo(() => usesVariables(expressions ?? [], SUSPECT_DEVICE_POPULATE_VARIABLES), [expressions]);
  const rehab = useMemo(() => usesVariables(expressions ?? [], REHAB_POPULATE_VARIABLES), [expressions]);
  const regimen = useMemo(() => usesVariables(expressions ?? [], REGIMEN_POPULATE_VARIABLES), [expressions]);
  const adverseEvent = useMemo(() => usesVariables(expressions ?? [], ADVERSE_EVENT_POPULATE_VARIABLES), [expressions]);
  const oralFunction = useMemo(() => usesVariables(expressions ?? [], ORAL_FUNCTION_POPULATE_VARIABLES), [expressions]);
  const notifiable = useMemo(() => usesVariables(expressions ?? [], NOTIFIABLE_POPULATE_VARIABLES), [expressions]);
  const medicationHistoryUsed = useMemo(
    () => usesVariables(expressions ?? [], MEDICATION_HISTORY_POPULATE_VARIABLES),
    [expressions],
  );
  const drugGroupsUsed = useMemo(() => usesVariables(expressions ?? [], DRUG_GROUP_POPULATE_VARIABLES), [expressions]);
  // 記入を始めた日で固定する(日付をまたいで開きっぱなしでも値がぶれないように)。
  const [today] = useState(todayString);

  const conditionParams = new URLSearchParams();
  if (patientId) conditionParams.set("patient", `Patient/${patientId}`);
  conditionParams.set("clinical-status", "active");
  conditionParams.set("_count", "500");
  conditionParams.set("_sort", "-onset-date");
  excludeNursingProblems(conditionParams);
  const conditions = useQuery({
    queryKey: ["Condition", "populate", patientId],
    queryFn: () => searchResource<fhir4.Condition>("Condition", conditionParams),
    enabled: Boolean(patientId),
  });

  const labParams = new URLSearchParams();
  if (patientId) labParams.set("patient", `Patient/${patientId}`);
  labParams.set("category", "LAB");
  labParams.set("_count", "1");
  labParams.set("_sort", "-date");
  labParams.append("_include", "DiagnosticReport:result");
  labParams.append("_include", "DiagnosticReport:specimen");
  const labDetail = useQuery({
    queryKey: ["DiagnosticReport", "populate", patientId],
    queryFn: () => searchResource<fhir4.Resource>("DiagnosticReport", labParams),
    enabled: Boolean(patientId),
  });

  const rxParams = new URLSearchParams();
  if (patientId) rxParams.set("patient", `Patient/${patientId}`);
  rxParams.set("category", `${ORDER_TYPE_SYSTEM}|${PRESCRIPTION_ORDER_TYPE.code}`);
  rxParams.set("_count", "1");
  rxParams.set("_sort", "-authoredon");
  rxParams.set("_revinclude", "MedicationRequest:based-on");
  const rxDetail = useQuery({
    queryKey: ["ServiceRequest", "populate", patientId],
    queryFn: () => searchResource<fhir4.Resource>("ServiceRequest", rxParams),
    enabled: Boolean(patientId),
  });

  // 経過表と同じく、他の記録から派生したもの(derived-from あり)は数えない。
  const vitalParams = new URLSearchParams();
  if (patientId) vitalParams.set("patient", `Patient/${patientId}`);
  vitalParams.set("category", "vital-signs");
  vitalParams.set("derived-from:missing", "true");
  vitalParams.set("_count", String(VITAL_COUNT));
  vitalParams.set("_sort", "-date");
  const vitals = useQuery({
    queryKey: ["Observation", "search", "populate-vital", patientId],
    queryFn: () => searchResource<fhir4.Observation>("Observation", vitalParams),
    enabled: Boolean(patientId),
  });

  // 結果項目ごとの最新 1 件。上流の code 検索は完全一致なので施設コードの coding で引く。
  const labQueries = useQueries({
    queries: labCodes.map((code) => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      params.set("code", `${RESULT_ITEM_SYSTEM}|${code}`);
      params.set("status:not", "entered-in-error,cancelled");
      params.set("_sort", "-date");
      params.set("_count", "1");
      return {
        queryKey: ["Observation", "search", "populate-lab", patientId, code],
        queryFn: async () => {
          const result = await searchResource<fhir4.Observation>("Observation", params);
          return resourcesOfType<fhir4.Observation>(result.data, "Observation")[0] ?? null;
        },
        enabled: Boolean(patientId),
      };
    }),
  });
  // useQueries の結果配列は毎回作り直されるので、更新時刻の並びが変わったときだけ組み直す。
  const labUpdatedKey = labQueries.map((q) => q.dataUpdatedAt).join(",");
  const labs = useMemo(
    () =>
      labQueries
        .map((q) => q.data)
        .filter((obs): obs is fhir4.Observation => Boolean(obs))
        .map((obs) => populateLabRow(obs, today)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [labUpdatedKey],
  );

  // ---- 腎機能(%egfr / %ccr を参照するときだけ。処方のチェックと同じ直近の検査結果) ----
  const recentLabs = useRecentLabResults(renal ? patientId : undefined);

  // ---- 腫瘍・病理(式が参照するときだけ) ----
  const cancerEnabled = Boolean(patientId && cancer);
  const pathoParams = new URLSearchParams();
  pathoParams.set("patient", `Patient/${patientId}`);
  pathoParams.set("category", "SP,CP");
  pathoParams.set("status", "final,amended,appended");
  pathoParams.set("_count", "1");
  pathoParams.set("_sort", "-date");
  pathoParams.append("_include", "DiagnosticReport:result");
  const pathoDetail = useQuery({
    queryKey: ["DiagnosticReport", "populate-patho", patientId],
    queryFn: () => searchResource<fhir4.Resource>("DiagnosticReport", pathoParams),
    enabled: cancerEnabled,
  });

  // 最新の病理レポートの診断がテンプレート(シノプティックレポート)なら、その回答とテンプレートを読む
  // (病期・組織型の初期値。レポートの拡張が指すので _include では辿れない)。
  const pathoReport = resourcesOfType<fhir4.DiagnosticReport>(pathoDetail.data?.data, "DiagnosticReport")[0];
  const synopticResponseId = pathoReport ? pathoDiagnosisResponseIdOf(pathoReport) : "";
  const synopticParams = new URLSearchParams();
  synopticParams.set("_id", synopticResponseId);
  synopticParams.set("_include", "QuestionnaireResponse:questionnaire");
  const pathoSynoptic = useQuery({
    queryKey: ["QuestionnaireResponse", synopticResponseId, "withQuestionnaire"],
    queryFn: () => searchResource<fhir4.Resource>("QuestionnaireResponse", synopticParams),
    enabled: cancerEnabled && Boolean(synopticResponseId),
  });

  const surgeryParams = new URLSearchParams();
  surgeryParams.set("patient", `Patient/${patientId}`);
  surgeryParams.set("category", `${ORDER_TYPE_SYSTEM}|${SURGERY_ORDER_TYPE.code}`);
  surgeryParams.set("part-of:missing", "true");
  surgeryParams.set("status", "completed");
  surgeryParams.set("_sort", "date");
  surgeryParams.set("_count", "100");
  const surgeries = useQuery({
    queryKey: ["Procedure", "search", "populate-surgery", patientId],
    queryFn: () => searchResource<fhir4.Procedure>("Procedure", surgeryParams),
    enabled: cancerEnabled,
  });

  const regimenParams = new URLSearchParams();
  regimenParams.set("subject", `Patient/${patientId}`);
  regimenParams.set("category", `${ORDER_TYPE_SYSTEM}|${REGIMEN_ORDER_TYPE.code}`);
  regimenParams.set("_sort", "occurrence");
  regimenParams.set("_count", "100");
  const regimens = useQuery({
    queryKey: ["ServiceRequest", "populate-regimen", patientId],
    queryFn: () => searchResource<fhir4.ServiceRequest>("ServiceRequest", regimenParams),
    enabled: cancerEnabled,
  });

  const radiotherapyParams = new URLSearchParams();
  radiotherapyParams.set("subject", `Patient/${patientId}`);
  radiotherapyParams.set("category", `${ORDER_TYPE_SYSTEM}|${RADIOTHERAPY_ORDER_TYPE.code}`);
  radiotherapyParams.set("status", "active,on-hold,completed");
  radiotherapyParams.set("_revinclude", "Procedure:based-on");
  radiotherapyParams.set("_count", "50");
  const radiotherapy = useQuery({
    queryKey: ["ServiceRequest", "populate-radiotherapy", patientId],
    queryFn: () => searchResource<fhir4.Resource>("ServiceRequest", radiotherapyParams),
    enabled: cancerEnabled,
  });

  const cancerQueries = [pathoDetail, pathoSynoptic, surgeries, regimens, radiotherapy];

  // ---- 手術(式が参照するときだけ) ----
  // 対象の手術のハブと、その子(術式・麻酔)・測定値・申込を 1 検索で揃える。id が無ければ患者の最新の手術。
  const focusProcedureId = options.focusProcedureId ?? "";
  const surgeryEnabled = Boolean(patientId && surgery);
  const surgeryRecordParams = new URLSearchParams();
  if (focusProcedureId) {
    surgeryRecordParams.set("_id", focusProcedureId);
  } else {
    surgeryRecordParams.set("patient", `Patient/${patientId}`);
    surgeryRecordParams.set("category", `${ORDER_TYPE_SYSTEM}|${SURGERY_ORDER_TYPE.code}`);
    surgeryRecordParams.set("part-of:missing", "true");
    surgeryRecordParams.set("status:not", "entered-in-error");
    surgeryRecordParams.set("_sort", "-date");
    surgeryRecordParams.set("_count", "1");
  }
  surgeryRecordParams.append("_include", "Procedure:based-on");
  surgeryRecordParams.append("_revinclude", "Procedure:part-of");
  surgeryRecordParams.append("_revinclude", "Observation:part-of");
  // 申込(_include で入る)を指す術前診察の回答まで 1 段たどる。
  surgeryRecordParams.append("_revinclude:iterate", "QuestionnaireResponse:based-on");
  const surgeryRecord = useQuery({
    queryKey: ["Procedure", "search", "populate-surgery-record", patientId, focusProcedureId],
    queryFn: () => searchResource<fhir4.Resource>("Procedure", surgeryRecordParams),
    enabled: surgeryEnabled,
  });
  const surgeryAdmissionParams = new URLSearchParams();
  surgeryAdmissionParams.set("patient", `Patient/${patientId}`);
  surgeryAdmissionParams.set("class", ADMISSION_CLASS_CODE);
  surgeryAdmissionParams.set("status", "in-progress,finished");
  surgeryAdmissionParams.set("_sort", "-date");
  surgeryAdmissionParams.set("_count", "20");
  const surgeryAdmissions = useQuery({
    queryKey: ["Encounter", "populate-surgery-admissions", patientId],
    queryFn: () => searchResource<fhir4.Encounter>("Encounter", surgeryAdmissionParams),
    enabled: surgeryEnabled,
  });
  // 手術の前は実施記録が無いので、予定は記入の対象のオーダーから読む。
  const focusOrderId = options.focusOrderId ?? "";
  const plannedOrderParams = new URLSearchParams();
  plannedOrderParams.set("_id", focusOrderId);
  plannedOrderParams.append("_revinclude", "ServiceRequest:based-on");
  const plannedOrder = useQuery({
    queryKey: ["ServiceRequest", "search", "populate-planned-order", focusOrderId],
    queryFn: () => searchResource<fhir4.ServiceRequest>("ServiceRequest", plannedOrderParams),
    enabled: surgeryEnabled && Boolean(focusOrderId),
  });
  const surgeryQueries = [surgeryRecord, surgeryAdmissions, plannedOrder];

  // ---- 口腔診査(式が参照するときだけ) ----
  // 最新の診査の見出しを 1 件引き、その identifier で診査全体(歯・口腔全体)を読む。
  const oralHeaderParams = new URLSearchParams();
  oralHeaderParams.set("subject", `Patient/${patientId}`);
  oralHeaderParams.set("code", `${ORAL_EXAM_CODE_SYSTEM}|snapshot`);
  oralHeaderParams.set("_sort", "-date");
  oralHeaderParams.set("_count", "1");
  const oralHeader = useQuery({
    queryKey: ["Observation", "search", "populate-oral-exam", patientId],
    queryFn: () => searchResource<fhir4.Observation>("Observation", oralHeaderParams),
    enabled: Boolean(patientId && oralExam),
  });
  const oralHeaderResource = resourcesOfType<fhir4.Observation>(oralHeader.data?.data, "Observation")[0];
  const oralSnapshotId = oralHeaderResource ? summarizeOralExamHeader(oralHeaderResource).snapshotId : "";
  const oralSnapshot = useOralExamSnapshot(oralExam ? oralSnapshotId || undefined : undefined);
  const oralQueries = [oralHeader, oralSnapshot];

  // ---- 最終来院日・記入回数(式が参照するときだけ) ----
  const encounterParams = new URLSearchParams();
  encounterParams.set("patient", `Patient/${patientId}`);
  encounterParams.set("status", "in-progress,finished");
  encounterParams.set("_sort", "-date");
  encounterParams.set("_count", "1");
  const lastEncounter = useQuery({
    queryKey: ["Encounter", "populate-last", patientId],
    queryFn: () => searchResource<fhir4.Encounter>("Encounter", encounterParams),
    enabled: Boolean(patientId && lastVisit),
  });

  const registrationParams = new URLSearchParams();
  registrationParams.set("patient", `Patient/${patientId}`);
  registrationParams.set("questionnaire", canonicals.join(","));
  registrationParams.set("_elements", "id,status");
  registrationParams.set("_count", "100");
  const registrations = useQuery({
    queryKey: ["QuestionnaireResponse", "search", "populate-registrations", patientId, canonicals.join(",")],
    queryFn: () => searchResource<fhir4.QuestionnaireResponse>("QuestionnaireResponse", registrationParams),
    enabled: Boolean(patientId && sequence) && canonicals.length > 0,
  });
  const visitQueries = [lastEncounter, registrations];

  // ---- いまの食事(式が参照するときだけ) ----
  const mealParams = new URLSearchParams();
  mealParams.set("subject", `Patient/${patientId}`);
  mealParams.set("category", `${ORDER_TYPE_SYSTEM}|${MEAL_ORDER_TYPE.code}`);
  mealParams.set("status", "active");
  setOrderPeriod(mealParams, today, today);
  mealParams.set("_sort", "-authoredon");
  mealParams.set("_count", "20");
  const mealOrders = useQuery({
    queryKey: ["ServiceRequest", "search", "populate-meal", patientId, today],
    queryFn: () => searchResource<fhir4.ServiceRequest>("ServiceRequest", mealParams),
    enabled: Boolean(patientId && mealDiet),
  });

  // ---- 留置中の留置物(式が参照するときだけ) ----
  const lineDrainParams = new URLSearchParams();
  lineDrainParams.set("patient", `Patient/${patientId}`);
  lineDrainParams.set("category", `${LINE_DRAIN_CATEGORY_SYSTEM}|${LINE_DRAIN_CATEGORY.code}`);
  lineDrainParams.set("status", "in-progress");
  lineDrainParams.set("_count", "100");
  const lineDrains = useQuery({
    queryKey: ["Procedure", "search", patientId, "line-drain", "populate"],
    queryFn: () => searchResource<fhir4.Procedure>("Procedure", lineDrainParams, { strict: true }),
    enabled: Boolean(patientId && devices),
  });

  // ---- 体内にある植込み機器(式が参照するときだけ。MRI 対応は機器が持つので _include で添える) ----
  const implantParams = new URLSearchParams();
  implantParams.set("patient", `Patient/${patientId}`);
  implantParams.set("category", `${IMPLANT_CATEGORY_SYSTEM}|${IMPLANT_CATEGORY.code}`);
  implantParams.set("status", "in-progress");
  implantParams.append("_include", "Procedure:focal-device");
  implantParams.set("_count", "100");
  const implants = useQuery({
    queryKey: ["Procedure", "search", patientId, "implant", "populate"],
    queryFn: () => searchResource<fhir4.Procedure>("Procedure", implantParams, { strict: true }),
    enabled: Boolean(patientId && implantsUsed),
  });

  // ---- 記入の対象の植込み機器(式が参照し、対象の Procedure があるときだけ) ----
  const suspectDeviceParams = new URLSearchParams();
  suspectDeviceParams.set("_id", focusProcedureId);
  suspectDeviceParams.append("_include", "Procedure:focal-device");
  const focusImplant = useQuery({
    queryKey: ["Procedure", "search", patientId, "implant", "populate-suspect", focusProcedureId],
    queryFn: () => searchResource<fhir4.Procedure>("Procedure", suspectDeviceParams, { strict: true }),
    enabled: Boolean(patientId && suspectDevice && focusProcedureId),
  });

  // ---- 記入の対象の有害事象・輸血副作用・薬剤アレルギー(式が参照し、対象があるときだけ) ----
  // 輸血副作用は被疑薬(製剤)と使用目的のために、実施記録のハブ・バッグ・オーダーを添える。
  const focusObservationId = options.focusObservationId ?? "";
  const focusAllergyId = options.focusAllergyId ?? "";
  const focusType = focusAllergyId ? "AllergyIntolerance" : "Observation";
  const adverseEventParams = new URLSearchParams();
  adverseEventParams.set("_id", focusAllergyId || focusObservationId);
  if (!focusAllergyId) {
    adverseEventParams.set("_include", "Observation:part-of");
    adverseEventParams.append("_revinclude:iterate", "MedicationAdministration:part-of");
    adverseEventParams.append("_include:iterate", "Procedure:based-on");
  }
  const focusAdverseEvent = useQuery({
    queryKey: [focusType, "search", patientId, "adverse-event", "populate", focusAllergyId || focusObservationId],
    queryFn: () => searchResource<fhir4.Resource>(focusType, adverseEventParams, { strict: true }),
    enabled: Boolean(patientId && adverseEvent && (focusAllergyId || focusObservationId)),
  });

  // ---- 記入の対象の検査結果(式が発生届の変数を参照し、対象があるときだけ) ----
  // 結果のレポートと、同じレポートの結果・検体を添える(細菌検査は材料と薬剤感受性が要る)。
  const notifiableLabParams = new URLSearchParams();
  notifiableLabParams.set("_id", focusObservationId);
  notifiableLabParams.set("_revinclude", "DiagnosticReport:result");
  notifiableLabParams.append("_include:iterate", "DiagnosticReport:result");
  notifiableLabParams.append("_include:iterate", "DiagnosticReport:specimen");
  const focusNotifiableLab = useQuery({
    queryKey: ["Observation", "search", patientId, "notifiable-lab", "populate", focusObservationId],
    queryFn: () => searchResource<fhir4.Resource>("Observation", notifiableLabParams, { strict: true }),
    enabled: Boolean(patientId && notifiable && focusObservationId),
  });

  // ---- 最新のリハビリオーダー(式が参照するときだけ) ----
  // ---- 化学療法(%regimen を参照するときだけ。化学療法タブと同じ読み方) ----
  const regimenPatientId = regimen ? patientId : undefined;
  const regimenApplications = useRegimenApplications(regimenPatientId);
  const regimenOrders = useRegimenDayOrders(
    regimenPatientId,
    (regimenApplications.data?.applications ?? []).map((application) => application.instanceId),
  );
  const regimenAdverseEvents = usePatientAdverseEvents(regimenPatientId);
  const regimenYakkaCodes = useYakkaCodes(
    useMemo(() => (regimen ? medicineCodesWithoutYj(regimenOrders.data ?? []) : []), [regimen, regimenOrders.data]),
  );
  const regimenQueries = [regimenApplications, regimenOrders, regimenAdverseEvents, regimenYakkaCodes];

  const rehabParams = new URLSearchParams();
  rehabParams.set("subject", `Patient/${patientId}`);
  rehabParams.set("category", `${ORDER_TYPE_SYSTEM}|${REHAB_ORDER_TYPE.code}`);
  rehabParams.set("status", "active,completed");
  rehabParams.set("_sort", "-authoredon");
  rehabParams.set("_count", "5");
  const rehabOrders = useQuery({
    queryKey: ["ServiceRequest", "search", "populate-rehab", patientId],
    queryFn: () => searchResource<fhir4.ServiceRequest>("ServiceRequest", rehabParams),
    enabled: Boolean(patientId && rehab),
  });

  // ---- 最新の口腔機能の検査(式が参照するときだけ) ----
  const oralFunctionParams = new URLSearchParams();
  oralFunctionParams.set("patient", `Patient/${patientId}`);
  oralFunctionParams.set("code", ORAL_FUNCTION_CODES.map((code) => `${ORAL_FUNCTION_ITEM_SYSTEM}|${code}`).join(","));
  oralFunctionParams.set("_sort", "-date");
  oralFunctionParams.set("_count", "30");
  const oralFunctionObservations = useQuery({
    queryKey: ["Observation", "search", "populate-oral-function", patientId],
    queryFn: () => searchResource<fhir4.Observation>("Observation", oralFunctionParams, { strict: true }),
    enabled: Boolean(patientId && oralFunction),
  });

  const allConditions = useKarteConditions(patientId);
  const allergies = useActiveAllergies(patientId);
  const flags = useActiveFlags(patientId);
  const cautions = usePatientCautions();
  const bloodType = useBloodType(patientId);
  const bodyMeasures = useBodyMeasures(patientId);
  const manualInfections = useManualInfections(patientId);
  const labInfections = useLabInfectionResults(patientId, HAS_LAB_MAPPED_TYPES);
  const admission = usePatientAdmission(patientId);
  const activeMedications = useActiveMedications(patientId, today);

  // ---- 過去 5 年の処方・注射の成分(式が参照するときだけ)。処方・注射の登録・取消で読み直すよう、オーダーのキーに載せる ----
  const medicationHistory = useQuery({
    queryKey: ["ServiceRequest", "search", "populate-medication-history", patientId, today],
    queryFn: () => fetchMedicationHistory(patientId ?? "", today),
    enabled: Boolean(patientId && medicationHistoryUsed),
  });

  // ---- 薬剤群(式が参照するときだけ)。群マスタと成分マスタを全件読んで手元で引く ----
  const drugGroups = useDrugGroups("", drugGroupsUsed);
  const medicineIngredients = useMedicineIngredients(drugGroupsUsed);
  const drugGroupsOf = useMemo(
    () =>
      drugGroups.data && medicineIngredients.data
        ? buildDrugGroupLookup(drugGroups.data, buildIngredientIndex(medicineIngredients.data))
        : undefined,
    [drugGroups.data, medicineIngredients.data],
  );

  // ---- この入院の回答(式が参照するときだけ) ----
  const answersEncounterId = options.encounterId ?? admission.data?.encounter.id ?? "";
  const admissionResponseParams = new URLSearchParams();
  admissionResponseParams.set("encounter", `Encounter/${answersEncounterId}`);
  admissionResponseParams.set("status", "completed,amended");
  admissionResponseParams.set("_count", "100");
  const admissionResponses = useQuery({
    queryKey: ["QuestionnaireResponse", "search", "populate-admission-answers", answersEncounterId],
    queryFn: () => searchResource<fhir4.QuestionnaireResponse>("QuestionnaireResponse", admissionResponseParams),
    enabled: admissionAnswers && Boolean(answersEncounterId),
  });

  // ---- 施設の変数が読む回答(式が参照するときだけ。テンプレートと範囲ごとに最新の 1 件) ----
  const answerTargets = useMemo(() => {
    const targets = new Map<string, { url: string; scope: string }>();
    for (const variable of custom.referenced) {
      if (variable.kind !== "answer" || !variable.questionnaire_url) continue;
      targets.set(answerTargetKey(variable), { url: variable.questionnaire_url, scope: variable.scope ?? "patient" });
    }
    return [...targets].map(([key, target]) => ({ key, ...target }));
  }, [custom.referenced]);
  const answerQueries = useQueries({
    queries: answerTargets.map(({ url, scope }) => {
      const params = new URLSearchParams();
      params.set("patient", `Patient/${patientId}`);
      // 版なしの url はどの版の回答にも一致する。
      params.set("questionnaire", url);
      params.set("status", "completed,amended");
      if (scope === "encounter") params.set("encounter", `Encounter/${answersEncounterId}`);
      params.set("_sort", "-authored");
      params.set("_count", "1");
      return {
        queryKey: ["QuestionnaireResponse", "search", "populate-variable", patientId, url, scope, answersEncounterId],
        queryFn: async () => {
          const result = await searchResource<fhir4.QuestionnaireResponse>("QuestionnaireResponse", params, {
            strict: true,
          });
          return resourcesOfType<fhir4.QuestionnaireResponse>(result.data, "QuestionnaireResponse")[0] ?? null;
        },
        enabled: Boolean(patientId) && (scope !== "encounter" || (Boolean(answersEncounterId) && !admission.isLoading)),
      };
    }),
  });
  const answerUpdatedKey = answerQueries.map((q) => q.dataUpdatedAt).join(",");
  const customVariableSources = useMemo(
    () => ({
      variables: customVariableItems,
      responses: Object.fromEntries(answerTargets.map(({ key }, index) => [key, answerQueries[index]?.data ?? null])),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customVariableItems, answerTargets, answerUpdatedKey],
  );

  const facility = useSelfOrganization();
  const session = useAuthSession();
  const practitionerId =
    options.authorId === undefined
      ? (session.data?.user?.practitioner_id ?? undefined)
      : (options.authorId ?? undefined);
  const practitioner = usePractitioner(practitionerId);
  const practitionerRoles = usePractitionerRoles(practitionerId);

  const queries = [
    conditions,
    labDetail,
    rxDetail,
    vitals,
    allConditions,
    allergies,
    flags,
    cautions,
    bloodType,
    bodyMeasures,
    manualInfections,
    labInfections,
    admission,
    activeMedications,
    session,
    practitioner,
    practitionerRoles,
  ];
  // isPending だと無効化したクエリ(感染症の検査由来など)で落ちないので isLoading で見る。
  const isLoading =
    queries.some((q) => q.isLoading) ||
    facility.isLoading ||
    labQueries.some((q) => q.isLoading) ||
    customVariables.isLoading ||
    answerQueries.some((q) => q.isLoading) ||
    cancerQueries.some((q) => q.isLoading) ||
    surgeryQueries.some((q) => q.isLoading) ||
    oralQueries.some((q) => q.isLoading) ||
    visitQueries.some((q) => q.isLoading) ||
    admissionResponses.isLoading ||
    mealOrders.isLoading ||
    lineDrains.isLoading ||
    implants.isLoading ||
    focusImplant.isLoading ||
    focusAdverseEvent.isLoading ||
    focusNotifiableLab.isLoading ||
    regimenQueries.some((q) => q.isLoading) ||
    rehabOrders.isLoading ||
    oralFunctionObservations.isLoading ||
    medicationHistory.isLoading ||
    drugGroups.isLoading ||
    medicineIngredients.isLoading ||
    recentLabs.isLoading;

  const author = practitioner.data?.data;
  const authorRoles = practitionerRoles.data?.data;

  const sources = useMemo((): Omit<PopulateSources, "patient"> => {
    const cautionsByCode = new Map<string, PatientCaution>(
      (cautions.data?.items ?? []).map((c) => [c.code, c]),
    );
    return {
      today,
      focusConditionId: options.focusConditionId,
      conditions: resourcesOfType<fhir4.Condition>(conditions.data?.data, "Condition"),
      allConditions: resourcesOfType<fhir4.Condition>(allConditions.data?.data, "Condition"),
      labDetail: labDetail.data?.data,
      prescriptionDetail: rxDetail.data?.data,
      labs,
      allergies: resourcesOfType<fhir4.AllergyIntolerance>(allergies.data?.data, "AllergyIntolerance"),
      bloodType: bloodType.summary,
      infections: summarizeInfections(
        resourcesOfType<fhir4.Observation>(manualInfections.data?.data, "Observation"),
        resourcesOfType<fhir4.Observation>(labInfections.data?.data, "Observation"),
      ),
      flags: resourcesOfType<fhir4.Flag>(flags.data?.data, "Flag"),
      cautionsByCode,
      bodyMeasures: resourcesOfType<fhir4.Observation>(bodyMeasures.data?.data, "Observation"),
      vitals: resourcesOfType<fhir4.Observation>(vitals.data?.data, "Observation"),
      admission: admission.data ?? null,
      activeMedications: activeMedications.data ?? [],
      facility: facility.organization ?? null,
      author: author
        ? {
            practitioner: author,
            roles: resourcesOfType<fhir4.PractitionerRole>(authorRoles, "PractitionerRole"),
          }
        : null,
      cancer: cancer
        ? ({
            pathoDetail: pathoDetail.data?.data,
            pathoSynoptic: (() => {
              const response = resourcesOfType<fhir4.QuestionnaireResponse>(
                pathoSynoptic.data?.data,
                "QuestionnaireResponse",
              )[0];
              return response
                ? {
                    response,
                    questionnaire: resourcesOfType<fhir4.Questionnaire>(pathoSynoptic.data?.data, "Questionnaire")[0],
                  }
                : undefined;
            })(),
            surgeries: resourcesOfType<fhir4.Procedure>(surgeries.data?.data, "Procedure"),
            regimens: resourcesOfType<fhir4.ServiceRequest>(regimens.data?.data, "ServiceRequest"),
            radiotherapy: (radiotherapy.data?.data.entry ?? [])
              .map((entry) => entry.resource)
              .filter((resource): resource is fhir4.Resource => Boolean(resource)),
          } satisfies CancerPopulateSources)
        : undefined,
      surgery: surgery
        ? surgerySourcesOf(surgeryRecord.data?.data, surgeryAdmissions.data?.data, plannedOrder.data?.data, focusOrderId)
        : undefined,
      oralExam: oralExam ? { snapshot: oralSnapshot.data?.snapshot } : undefined,
      lastEncounter: lastVisit
        ? resourcesOfType<fhir4.Encounter>(lastEncounter.data?.data, "Encounter")[0]
        : undefined,
      responseCount:
        sequence && canonicals.length > 0
          ? resourcesOfType<fhir4.QuestionnaireResponse>(registrations.data?.data, "QuestionnaireResponse").filter(
              (r) => r.status !== "entered-in-error" && r.status !== "stopped",
            ).length
          : undefined,
      admissionResponses: admissionAnswers
        ? resourcesOfType<fhir4.QuestionnaireResponse>(admissionResponses.data?.data, "QuestionnaireResponse")
        : undefined,
      mealOrders: mealDiet
        ? resourcesOfType<fhir4.ServiceRequest>(mealOrders.data?.data, "ServiceRequest").filter(isMealServiceRequest)
        : undefined,
      recentLabs: renal ? recentLabs.data : undefined,
      lineDrains: devices ? resourcesOfType<fhir4.Procedure>(lineDrains.data?.data, "Procedure") : undefined,
      implants: implantsUsed
        ? (implants.data?.data.entry ?? []).flatMap((entry) => (entry.resource ? [entry.resource] : []))
        : undefined,
      suspectDevice: (focusImplant.data?.data.entry ?? []).flatMap((entry) => (entry.resource ? [entry.resource] : [])),
      adverseEvent: (focusAdverseEvent.data?.data.entry ?? [])
        .map((entry) => entry.resource)
        .filter((resource): resource is fhir4.Resource => Boolean(resource)),
      notifiableLabResult: focusNotifiableLab.data
        ? {
            observationId: focusObservationId,
            resources: (focusNotifiableLab.data.data.entry ?? []).flatMap((entry) => (entry.resource ? [entry.resource] : [])),
          }
        : undefined,
      rehabOrders: rehab
        ? resourcesOfType<fhir4.ServiceRequest>(rehabOrders.data?.data, "ServiceRequest").filter(isRehabServiceRequest)
        : undefined,
      regimen: regimen
        ? {
            headers: regimenApplications.data?.headers ?? [],
            orders: regimenOrders.data ?? [],
            adverseEvents: regimenAdverseEvents.data ?? [],
            yakkaCodes: regimenYakkaCodes.data ?? new Map(),
          }
        : undefined,
      oralFunctionObservations: oralFunction
        ? resourcesOfType<fhir4.Observation>(oralFunctionObservations.data?.data, "Observation")
        : undefined,
      medicationHistory: medicationHistoryUsed ? medicationHistory.data : undefined,
      drugGroupsOf: drugGroupsUsed ? drugGroupsOf : undefined,
      customVariables: customVariableSources,
    };
  }, [
    today,
    options.focusConditionId,
    conditions.data,
    allConditions.data,
    labDetail.data,
    rxDetail.data,
    labs,
    allergies.data,
    bloodType.summary,
    manualInfections.data,
    labInfections.data,
    flags.data,
    cautions.data,
    bodyMeasures.data,
    vitals.data,
    admission.data,
    activeMedications.data,
    facility.organization,
    author,
    authorRoles,
    cancer,
    pathoDetail.data,
    pathoSynoptic.data,
    surgeries.data,
    regimens.data,
    radiotherapy.data,
    lastEncounter.data,
    registrations.data,
    surgery,
    oralExam,
    oralSnapshot.data,
    lastVisit,
    sequence,
    canonicals.length,
    surgeryRecord.data,
    surgeryAdmissions.data,
    plannedOrder.data,
    focusOrderId,
    admissionAnswers,
    admissionResponses.data,
    renal,
    recentLabs.data,
    mealDiet,
    mealOrders.data,
    devices,
    lineDrains.data,
    implantsUsed,
    implants.data,
    focusImplant.data,
    focusAdverseEvent.data,
    focusNotifiableLab.data,
    focusObservationId,
    regimen,
    regimenApplications.data,
    regimenOrders.data,
    regimenAdverseEvents.data,
    regimenYakkaCodes.data,
    rehab,
    rehabOrders.data,
    oralFunction,
    oralFunctionObservations.data,
    medicationHistoryUsed,
    medicationHistory.data,
    drugGroupsUsed,
    drugGroupsOf,
    customVariableSources,
  ]);

  return {
    isLoading,
    error:
      queries.find((q) => q.error)?.error ??
      facility.error ??
      labQueries.find((q) => q.error)?.error ??
      customVariables.error ??
      answerQueries.find((q) => q.error)?.error ??
      cancerQueries.find((q) => q.error)?.error ??
      surgeryQueries.find((q) => q.error)?.error ??
      oralQueries.find((q) => q.error)?.error ??
      visitQueries.find((q) => q.error)?.error ??
      admissionResponses.error ??
      mealOrders.error ??
      lineDrains.error ??
      implants.error ??
      focusImplant.error ??
      focusAdverseEvent.error ??
      focusNotifiableLab.error ??
      regimenQueries.find((q) => q.error)?.error ??
      rehabOrders.error ??
      oralFunctionObservations.error ??
      medicationHistory.error ??
      drugGroups.error ??
      medicineIngredients.error ??
      recentLabs.error ??
      null,
    sources,
  };
}

const MEDICATION_HISTORY_PAGE = 500;
const MEDICATION_HISTORY_MAX_PAGES = 10;

/**
 * 過去 5 年に出した処方・注射の薬剤(MedicationRequest)を読み、成分ごとの最終日にまとめる。
 * 有無の判定に使うので、上限で欠けたら投げる(complete)。取消・誤登録は除く。
 */
async function fetchMedicationHistory(patientId: string, today: string): Promise<MedicationHistoryEntry[]> {
  const params = new URLSearchParams();
  params.set("patient", `Patient/${patientId}`);
  params.set("authoredon", `ge${addDays(today, -MEDICATION_HISTORY_DAYS)}`);
  params.set("status:not", "cancelled,entered-in-error");
  params.set("_elements", "medicationCodeableConcept,authoredOn");
  params.set("_sort", "-authoredon");
  const { matches } = await searchAllPages<fhir4.MedicationRequest>("MedicationRequest", params, {
    page: MEDICATION_HISTORY_PAGE,
    maxPages: MEDICATION_HISTORY_MAX_PAGES,
    complete: true,
    strict: true,
  });
  const lines = medicationHistoryLines(matches);
  const missing = medicationHistoryCodesWithoutIngredient(lines);
  const yakkaCodes = missing.length > 0 ? await fetchYakkaCodes(missing) : new Map<string, string>();
  return medicationHistoryEntries(lines, yakkaCodes);
}

/** 手術の検索結果(ハブ + 子 + 測定値 + 申込)と入院から手術の変数の元データを組む。ハブは partOf を持たない手術の Procedure。 */
function surgerySourcesOf(
  surgeryBundle: fhir4.Bundle | undefined,
  admissionBundle: fhir4.Bundle | undefined,
  plannedOrderBundle: fhir4.Bundle | undefined,
  focusOrderId: string,
): SurgeryPopulateSources {
  const procedures = resourcesOfType<fhir4.Procedure>(surgeryBundle, "Procedure").filter(
    (procedure) => procedure.status !== "entered-in-error",
  );
  const hub = procedures.find((procedure) => isSurgeryProcedure(procedure) && !procedure.partOf?.length);
  const admissions = resourcesOfType<fhir4.Encounter>(admissionBundle, "Encounter");
  const plannedRequests = resourcesOfType<fhir4.ServiceRequest>(plannedOrderBundle, "ServiceRequest");
  const plannedHeader = plannedRequests.find((request) => request.id === focusOrderId);
  const plannedOrder = plannedHeader
    ? { order: plannedHeader, itemRequests: surgeryOrderItemRequests(plannedRequests, focusOrderId) }
    : undefined;
  if (!hub) return { admissions, plannedOrder };
  const partIds = new Set([hub.id ?? ""]);
  const children = procedures.filter((procedure) =>
    procedure.partOf?.some((reference) => reference.reference === `Procedure/${hub.id}`),
  );
  for (const child of children) if (child.id) partIds.add(child.id);
  const observations = resourcesOfType<fhir4.Observation>(surgeryBundle, "Observation").filter((observation) =>
    observation.partOf?.some((reference) => partIds.has(reference.reference?.split("/").pop() ?? "")),
  );
  const orderId = hub.basedOn?.find((r) => r.reference?.startsWith("ServiceRequest/"))?.reference?.split("/").pop();
  const order = resourcesOfType<fhir4.ServiceRequest>(surgeryBundle, "ServiceRequest").find((sr) => sr.id === orderId);
  const anesthesiaPreop = anesthesiaPreopsByOrderId(
    resourcesOfType<fhir4.QuestionnaireResponse>(surgeryBundle, "QuestionnaireResponse"),
  ).get(orderId ?? "");
  return { surgery: { hub, children, observations, order }, admissions, anesthesiaPreop, plannedOrder };
}
