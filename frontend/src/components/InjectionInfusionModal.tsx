import { useMemo, useState } from "react";
import { useCurrentPractitioner } from "../api/authQueries";
import type { Medicine } from "../api/masterClient";
import { useMedicineDoseFactors } from "../api/masterQueries";
import { useRegisterInjectionPerform } from "../api/queries";
import { unscopedAdvisories } from "../fhir/advisoryHelpers";
import { groupInjectionByRp, injectionRoutesByRp, injectionUsageSummary, rpDoseTotal } from "../fhir/injectionHelpers";
import {
  infusedMilliliters,
  infusionFinishAt,
  INFUSION_EVENT_OPTIONS,
  infusionProblem,
  infusionStepDisplay,
  infusionSteps,
  millilitersLabel,
  stepMilliliters,
  type InfusionEvent,
  type InfusionEventKind,
  type InfusionStep,
} from "../fhir/injectionInfusionHelpers";
import {
  buildInfusionEventsBundle,
  infusionPerforms,
  infusionPeriodOf,
  infusionRpOf,
  type InjectionPerformDisplay,
} from "../fhir/injectionPerformHelpers";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";
import { YJ_CODE_SYSTEM } from "../fhir/prescriptionHelpers";
import type { RouteContext } from "../fhir/drugCheckHelpers";
import { codingBySystem, referenceIdOfType } from "../fhir/shared";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { useInfusionRateAdvisories, type InfusionRateRp } from "../hooks/useInfusionRateAdvisories";
import { useNow } from "../hooks/useNow";
import { nowDateTimeInput } from "../lib/dates";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryNotice } from "./AdvisoryNotice";
import { ErrorBanner } from "./ErrorBanner";
import { InjectionPerformModal } from "./InjectionPerformModal";
import { Modal } from "./Modal";
import { RemoveRowButton } from "./RemoveRowButton";

// 点滴 1 本の投与経過。開始からの速度変更・中断・再開を並べ、1 件ずつ足す・消す。「終了」は実施入力と同じ
// 画面を開き、終了時刻と入った量を記録する。
//
// 開いたまま続けて記録できるよう、実施記録は開いた時点で止めずに読み直したものを使う。オーダーが中止に
// なっていても、つないだままの点滴を終わらせられるよう開ける。

interface Props {
  order: fhir4.ServiceRequest;
  medicationRequests: fhir4.MedicationRequest[];
  /** このオーダーの実施記録すべて。 */
  performs: InjectionPerformDisplay[];
  /** 最初に見せる実施記録。省くと投与中のもの。 */
  initialId?: string;
  onClose: () => void;
}

const dateTimeLabel = (at: string) => at.slice(5).replace("-", "/").replace("T", " ");

