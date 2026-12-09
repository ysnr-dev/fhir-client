import { useState } from "react";
import type { IncidentReport } from "../api/masterClient";
import { useIncidentReports } from "../api/masterQueries";
import { ErrorBanner } from "../components/ErrorBanner";
import { IncidentReportModal } from "../components/IncidentReportModal";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { INCIDENT_STATUS_LABELS, incidentCategoryLabel } from "../lib/incidentReport";

// インシデント報告(docs/incident-report-design.md §3)。全職員が報告する入口で、自分の報告だけが並ぶ。
// 確認される前の報告は直せる。全体の一覧と集計は「届出・症例登録 > インシデント集計」。
export function IncidentReportPage() {
  const [editing, setEditing] = useState<IncidentReport | "new" | null>(null);
  const list = useIncidentReports({ mine: true });
  const items = list.data?.items ?? [];

  return (
    <div className="page">
      <div className="page__header">
        <h1>インシデント報告</h1>
        <div className="page__header-actions">
          <button type="button" onClick={() => setEditing("new")}>
            報告
          </button>
        </div>
      </div>

      <ErrorBanner error={list.error} />
      <TruncatedNotice show={list.data?.truncated} />

      {list.isPending ? (
        <p>読み込み中...</p>
      ) : (
        <div className="lab-worklist-wrap">
          <table className="lab-worklist">
            <thead>
              <tr>
                <th className="lab-worklist__compact">発生日</th>
                <th className="lab-worklist__compact">概要</th>
                <th className="lab-worklist__compact">レベル</th>
                <th className="lab-worklist__compact">発生部署</th>
                <th>事例の内容</th>
                <th className="lab-worklist__compact">状態</th>
                <th className="lab-worklist__compact"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((report) => (
                <tr key={report.id}>
                  <td className="lab-worklist__compact">{report.occurred_on}</td>
                  <td className="lab-worklist__compact">{incidentCategoryLabel(report)}</td>
                  <td className="lab-worklist__compact">{report.level}</td>
                  <td className="lab-worklist__compact">{report.unit_name ?? ""}</td>
                  <td>
                    <div className="incident__summary">{report.summary}</div>
                  </td>
                  <td className="lab-worklist__compact">{INCIDENT_STATUS_LABELS[report.status]}</td>
                  <td className="lab-worklist__compact lab-worklist__actions">
                    {report.editable && (
                      <button type="button" onClick={() => setEditing(report)}>
                        編集
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="master-search__empty">
                    報告はありません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {editing !== null && (
        <IncidentReportModal report={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
