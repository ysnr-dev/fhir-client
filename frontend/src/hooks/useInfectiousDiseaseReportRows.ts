import { useMemo } from "react";
import {
  useFacilitySettings,
  useInfectiousDiseaseReports,
  useNotifiableConditions,
  useNotifiableDetections,
  useNotifiableExclusions,
} from "../api/queries";
import { conditionPatientId } from "../fhir/conditionTemplateHelpers";
import {
  DEFAULT_INFECTIOUS_DISEASE_REPORT,
  infectiousDiseaseReportRows,
  type InfectiousDiseaseReportRow,
} from "../fhir/infectiousDiseaseReportHelpers";

export interface InfectiousDiseaseReportRows {
  rows: InfectiousDiseaseReportRow[];
  patients: Map<string, fhir4.Patient>;
  /** 発生届のテンプレートの url。 */
  templateUrl: string;
  loading: boolean;
  errors: unknown[];
  truncated: boolean;
}

/**
 * 感染症の発生届の一覧の行(docs/infectious-disease-report-design.md §4)。期間(病名は診断日、検査結果は採取日)の
 * 届出対象の病名と検査結果からの検知を読み、その患者の発生届の回答と対象外の判定を突き合わせる。
 * 一覧とホームのカードが同じ読み込みを使う。
 */
export function useInfectiousDiseaseReportRows(from: string, to: string, today: string): InfectiousDiseaseReportRows {
  const facility = useFacilitySettings();
  const templateUrl = (facility.data?.infectious_disease_report ?? DEFAULT_INFECTIOUS_DISEASE_REPORT).template;
  const candidates = useNotifiableConditions(from, to);
  const detected = useNotifiableDetections(from, to);
  const conditions = useMemo(() => candidates.data?.conditions ?? [], [candidates.data]);
  const detections = useMemo(() => detected.data?.detections ?? [], [detected.data]);
  const patientIds = useMemo(
    () => [...conditions.map(conditionPatientId), ...detections.map((detection) => detection.patientId)],
    [conditions, detections],
  );
  const sourcesReady = !candidates.isLoading && !detected.isLoading;
  // 病名と検知の両方が揃ってから読む(片方ずつ届くたびに回答と判定を読み直さない)。
  const reports = useInfectiousDiseaseReports(sourcesReady ? templateUrl : "", patientIds);
  const exclusions = useNotifiableExclusions(sourcesReady ? patientIds : []);

  const rows = useMemo(
    () =>
      infectiousDiseaseReportRows(
        conditions,
        detections,
        reports.data?.responses ?? [],
        exclusions.data?.exclusions ?? [],
        today,
      ),
    [conditions, detections, reports.data, exclusions.data, today],
  );
  const patients = useMemo(
    () => new Map([...(candidates.data?.patients ?? []), ...(detected.data?.patients ?? [])]),
    [candidates.data, detected.data],
  );

  return {
    rows,
    patients,
    templateUrl,
    loading: !sourcesReady || reports.isLoading || exclusions.isLoading || facility.isLoading,
    errors: [candidates.error, detected.error, reports.error, exclusions.error, facility.error],
    truncated: Boolean(
      candidates.data?.truncated || detected.data?.truncated || reports.data?.truncated || exclusions.data?.truncated,
    ),
  };
}