export function InjectionInfusionModal({ order, medicationRequests, performs, initialId, onClose }: Props) {
  const candidates = infusionPerforms(performs, medicationRequests);
  const [selectedId, setSelectedId] = useState(
    () => initialId ?? (candidates.find((perform) => perform.running) ?? candidates.at(-1))?.id,
  );
  const [finishing, setFinishing] = useState(false);
  // 保存した版。読み直して版が進むまで、次の記録をさせない。
  const [savedVersion, setSavedVersion] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const register = useRegisterInjectionPerform();
  useNow(true);
  const now = nowDateTimeInput();

  const perform = candidates.find((p) => p.id === selectedId);
  const medicines = useMemo(() => administeredMedicines(perform?.administrations ?? []), [perform?.administrations]);
  const { data: conversions } = useMedicineDoseFactors(medicines.map(({ medicine }) => medicine.medicine_code));

  if (!perform) {
    return (
      <Modal title="投与経過" onClose={onClose}>
        <p className="order-select__muted">この実施記録は取り消されています。</p>
      </Modal>
    );
  }

  if (finishing) {
    return (
      <InjectionPerformModal
        order={order}
        medicationRequests={medicationRequests}
        performs={performs}
        target={perform}
        finishing
        onClose={() => setFinishing(false)}
      />
    );
  }

  const rpNumber = infusionRpOf(perform, medicationRequests);
  const rp = groupInjectionByRp(medicationRequests).find((group) => group.rpNumber === rpNumber);
  const infusion = infusionPeriodOf(perform);
  const steps = infusionSteps(infusion, now);
  const infused = perform.running || infusion.endedAt ? infusedMilliliters(steps) : null;
  const volume = rpDoseTotal(
    medicines.map(({ medicine, dose }) => ({ medicine, dose: String(dose) })),
    conversions,
  );
  const totalMl = volume.unconvertible === 0 && volume.ml > 0 ? volume.ml : null;
  const finishAt = perform.running ? infusionFinishAt(steps, totalMl, now) : "";
  const version = perform.hub.meta?.versionId ?? "";
  const busy = register.isPending || savedVersion === `${perform.id}/${version}`;
  const lastRate = steps.findLast((step) => step.kind !== "pause" && step.rate !== null)?.rate ?? null;

  function save(events: InfusionEvent[]) {
    const error = infusionProblem({ ...infusion, events });
    setProblem(error);
    if (error || !perform) return;
    register.mutate(
      { order, performs, target: perform, buildBundle: () => buildInfusionEventsBundle(perform, events) },
      { onSuccess: () => setSavedVersion(`${perform.id}/${version}`) },
    );
  }

  function removeStep(step: InfusionStep) {
    if (!window.confirm(`${dateTimeLabel(step.at)} の${infusionStepDisplay(step.kind)}を削除します。よろしいですか?`)) return;
    save(infusion.events.filter((event) => event !== step.event));
  }

  const summary = [
    { label: "状態", value: perform.statusNote || "実施" },
    {
      label: "速度",
      value: perform.running && steps.at(-1)?.kind !== "pause" && lastRate !== null ? `${lastRate}mL/h` : "-",
    },
    { label: "積算", value: infused === null ? "-" : millilitersLabel(infused) },
    { label: "総量", value: totalMl === null ? "-" : millilitersLabel(totalMl) },
    ...(perform.running ? [{ label: "終了予定", value: finishAt ? dateTimeLabel(finishAt) : "-" }] : []),
  ];

  return (
    <Modal title="投与経過" onClose={onClose} className="modal--wide">
      {problem && (
        <div className="error-banner" role="alert">
          <p className="error-banner__line error-banner__line--error">{problem}</p>
        </div>
      )}
      <ErrorBanner error={register.error} />

      {candidates.length > 1 && (
        <div className="transfusion-order__chips injection-infusion__records" role="group" aria-label="実施記録">
          {candidates.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              aria-pressed={candidate.id === perform.id}
              className={`transfusion-chip${candidate.id === perform.id ? " transfusion-chip--selected" : ""}`}
              onClick={() => {
                setSelectedId(candidate.id);
                setProblem(null);
              }}
            >
              {`RP${infusionRpOf(candidate, medicationRequests)} ${candidate.performedAt.slice(5).replace("-", "/")}`}
            </button>
          ))}
        </div>
      )}

      <div className="injection-day__rp-head">
        <span className="karte-rp__number">{`RP${rpNumber}`}</span>
        <span>{rp && injectionUsageSummary(rp)}</span>
      </div>
      <ul className="injection-infusion__medicines">
        {perform.medicines.map((medicine, index) => (
          <li key={index}>{medicine}</li>
        ))}
      </ul>

      <dl className="injection-infusion__summary">
        {summary.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <table className="injection-day__table">
        <thead>
          <tr>
            <th>時刻</th>
            <th>内容</th>
            <th>速度</th>
            <th>量</th>
            <th>コメント</th>
            <th>記録者</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {steps.map((step) => {
            const ml = perform.running || infusion.endedAt ? stepMilliliters(step) : null;
            const label = `${dateTimeLabel(step.at)} の${infusionStepDisplay(step.kind)}`;
            return (
              <tr key={`${step.kind}-${step.at}`}>
                <td>{dateTimeLabel(step.at)}</td>
                <td>{infusionStepDisplay(step.kind)}</td>
                <td>{step.kind === "pause" || step.rate === null ? "-" : `${step.rate}mL/h`}</td>
                <td>{ml === null || step.kind === "pause" ? "-" : millilitersLabel(ml)}</td>
                <td>{step.event?.note || "-"}</td>
                <td>{(step.event ? step.event.performerName : perform.performerName) || "-"}</td>
                <td className="injection-day__record-actions">
                  {step.event && !busy && (
                    <RemoveRowButton title={`${label}を削除`} onClick={() => removeStep(step)} />
                  )}
                </td>
              </tr>
            );
          })}
          {infusion.endedAt && (
            <tr>
              <td>{dateTimeLabel(infusion.endedAt)}</td>
              <td>終了</td>
              <td>-</td>
              <td>-</td>
              <td>{perform.reason || "-"}</td>
              <td>-</td>
              <td></td>
            </tr>
          )}
        </tbody>
      </table>

      <InfusionEventEntry
        key={`${perform.id}/${version}`}
        patientId={referenceIdOfType(order.subject?.reference, "Patient") ?? ""}
        defaultAt={perform.running ? now : infusion.startedAt}
        paused={steps.at(-1)?.kind === "pause"}
        lastRate={lastRate}
        route={rpNumber === null ? undefined : injectionRoutesByRp(medicationRequests).get(rpNumber)}
        medicines={medicines}
        now={now}
        busy={busy}
        problemOf={(event) => infusionProblem({ ...infusion, events: [...infusion.events, event] })}
        onProblem={setProblem}
        onAdd={(event) => save([...infusion.events, event])}
      />

      {perform.running && (
        <div className="lab-order-item__actions injection-day__record-all">
          <button type="button" disabled={busy} onClick={() => setFinishing(true)}>
            終了
          </button>
        </div>
      )}
    </Modal>
  );
}

