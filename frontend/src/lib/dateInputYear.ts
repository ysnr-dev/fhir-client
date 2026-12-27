// Chrome の日付欄は年を 6 桁まで受け付け、4 桁打っても月へ進まない。「20260804」と続けて打つと
// 202608 年になり、検索に使えない値が上流へ飛ぶ。上限の日付(max)が 4 桁の年なら、4 桁で月へ進む。
const LAST_DAY: Record<string, string> = {
  date: "9999-12-31",
  "datetime-local": "9999-12-31T23:59",
  month: "9999-12",
};
const LIMITS = new Set(Object.values(LAST_DAY));

/**
 * すべての日付欄の年を 4 桁に限る。画面が自分で max を付けた欄はそのままにする。起動時に 1 回呼ぶ。
 * 入力の前に必ず通るフォーカスのときに付けるので、欄ごとの指定は要らない。
 */
export function installDateInputYearLimit() {
  document.addEventListener("focusin", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const limit = LAST_DAY[input.type];
    // 日付と日時を切り替える欄では、前の種類の上限が残っているので付け直す。
    if (limit && (!input.max || LIMITS.has(input.max))) input.max = limit;
  });
}
