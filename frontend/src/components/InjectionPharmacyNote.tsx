import { isReceivedByPharmacy } from "../fhir/injectionChangeNoticeHelpers";
import { injectionTaskStatus, injectionTaskStatusDisplay } from "../fhir/injectionTaskHelpers";

/** 編集・中止・削除の対象のうち、薬剤部が受け付けた後の日数(「薬剤部: 受付済 2日・払出済 1日」)。無ければ出さない。 */
export function InjectionPharmacyNote({ tasks }: { tasks: (fhir4.Task | undefined)[] }) {
  const counts = new Map<string, number>();
  for (const status of tasks.map(injectionTaskStatus).filter(isReceivedByPharmacy)) {
    const label = injectionTaskStatusDisplay(status);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  return (
    <p className="injection-pharmacy-note" role="status">
      {`薬剤部: ${[...counts].map(([label, count]) => `${label} ${count}日`).join("・")}`}
    </p>
  );
}
