import { useMedicineDoseFactors, useRegimen } from "../api/masterQueries";
import { useRegimenDayOrders, useRegimenHeaders, useTreatmentAdverseEvents } from "../api/queries";
import { compareWeight } from "../fhir/regimenCheckHelpers";
import {
  cycleDayLabel,
  dayOrderBodyOf,
  previousCycleOf,
  regimenDayOrderKind,
  regimenOrderOf,
  sortByRp,
  withheldOnDay,
  withheldText,
  type RegimenDayOrder,
  type RegimenOrderRef,
} from "../fhir/regimenOrderHelpers";
import {
  adverseEventsForVerification,
  intervalFromPrevious,
  verificationDoses,
  type DoseInterval,
  type VerificationDose,
} from "../fhir/regimenVerificationHelpers";
import { codingBySystem, orderDay } from "../fhir/shared";
import { MEDICINE_CODE_SYSTEM } from "../fhir/prescriptionHelpers";
import { useRegimenLabChecks } from "../hooks/useRegimenLabChecks";
import { ErrorBanner } from "./ErrorBanner";
import { RegimenDecisionMark, RegimenHeldMark } from "./RegimenDecision";
import { RegimenLabCheck, RegimenPreviousAdverseEvents } from "./RegimenPreCheck";

// 処方監査に出す化学療法の確認(docs/chemo-regimen-design.md §8.37)。レジメンから出た日オーダーだけに出す。

interface Props {
  patientId: string;
  serviceRequest: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
}

export function RegimenVerification(props: Props) {
  const ref = regimenOrderOf(props.serviceRequest);
  return ref && <RegimenVerificationSection {...props} orderRef={ref} />;
}

function RegimenVerificationSection({
  patientId,
  serviceRequest,
  medicationRequests,
  orderRef,
}: Props & { orderRef: RegimenOrderRef }) {
  const date = orderDay(serviceRequest);
  const headers = useRegimenHeaders([orderRef.regimenSrId]);
  const application = headers.data?.get(orderRef.regimenSrId) ?? null;
  const regimen = useRegimen(orderRef.code || null);
  const dayOrders = useRegimenDayOrders(patientId, [orderRef.instanceId]);
  const adverseEvents = useTreatmentAdverseEvents(orderRef.regimenSrId);
  const orders = dayOrders.data ?? [];
  const body = dayOrderBodyOf(orderRef, medicationRequests, application);
  const lab = useRegimenLabChecks({
    patientId,
    criteria: regimen.data?.lab_criteria,
    date,
    fallbackWeight: body?.weight ?? null,
  });
  // 量は、レジメンの薬剤と、前クールから今回までのオーダーに載っている薬剤の単位で換算する。
  const factors = useMedicineDoseFactors([
    ...(regimen.data?.steps.flatMap((step) => step.drugs.map((drug) => drug.medicine_code)) ?? []),
    ...[...medicationRequests, ...orders.flatMap((o) => o.medicationRequests)].flatMap(
      (mr) => codingBySystem(mr.medicationCodeableConcept?.coding, MEDICINE_CODE_SYSTEM)?.code ?? [],
    ),
  ]);

  const saved = orders.find((o) => o.serviceRequest.id === serviceRequest.id);
  const order: RegimenDayOrder = {
    kind: regimenDayOrderKind(serviceRequest),
    status: saved?.status ?? "requested",
    decision: saved?.decision,
    serviceRequest,
    medicationRequests: sortByRp(medicationRequests),
    ref: orderRef,
    date,
  };
  const previous = previousCycleOf(orders, orderRef.cycle);
  const interval = application ? intervalFromPrevious(order, orders, regimen.data, application.cycleDays) : null;
  const weightChange = compareWeight(body?.weight ?? null, lab.weight?.value ?? null);
  const withheld = withheldText(withheldOnDay(orderRef), orderRef.withheldReason);
  const ready = !regimen.isPending && !headers.isPending && !dayOrders.isPending && !factors.isPending;

  return (
    <div className="rx-verification__regimen">
      <ErrorBanner
        error={
          regimen.error ??
          headers.error ??
          dayOrders.error ??
          factors.error ??
          lab.labResults.error ??
          adverseEvents.error
        }
      />
      <dl className="rx-verification__patient">
        <dt>化学療法</dt>
        <dd>
          {`${orderRef.name} ${cycleDayLabel(orderRef)}`}
          {saved && <RegimenDecisionMark task={saved.decision} order={serviceRequest} status={saved.status} />}
          <RegimenHeldMark held={application?.status === "on-hold"} />
        </dd>
        <dt>投与間隔</dt>
        <dd>
          {!ready ? (
            "読み込み中..."
          ) : interval ? (
            <IntervalLabel interval={interval} />
          ) : application && dayOrders.data ? (
            "前回の投与なし"
          ) : (
            "確認できません"
          )}
        </dd>
        <dt>算出の体格</dt>
        <dd>
          {[
            body ? `体表面積 ${body.bsa} m²` : "",
            body?.weight ? `体重 ${body.weight} kg` : "",
            body?.weight && lab.weight ? `直近 ${lab.weight.value} kg(${lab.weight.date})` : "",
          ]
            .filter(Boolean)
            .join(" / ") || "-"}
          {weightChange?.warn && (
            <span className="regimen-check__verdict--out">{signedPercent(weightChange.deltaKg / (body?.weight ?? 1))}</span>
          )}
        </dd>
        {orderRef.reduction && (
          <>
            <dt>減量理由</dt>
            <dd>{orderRef.reduction}</dd>
          </>
        )}
        {withheld && (
          <>
            <dt>休薬</dt>
            <dd>{withheld}</dd>
          </>
        )}
      </dl>
      {ready && regimen.data && factors.data && (
        <DoseTable
          doses={verificationDoses(order, regimen.data, previous, application, factors.data.factors)}
          previousCycle={previous?.cycle ?? null}
        />
      )}
      {regimen.data && !lab.labResults.isPending && <RegimenLabCheck checks={lab.checks} summary={lab.summary} />}
      <RegimenPreviousAdverseEvents
        cycle={orderRef.cycle}
        records={adverseEventsForVerification(adverseEvents.data ?? [], order)}
      />
    </div>
  );
}

