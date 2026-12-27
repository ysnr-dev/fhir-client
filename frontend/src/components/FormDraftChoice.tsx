import type { FormDraftHandle } from "../hooks/useFormDraft";
import { dateTimeLabel } from "../lib/dates";

/** 前回の入力途中の控えが残っているときに、フォームの前に出す。復元か破棄を選ぶとフォームが開く。 */
export function FormDraftChoice<T>({
  draft,
  title,
  excerpt,
}: {
  draft: FormDraftHandle<T>;
  title: string;
  excerpt: string;
}) {
  if (!draft.found) return null;
  return (
    <section className="form-draft-choice" aria-label="入力途中の内容">
      <h3>入力途中の内容があります</h3>
      <dl className="prescription-detail__common">
        <dt>保存日時</dt>
        <dd>{dateTimeLabel(draft.found.updatedAt)}</dd>
        <dt>タイトル</dt>
        <dd>{title || "-"}</dd>
        <dt>本文</dt>
        <dd>{excerpt || "-"}</dd>
      </dl>
      <div className="prescription-form__submit">
        <button type="button" onClick={draft.restore}>
          復元
        </button>
        <button type="button" onClick={draft.discard}>
          破棄
        </button>
      </div>
    </section>
  );
}
