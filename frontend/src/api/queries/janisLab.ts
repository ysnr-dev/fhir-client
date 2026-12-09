import { useQuery } from "@tanstack/react-query";
import { janisMonthRange, janisPatientId, janisReadFrom, type JanisRowSource } from "../../fhir/janisLabHelpers";
import { fetchMissingPatients, searchExtractRecords, subjectIdOf } from "./extractRecords";

// JANIS 検査部門の提出ファイル(docs/janis-lab-export-design.md)の読み込み。細菌検査結果のレポートを
// 採取日で提出月の 30 日前から月末まで引き、結果・検体と、検体提出日(受付日)を出すためのオーダーの進捗を添える。
// 提出ファイルは欠けると黙って件数が減るので、読み切れなければ truncated を返して出力させない。

const JANIS_PAGING = { page: 100, maxPages: 50 };

export interface JanisLabSource extends JanisRowSource {
  /** Patient の id → JANIS の患者 ID。鍵が無ければ空。 */
  patientIds: Map<string, string>;
  truncated: boolean;
}

async function fetchJanisLabSource(month: string, idKey: string): Promise<JanisLabSource> {
  const signal = new AbortController().signal;
  const params = new URLSearchParams();
  params.set("category", "MB");
  params.append("date", `ge${janisReadFrom(month)}`);
  params.append("date", `le${janisMonthRange(month).to}`);
  params.set("status:not", "entered-in-error,cancelled");
  params.append("_include", "DiagnosticReport:result");
  params.append("_include", "DiagnosticReport:specimen");
  params.append("_include", "DiagnosticReport:based-on");
  params.set("_revinclude:iterate", "Task:focus");
  const page = await searchExtractRecords<fhir4.DiagnosticReport>("DiagnosticReport", params, undefined, signal, JANIS_PAGING);
  const observations = new Map<string, fhir4.Observation>();
  const specimens = new Map<string, fhir4.Specimen>();
  const tasks: fhir4.Task[] = [];
  for (const resource of page.included) {
    if (!resource.id) continue;
    if (resource.resourceType === "Observation") observations.set(resource.id, resource as fhir4.Observation);
    else if (resource.resourceType === "Specimen") specimens.set(resource.id, resource as fhir4.Specimen);
    else if (resource.resourceType === "Task") tasks.push(resource as fhir4.Task);
  }
  const ids = [...new Set(page.matches.map(subjectIdOf).filter(Boolean))];
  await fetchMissingPatients(ids, page.patients, signal);
  const patientIds = new Map<string, string>();
  if (idKey) {
    for (const id of ids) patientIds.set(id, await janisPatientId(idKey, id));
  }
  return { reports: page.matches, observations, specimens, patients: page.patients, tasks, patientIds, truncated: page.truncated };
}

/** 提出月(YYYY-MM)の細菌検査結果。idKey は施設設定の患者 ID の鍵。 */
export function useJanisLabSource(month: string, idKey: string) {
  return useQuery({
    queryKey: ["DiagnosticReport", "search", "janis-lab", month, idKey],
    queryFn: () => fetchJanisLabSource(month, idKey),
    enabled: /^\d{4}-\d{2}$/.test(month),
  });
}