function signedPercent(ratio: number): string {
  const percent = Math.round(ratio * 100);
  return `${percent > 0 ? "+" : ""}${percent}%`;
}

function IntervalLabel({ interval }: { interval: DoseInterval }) {
  const { previous, days, planned, done } = interval;
  const gap = days - planned;
  return (
    <>
      {`${days} 日(予定 ${planned} 日) 前回 ${cycleDayLabel(previous.ref)} ${previous.date}`}
      {!done && "(実施の記録なし)"}
      {gap < 0 && <span className="regimen-check__verdict--out">{`${-gap} 日短い`}</span>}
      {gap > 0 && <span className="regimen-apply__delta">{`${gap} 日延期`}</span>}
    </>
  );
}

function DoseTable({ doses, previousCycle }: { doses: VerificationDose[]; previousCycle: number | null }) {
  return (
    <table className="master-search__table rx-verification__doses">
      <thead>
        <tr>
          <th>薬剤</th>
          <th>基準</th>
          <th>計算量</th>
          <th>今回</th>
          <th>{previousCycle !== null ? `第 ${previousCycle} クール` : "前クール"}</th>
        </tr>
      </thead>
      <tbody>
        {doses.map((dose) => (
          <tr key={dose.key}>
            <td>{dose.name}</td>
            <td>{dose.basis || "—"}</td>
            <td>
              {dose.expected || "—"}
              {dose.formula && <span className="regimen-cumulative__sub">{dose.formula}</span>}
            </td>
            <td>
              {dose.withheld ? "休薬" : dose.current || "—"}
              {!dose.withheld && dose.ratio !== null && dose.ratio !== 100 && (
                <span className="regimen-apply__delta">{`${dose.ratio}%`}</span>
              )}
              {(dose.deviation !== null || dose.warn) && (
                <span className={dose.warn ? "regimen-check__verdict--out" : "regimen-apply__delta"}>
                  {dose.deviation !== null ? `計算量と ${signedPercent(dose.deviation)}` : "標準量を超過"}
                </span>
              )}
            </td>
            <td>
              {dose.previous || "—"}
              {dose.change !== null && (
                <span className="regimen-apply__delta">{`今回 ${signedPercent(dose.change)}`}</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
