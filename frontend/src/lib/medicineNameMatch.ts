// 手元にある一覧を医薬品名で絞り込むときの一致のしかた。医薬品マスタの検索(backend の MedicineNameSearch)に
// そろえ、かな・全半角の違いを無視し、語ごとに探し、数字は桁の途中では当てない。

/** 数字(% 付きはまとめて 1 語)・英字・それ以外の文字に分ける。記号と空白は区切りとして捨てる。 */
const TOKEN = /\d+(?:\.\d+)?%?|[a-z]+|[^a-z\d\s\p{P}\p{S}]+/gu;

/** 全半角・大文字小文字・かなカナの違いをそろえる(ひらがなはカタカナにする)。 */
export function foldText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0x60));
}

/** 検索語に当たるかを返す関数を作る。渡した名称のどれかに当たる語だけで検索語が埋まれば当たり。空の検索語は何にでも当たる。 */
export function medicineNameMatcher(query: string): (names: (string | null | undefined)[]) => boolean {
  if (!query.trim()) return () => true;
  const tokens = foldText(query).match(TOKEN) ?? [];
  if (tokens.length === 0) return () => false;
  const tests = tokens.map((token) => {
    if (!/^\d/.test(token)) return (text: string) => text.includes(token);
    // % で終わる語は桁が続かないので、直後の数字(「20%5mL」)を見ない。
    const boundary = token.endsWith("%") ? "" : "(?![0-9]|\\.[0-9])";
    const pattern = new RegExp(`(?<![0-9.])${token.replace(".", "\\.")}${boundary}`);
    return (text: string) => pattern.test(text);
  });
  return (names) => {
    // 数字にはさまれた区切りは空白で残す(「錠10 10mg」の数字をつなげない)。
    const texts = names.map((name) =>
      foldText(name ?? "").replace(/(\d)[\s・]+(?=\d)/g, "$1 ").replace(/(?<!\d)[\s・]+|[\s・]+(?!\d)/g, ""),
    );
    return tests.every((test) => texts.some(test));
  };
}
