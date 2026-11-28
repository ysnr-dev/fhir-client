import { useMemo } from "react";
import {
  useActiveAllergies,
  useCreateAllergy,
  useRadOrderDetail,
  useRadPerformDetail,
  useTreatmentAdverseEvents,
} from "../api/queries";
import { adverseEventLabel, adverseEventsOf } from "../fhir/adverseEventHelpers";
import {
  allergenFromYjCode,
  buildAllergy,
  emptyAllergyForm,
  medicationAllergenCodes,
  summarizeAllergy,
} from "../fhir/allergyHelpers";
import { serviceRequestsOf } from "../fhir/labOrderHelpers";
import { entryLabel, orderEntries, radOrderItemRequests, radOrderItems } from "../fhir/radOrderHelpers";
import { radContrastAgents, splitPerformBundle } from "../fhir/radResultHelpers";
import { orderDay } from "../fhir/shared";
import { AdverseEventEditor } from "./AdverseEventEditor";
import { ErrorBanner } from "./ErrorBanner";

// 放射線検査の副作用の記録(TreatmentRecordModal の中身。docs/rad-result-design.md §9)。
// 造影剤の副作用などを、オーダー 1 件に対する有害事象(CTCAE Grade)として残す。
// 使った造影剤はアレルギーに登録でき、登録すると次回の造影検査のオーダーで警告が出る。

/** 造影剤の副作用でよく選ぶ用語(CTCAE の日本語表記)。ここに無いものは検索から選ぶ。 */
const CONTRAST_REACTION_TERMS = [
  "悪心",
  "嘔吐",
  "蕁麻疹",
  "そう痒症",
  "潮紅",
  "アナフィラキシー",
  "気管支痙攣",
  "低血圧",
  "注入部位血管外漏出",
];

interface Props {
  patientId: string;
  srId: string;
}

export function RadAdverseEventPanel({ patientId, srId }: Props) {
  const detail = useRadOrderDetail(srId);
  const perform = useRadPerformDetail(srId);
  const events = useTreatmentAdverseEvents(srId);
  const { allergies } = useActiveAllergies(patientId);
  const createAllergy = useCreateAllergy();

  const requests = useMemo(() => serviceRequestsOf(detail.data?.data), [detail.data]);
  const order = requests.find((request) => request.id === srId);
  const records = useMemo(() => adverseEventsOf(events.data ?? [], srId), [events.data, srId]);
  const agents = useMemo(
    () => radContrastAgents(splitPerformBundle(perform.data?.data).administrations),
    [perform.data],
  );
  const registeredCodes = useMemo(
    () => new Set(allergies.map((allergy) => summarizeAllergy(allergy).jfagyCode)),
    [allergies],
  );

  if (detail.isPending) return <p>読み込み中...</p>;
  if (!order) return <ErrorBanner error={detail.error ?? new Error("放射線検査が見つかりません")} />;

  const day = orderDay(order);
  const name = orderEntries(radOrderItems(order, radOrderItemRequests(requests, srId)))
    .map(entryLabel)
    .join("、");

  function registerAllergy(agent: { name: string; yjCode: string }) {
    const allergen = allergenFromYjCode(agent.yjCode, agent.name);
    if (!allergen) return;
    createAllergy.mutate(
      buildAllergy(
        {
          ...emptyAllergyForm(),
          allergen,
          onsetDate: records[records.length - 1]?.onset ?? day,
          // 記録した副作用を症状に写す。重症度は医師が判断するのでここでは入れない。
          reaction: records.map(adverseEventLabel).join("、"),
          note: `放射線検査(${day})の副作用の記録から登録`,
        },
        patientId,
      ),
    );
  }

  return (
    <>
      <AdverseEventEditor
        patientId={patientId}
        target={{ treatmentSrId: srId, treatmentType: "rad", name }}
        title={`${day} ${name}`.trim()}
        records={records}
        candidates={CONTRAST_REACTION_TERMS}
        error={detail.error ?? perform.error ?? events.error}
        emptyMessage="この検査の副作用の記録はありません"
      />
      {agents.length > 0 && (
        <fieldset className="regimen-apply__fields">
          <legend>使用した造影剤</legend>
          <ErrorBanner error={createAllergy.error} />
          <ul className="regimen-adverse__list">
            {agents.map((agent) => {
              const code = medicationAllergenCodes(agent.yjCode)?.brand ?? "";
              const registered = Boolean(code) && registeredCodes.has(code);
              return (
                <li key={agent.key} className="regimen-adverse__item">
                  <span className="regimen-adverse__term">{agent.label}</span>
                  <span className="regimen-adverse__actions">
                    {registered ? (
                      <span className="order-select__muted">アレルギー登録済</span>
                    ) : (
                      <button
                        type="button"
                        className="rp-card__compact-button"
                        // 副作用の記録が無いままアレルギーにはしない。YJ コードの無い薬は照合できないので登録しない。
                        disabled={records.length === 0 || !code || createAllergy.isPending}
                        title={!code ? "YJ コードが無いため登録できません" : undefined}
                        onClick={() => registerAllergy(agent)}
                      >
                        アレルギー登録
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
    </>
  );
}
