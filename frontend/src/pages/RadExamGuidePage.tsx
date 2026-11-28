import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useRadItemsByCodes } from "../api/masterQueries";
import { useOrderAppointment, usePatient, useRadOrderDetail, useSelfOrganization } from "../api/queries";
import { ErrorBanner } from "../components/ErrorBanner";
import { appointmentActorDisplay } from "../fhir/appointmentHelpers";
import { serviceRequestsOf } from "../fhir/labOrderHelpers";
import { displayKana, displayName } from "../fhir/patientHelpers";
import { orderRequester } from "../fhir/orderHeader";
import { orderEntries, radOrderItemRequests, radOrderItems, radOrderTime } from "../fhir/radOrderHelpers";
import { orderDay } from "../fhir/shared";
import { WEEKDAY_LABELS, dateTimeLabel, nowFhirDateTime, weekdayOf } from "../lib/dates";
import { usePrintPageTheme } from "../theme";

// 検査案内を紙に出す別タブ(docs/rad-result-design.md §10.1)。放射線検査オーダー 1 件ぶんの
// 患者控えで、検査の日時・場所・所要時間と、撮影項目マスタの「検査案内の前処置・注意」を刷る。
// 紙面の体裁は外注検査依頼書(lab-outsource-slip)と同じ。

function dayLabel(day: string): string {
  const weekday = weekdayOf(day);
  return weekday == null ? day : `${day}(${WEEKDAY_LABELS[weekday]})`;
}

export function RadExamGuidePage() {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get("order") ?? "";

  // 紙面は白地に印字するので、このタブだけライトで描く。
  usePrintPageTheme();

  const detail = useRadOrderDetail(orderId || undefined);
  const requests = useMemo(() => serviceRequestsOf(detail.data?.data), [detail.data]);
  const order = requests.find((request) => request.id === orderId);
  const patientId = order?.subject?.reference?.split("/").pop();
  const patient = usePatient(patientId).data?.data;
  const { appointment } = useOrderAppointment(orderId || undefined);
  const { organization: self } = useSelfOrganization();

  const entries = useMemo(
    () => (order ? orderEntries(radOrderItems(order, radOrderItemRequests(requests, orderId))) : []),
    [order, requests, orderId],
  );
  // 前処置・所要時間は今のマスタから引く(オーダーには写していない)。
  const codes = useMemo(
    () => entries.flatMap((entry) => [entry.item.code, ...entry.members.map((member) => member.code)]),
    [entries],
  );
  const masters = useRadItemsByCodes(codes);
  const masterByCode = useMemo(
    () => new Map((masters.data?.items ?? []).map((item) => [item.item_code, item])),
    [masters.data],
  );
  // 印刷日時は開いた時点で固定する。
  const printedAt = useMemo(() => dateTimeLabel(nowFhirDateTime()), []);

  const day = order?.occurrenceDateTime ? orderDay(order) : "";
  const time = order ? radOrderTime(order) : "";
  const room = appointment ? appointmentActorDisplay(appointment, "Location") : "";
  const requester = order ? orderRequester(order) : null;
  const ready = Boolean(order && patient && !masters.isLoading);

  return (
    <div className="lab-outsource-slip">
      <style>{"@page { size: A4 portrait; margin: 15mm; }"}</style>
      <div className="karte-print__toolbar">
        <button type="button" disabled={!ready} onClick={() => window.print()}>
          印刷
        </button>
        {(detail.isPending || masters.isLoading) && <span>読み込み中...</span>}
      </div>
      <ErrorBanner error={detail.error ?? masters.error} />

      {order && (
        <div className="lab-outsource-slip__page rad-exam-guide">
          <h1 className="lab-outsource-slip__title">検査のご案内</h1>
          <dl className="lab-outsource-slip__info">
            <dt>氏名</dt>
            <dd>
              {patient ? `${displayName(patient)} 様` : "-"}
              {patient && displayKana(patient) && (
                <span className="lab-outsource-slip__kana">{displayKana(patient)}</span>
              )}
            </dd>
            <dt>患者番号</dt>
            <dd>{patient?.identifier?.[0]?.value ?? "-"}</dd>
            <dt>検査日</dt>
            <dd className="rad-exam-guide__when">
              {day ? [dayLabel(day), time].filter(Boolean).join(" ") : "日時は後日ご案内します"}
            </dd>
            <dt>場所</dt>
            <dd>{room || "-"}</dd>
            <dt>依頼</dt>
            <dd>{requester ? [requester.departmentName, requester.practitionerName].filter(Boolean).join(" ") : "-"}</dd>
          </dl>

          <table className="lab-outsource-slip__table">
            <thead>
              <tr>
                <th>検査</th>
                <th className="rad-exam-guide__minutes">所要時間</th>
                <th>検査の前の準備・注意</th>
              </tr>
            </thead>
            <tbody>
              {entries.flatMap((entry) => {
                // セットは構成する撮影を 1 行ずつ出す(準備は撮影ごとに違う)。
                const shots = entry.members.length > 0 ? entry.members : [entry.item];
                return shots.map((shot) => {
                  const master = masterByCode.get(shot.code);
                  return (
                    <tr key={shot.code}>
                      <td>{shot.name}</td>
                      <td className="rad-exam-guide__minutes">
                        {master?.duration_minutes ? `約 ${master.duration_minutes} 分` : ""}
                      </td>
                      <td className="rad-exam-guide__instruction">{master?.patient_instruction ?? ""}</td>
                    </tr>
                  );
                });
              })}
            </tbody>
          </table>
          <p className="lab-outsource-slip__footer">{[self?.name, `印刷 ${printedAt}`].filter(Boolean).join("　")}</p>
        </div>
      )}
    </div>
  );
}
