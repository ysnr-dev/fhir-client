import type { Advisory, AdvisoryOverride } from "../fhir/advisoryHelpers";

// 無視した警告を、フォームから登録の Bundle へ渡すための受け渡し場所(docs/advisory-design.md §2.8)。
// フォームは `onSubmit(values)` しか呼ばず、Bundle の組み立てと来歴(useWithOrderProvenance)は
// 親にあるので、登録の直前にここへ置き、来歴を足すときに取り出す。取り出すと消える。

let staged: AdvisoryOverride[] | null = null;

export function stageAdvisoryOverrides(overrides: AdvisoryOverride[]) {
  staged = overrides.length > 0 ? overrides : null;
}

/** 置かれていれば取り出して消す。無ければ null。 */
export function takeStagedAdvisoryOverrides(): AdvisoryOverride[] | null {
  const value = staged;
  staged = null;
  return value;
}

export function clearStagedAdvisoryOverrides() {
  staged = null;
}

// 縦に積んだフォームの一括登録(hooks/useStackedOrderForms)では、フォームは確認モーダルを出さず、
// 確認をここで一括登録の画面に預ける。画面が全部のフォームの分をまとめて確認する。

/** 一括登録の画面が預かる、1 フォームぶんの警告の確認。 */
export interface HeldAdvisories {
  /** 確認を要する警告。空なら理由を選ばせずに登録してよい。 */
  pending: Advisory[];
  /** 登録の直前に呼ぶ。発火と、理由を選んで無視した警告を台帳に送る。 */
  record: (overrides: AdvisoryOverride[]) => void;
}

let receive: ((held: HeldAdvisories) => void) | null = null;

/** フォームの submit の中で呼び、そのフォームの確認を預ける。 */
export function holdAdvisories(held: HeldAdvisories) {
  receive?.(held);
}

/** submit(同期に終わること)を呼び、その中で預けられた確認を返す。預けられなければ null。 */
export function heldAdvisoriesDuring(submit: () => void): HeldAdvisories | null {
  const held: HeldAdvisories[] = [];
  receive = (value) => held.push(value);
  try {
    submit();
  } finally {
    receive = null;
  }
  return held[0] ?? null;
}
