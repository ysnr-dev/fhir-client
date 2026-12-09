import { useMemo, useState } from "react";
import type { StandardTemplateKind, StandardTemplateSummary } from "../api/adminClient";
import { useDocumentTemplates, useReportLayouts } from "../api/adminQueries";
import {
  useStandardTemplates,
  useImportStandardTemplates,
  useImportedQuestionnaires,
  type StandardImportOutcome,
} from "../api/queries";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";

const KIND_LABELS: Record<StandardTemplateKind, string> = {
  questionnaire: "テンプレート",
  form: "様式",
  office: "Word / Excel",
};

function kindLabel(item: StandardTemplateSummary): string {
  return item.kind === "questionnaire" && item.report_layout ? "テンプレート・帳票" : KIND_LABELS[item.kind];
}

function standardCanonical(item: StandardTemplateSummary): string {
  return item.version ? `${item.url ?? ""}|${item.version}` : (item.url ?? "");
}

/**
 * 標準テンプレート(backend の db/seed_data/templates)を選んで取り込む。取込済みのもの
 * (テンプレートは同じ url が上流にある、様式・Word は同じ名前の文書テンプレートがある)は選べない。
 * ただし標準に帳票があり、上流に標準と同じ版があって帳票が未登録のテンプレートは、帳票だけを取り込める。
 */
export function StandardTemplateModal({ kinds, onClose }: { kinds: StandardTemplateKind[]; onClose: () => void }) {
  const standard = useStandardTemplates();
  const items = useMemo(
    () => (standard.data ?? []).filter((item) => kinds.includes(item.kind)),
    [standard.data, kinds],
  );
  const urls = useMemo(() => items.flatMap((item) => (item.url ? [item.url] : [])), [items]);
  const importedQuestionnaires = useImportedQuestionnaires(urls);
  const needsDocuments = kinds.some((kind) => kind !== "questionnaire");
  const documentTemplates = useDocumentTemplates();
  const needsLayouts = items.some((item) => item.kind === "questionnaire" && item.report_layout);
  const reportLayouts = useReportLayouts();
  const importStandard = useImportStandardTemplates();
  const [outcomes, setOutcomes] = useState<Map<string, StandardImportOutcome>>(new Map());
  const [deselected, setDeselected] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const statusReady =
    (urls.length === 0 || importedQuestionnaires.isSuccess) &&
    (!needsDocuments || documentTemplates.isSuccess) &&
    (!needsLayouts || reportLayouts.isSuccess);
  const imported = useMemo(() => {
    const documentNames = new Set((documentTemplates.data ?? []).map((template) => template.name));
    return new Set(
      items
        .filter((item) =>
          item.kind === "questionnaire"
            ? importedQuestionnaires.data?.urls.has(item.url ?? "")
            : documentNames.has(item.title),
        )
        .map((item) => item.key),
    );
  }, [items, importedQuestionnaires.data, documentTemplates.data]);
  const layoutMissing = useMemo(() => {
    const registered = new Set((reportLayouts.data ?? []).map((layout) => layout.canonical));
    return new Set(
      items
        .filter(
          (item) =>
            item.kind === "questionnaire" &&
            item.report_layout &&
            importedQuestionnaires.data?.canonicals.has(standardCanonical(item)) &&
            !registered.has(standardCanonical(item)),
        )
        .map((item) => item.key),
    );
  }, [items, importedQuestionnaires.data, reportLayouts.data]);

  const selectable = items.filter(
    (item) => (!imported.has(item.key) || layoutMissing.has(item.key)) && !outcomes.get(item.key)?.ok,
  );
  const selected = selectable.filter((item) => !deselected.has(item.key));
  const running = importStandard.isPending;

  function toggle(key: string, on: boolean) {
    setDeselected((prev) => {
      const next = new Set(prev);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll(on: boolean) {
    setDeselected(on ? new Set() : new Set(selectable.map((item) => item.key)));
  }

  function handleImport() {
    if (selected.length === 0) return;
    const total = selected.length;
    setProgress({ done: 0, total });
    importStandard.mutate(
      {
        items: selected,
        layoutOnlyKeys: layoutMissing,
        onProgress: (done) => {
          setProgress({ done: done.length, total });
          setOutcomes((prev) => new Map([...prev, ...done.map((outcome) => [outcome.key, outcome] as const)]));
        },
      },
      { onSettled: () => setProgress(null) },
    );
  }

  function statusOf(item: StandardTemplateSummary) {
    const outcome = outcomes.get(item.key);
    if (outcome && !outcome.ok) {
      return (
        <>
          <span className="standard-template__failed">失敗</span>
          <div className="standard-template__message">{outcome.message}</div>
        </>
      );
    }
    if (outcome) {
      return (
        <>
          取込済
          {outcome.message && <div className="standard-template__message">{outcome.message}</div>}
        </>
      );
    }
    if (!statusReady) return "";
    if (layoutMissing.has(item.key)) return "帳票未登録";
    return imported.has(item.key) ? "取込済" : "未取込";
  }

  return (
    // 取込中は閉じない(1 件ずつ書いている途中の結果が見えなくなるため)。
    <Modal title="標準テンプレート" onClose={running ? () => undefined : onClose} className="modal--wide">
      <ErrorBanner error={standard.error} />
      <ErrorBanner error={importedQuestionnaires.error} />
      {needsLayouts && <ErrorBanner error={reportLayouts.error} />}
      <ErrorBanner error={documentTemplates.error} />
      <ErrorBanner error={importStandard.error} />
      {standard.isLoading ? (
        <p>読み込み中...</p>
      ) : (
        <div className="standard-template__list">
          <table className="patient-table">
            <thead>
              <tr>
                <th className="standard-template__check">
                  <input
                    type="checkbox"
                    aria-label="すべて選択"
                    checked={selectable.length > 0 && selected.length === selectable.length}
                    disabled={!statusReady || running || selectable.length === 0}
                    onChange={(e) => toggleAll(e.target.checked)}
                  />
                </th>
                <th>名称</th>
                <th>種別</th>
                <th>カテゴリ</th>
                <th>状態</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const canSelect = selectable.includes(item);
                return (
                  <tr key={item.key}>
                    <td className="standard-template__check">
                      <input
                        type="checkbox"
                        aria-label={`${item.title}を選択`}
                        checked={canSelect && !deselected.has(item.key)}
                        disabled={!statusReady || running || !canSelect}
                        onChange={(e) => toggle(item.key, e.target.checked)}
                      />
                    </td>
                    <td>{item.title}</td>
                    <td className="standard-template__nowrap">{kindLabel(item)}</td>
                    <td className="standard-template__nowrap">{item.category?.name ?? ""}</td>
                    <td>{statusOf(item)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="order-transfer__actions">
        {progress && <span className="order-select__muted">{`取込中 ${progress.done}/${progress.total}`}</span>}
        <button type="button" disabled={!statusReady || running || selected.length === 0} onClick={handleImport}>
          取込
        </button>
        <button type="button" onClick={onClose} disabled={running}>
          閉じる
        </button>
      </div>
    </Modal>
  );
}