/** 施用している薬剤と量。 */
function administeredMedicines(administrations: fhir4.MedicationAdministration[]): InfusionRateRp["medicines"] {
  return administrations.flatMap((administration) => {
    const coding = administration.medicationCodeableConcept?.coding ?? [];
    const dose = administration.dosage?.dose;
    if (!coding[0]?.code || dose?.value === undefined) return [];
    const medicine = {
      medicine_code: coding[0].code,
      yj_code: codingBySystem(coding, YJ_CODE_SYSTEM)?.code ?? null,
      name: administration.medicationCodeableConcept?.text ?? coding[0].display ?? "",
      unit_name: dose.unit ?? "",
    } as Medicine;
    return [{ medicine, dose: dose.value }];
  });
}

/**
 * 速度変更・中断・再開の入力。投与速度の上限を超える速度は、確認してから登録する。保存するたびに
 * 親が key で作り直し、入力と警告のセッションを始めからにする。
 */
function InfusionEventEntry({
  patientId,
  defaultAt,
  paused,
  lastRate,
  route,
  medicines,
  now,
  busy,
  problemOf,
  onProblem,
  onAdd,
}: {
  patientId: string;
  defaultAt: string;
  paused: boolean;
  lastRate: number | null;
  route: RouteContext | undefined;
  medicines: InfusionRateRp["medicines"];
  now: string;
  busy: boolean;
  problemOf: (event: InfusionEvent) => string | null;
  onProblem: (problem: string | null) => void;
  onAdd: (event: InfusionEvent) => void;
}) {
  const { practitionerId, practitioner } = useCurrentPractitioner();
  const [kind, setKind] = useState<InfusionEventKind>(paused ? "resume" : "rate");
  // 時刻と再開の速度は、手で入れるまで既定値(いま・中断の前の速度)に従う。
  const [inputAt, setInputAt] = useState<string | null>(null);
  const [inputRate, setInputRate] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);

  const at = inputAt ?? defaultAt;
  const rateText = inputRate ?? (kind === "resume" && lastRate !== null ? String(lastRate) : "");
  const rate = kind !== "pause" && Number(rateText) > 0 ? Number(rateText) : null;
  const rateRps = useMemo(
    () => (route && rate !== null && medicines.length > 0 ? [{ route, rate, medicines }] : []),
    // route は毎回作り直されるので、比べる中身で見る。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [route?.routeCode, route?.oneShot, rate, medicines],
  );
  const advisories = useInfusionRateAdvisories(patientId, rateRps);
  const session = useAdvisorySession(advisories, "injection", advisories.length > 0);

  const event: InfusionEvent = {
    at,
    kind,
    rate,
    note,
    performerId: practitionerId ?? "",
    performerName: practitioner ? practitionerDisplayName(practitioner) : "",
  };

  function validate(): string | null {
    if (!at) return "時刻を入れてください。";
    if (at > now) return "時刻が未来です。";
    if (kind !== "pause" && rate === null) return "速度を入れてください。";
    return problemOf(event);
  }

  function submit() {
    const problem = validate();
    onProblem(problem);
    if (problem) return;
    if (session.pending.length > 0) {
      setConfirming(true);
      return;
    }
    session.confirm([]);
    onAdd(event);
  }

  return (
    <section className="lab-order-item__section">
      <AdvisoryNotice advisories={unscopedAdvisories(session.advisories)} />
      <div className="transfusion-order__chips" role="group" aria-label="内容">
        {INFUSION_EVENT_OPTIONS.map((option) => (
          <button
            key={option.code}
            type="button"
            aria-pressed={kind === option.code}
            className={`transfusion-chip${kind === option.code ? " transfusion-chip--selected" : ""}`}
            onClick={() => setKind(option.code)}
          >
            {option.display}
          </button>
        ))}
      </div>
      <div className="lab-order-item__fields injection-infusion__entry">
        <label>
          時刻 *
          <input type="datetime-local" value={at} onChange={(e) => setInputAt(e.target.value)} />
        </label>
        {kind !== "pause" && (
          <label>
            速度(mL/h) *
            <input
              type="number"
              min={0}
              step="any"
              className="injection-perform__dose"
              value={rateText}
              onChange={(e) => setInputRate(e.target.value)}
            />
          </label>
        )}
        <label>
          コメント
          <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" disabled={busy} onClick={submit}>
          {busy ? "保存中..." : "登録"}
        </button>
      </div>
      {confirming && (
        <AdvisoryConfirmModal
          advisories={session.pending}
          submitting={busy}
          onConfirm={(overrides) => {
            session.confirm(overrides);
            setConfirming(false);
            onAdd(event);
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </section>
  );
}
