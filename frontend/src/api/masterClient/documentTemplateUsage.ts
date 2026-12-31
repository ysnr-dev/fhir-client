import { buildError, masterFetch } from "./core";

// ---- 文書テンプレートの頻用と最近(docs/features/templates.md)。本人の分だけを読み書きする ----

export interface DocumentTemplateUsage {
  template_code: string;
  favorite: boolean;
  /** 最後に文書を作った日時。 */
  used_at: string | null;
}

export interface DocumentTemplateUsageChange {
  templateCode: string;
  favorite?: boolean;
  /** 最後に使った日時を今にする。 */
  used?: true;
}

const PATH = "/master/document_template_usages";

// practitioner_id はセッションでログインしていれば backend が本人に固定して無視する。
export async function fetchDocumentTemplateUsages(practitionerId: string): Promise<DocumentTemplateUsage[]> {
  const res = await masterFetch(`${PATH}?practitioner_id=${encodeURIComponent(practitionerId)}`);
  if (!res.ok) throw await buildError(res);
  return ((await res.json()) as { items: DocumentTemplateUsage[] }).items;
}

export async function updateDocumentTemplateUsage(
  practitionerId: string,
  { templateCode, favorite, used }: DocumentTemplateUsageChange,
): Promise<void> {
  const res = await masterFetch(`${PATH}/${encodeURIComponent(templateCode)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ practitioner_id: practitionerId, favorite, used }),
  });
  if (!res.ok) throw await buildError(res);
}
