import { buildError, masterFetch } from "./core";

// ---- 入力途中のフォームの控え(docs/features/karte.md「入力途中の内容の保護」)。本人の分だけを読み書きする ----

export interface FormDraftKey {
  practitionerId: string;
  /** フォームの種類(clinical-note など)。 */
  form: string;
  patientId: string;
  /** 編集対象の id。新規は空。 */
  targetId: string;
}

export interface FormDraft {
  /** フォームの内容の JSON。形はフォームごとに違い、backend は解釈しない。 */
  payload: string;
  /** 編集を始めたときの版(ETag)。新規は空。 */
  target_version: string;
  updated_at: string;
}

const PATH = "/master/form_draft";

// practitioner_id はセッションでログインしていれば backend が本人に固定して無視する。
function url(key: FormDraftKey) {
  const params = new URLSearchParams({
    practitioner_id: key.practitionerId,
    form: key.form,
    patient_id: key.patientId,
    target_id: key.targetId,
  });
  return `${PATH}?${params.toString()}`;
}

export async function fetchFormDraft(key: FormDraftKey): Promise<FormDraft | null> {
  const res = await masterFetch(url(key));
  if (!res.ok) throw await buildError(res);
  return ((await res.json()) as { draft: FormDraft | null }).draft;
}

export async function saveFormDraft(key: FormDraftKey, payload: string, targetVersion: string): Promise<void> {
  const res = await masterFetch(url(key), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload, target_version: targetVersion }),
  });
  if (!res.ok) throw await buildError(res);
}

export async function deleteFormDraft(key: FormDraftKey): Promise<void> {
  const res = await masterFetch(url(key), { method: "DELETE" });
  if (!res.ok) throw await buildError(res);
}
