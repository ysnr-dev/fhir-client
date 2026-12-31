import type { FormDraftHandle } from "../hooks/useFormDraft";
import { clockTime } from "../lib/dates";

/** 入力途中の控えの状態(「10:23 自動保存」)。書きかけが無い間は何も出さない。 */
export function FormDraftStatus<T>({ draft, edited }: { draft: FormDraftHandle<T>; edited: boolean }) {
  const { savedAt, failed } = draft.state;
  let text = "";
  if (edited && (failed || !draft.available)) text = "自動保存できません";
  else if (edited && savedAt) text = `${clockTime(savedAt.toISOString())} 自動保存`;
  return (
    <span className="form-draft-status" role="status">
      {text}
    </span>
  );
}
