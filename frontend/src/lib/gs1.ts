// GS1-128 / GS1 DataMatrix の読み取り文字列の分解(docs/implant-device-design.md §6.1)。
// バーコードリーダーはキーボード入力として届くので、テキスト欄の値を受ける。
//
// 受ける形:
// - 括弧付きの読める形 `(01)04912345678904(17)270331(10)ABC123`
// - 区切り文字 GS(\x1d)入りの生の文字列 `010491234567890417270331 10ABC123\x1d21S001`(空白は説明のため)
// - シンボル識別子付き(`]C1` / `]d2` / `]Q3`)
// 固定長の AI(01・11・17)は位置で切り出し、可変長の AI(10・21)は GS か文字列の終わりまで。

const GS = "\x1d";

/** 固定長の AI と桁数。 */
const FIXED_LENGTH: Record<string, number> = { "01": 14, "11": 6, "17": 6 };
/** 可変長の AI(最大 20 桁)。 */
const VARIABLE = new Set(["10", "21"]);

export interface Gs1Fields {
  gtin: string;
  /** YYYY-MM-DD。 */
  expirationDate: string;
  /** YYYY-MM-DD。 */
  manufactureDate: string;
  lot: string;
  serial: string;
  /** 区切りが無く、可変長の値の境目が確かでない。 */
  ambiguous: boolean;
  /** 括弧付きの読める形。 */
  hri: string;
}

/** GS1 の日付(YYMMDD)。日が 00 なら月末。世紀は 2000 年代とする。 */
export function gs1Date(value: string): string {
  if (!/^\d{6}$/.test(value)) return "";
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  let day = Number(value.slice(4, 6));
  if (month < 1 || month > 12) return "";
  if (day === 0) day = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** GTIN のチェックデジット(モジュラス 10)が合うか。 */
export function isValidGtin(gtin: string): boolean {
  if (!/^\d{14}$/.test(gtin)) return false;
  const digits = gtin.split("").map(Number);
  const sum = digits.slice(0, 13).reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === digits[13];
}

/** 8・12・13 桁の GTIN / JAN を 14 桁にそろえる。 */
export function normalizeGtin(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 14 ? digits.padStart(14, "0") : digits;
}

function parseParenthesized(text: string): Map<string, string> | null {
  if (!text.startsWith("(")) return null;
  const pairs = new Map<string, string>();
  const pattern = /\((\d{2,4})\)([^(]*)/g;
  for (const match of text.matchAll(pattern)) pairs.set(match[1], match[2].trim());
  return pairs.size > 0 ? pairs : null;
}

function parseRaw(text: string): { pairs: Map<string, string>; ambiguous: boolean } {
  const pairs = new Map<string, string>();
  const hasSeparator = text.includes(GS);
  let ambiguous = false;
  let rest = text;
  while (rest.length >= 2) {
    if (rest.startsWith(GS)) {
      rest = rest.slice(1);
      continue;
    }
    const ai = rest.slice(0, 2);
    const fixed = FIXED_LENGTH[ai];
    if (fixed) {
      pairs.set(ai, rest.slice(2, 2 + fixed));
      rest = rest.slice(2 + fixed);
      continue;
    }
    if (!VARIABLE.has(ai)) break;
    const body = rest.slice(2);
    const end = body.indexOf(GS);
    const value = end >= 0 ? body.slice(0, end) : body;
    // 区切りが届かない読み取りで、値の途中に次の可変長 AI に見える並びがあれば、境目は確かでない。
    if (!hasSeparator && (value.length > 20 || /.(10|21)./.test(value))) ambiguous = true;
    pairs.set(ai, value.slice(0, 20));
    rest = end >= 0 ? body.slice(end + 1) : "";
  }
  return { pairs, ambiguous };
}

/**
 * 読み取り文字列を分解する。GS1 として読めなければ null(JAN・GTIN だけの数字は GTIN として返す。
 * AI 付きの生の文字列は 16 桁以上なので、14 桁までの数字とは重ならない)。
 */
export function parseGs1(input: string): Gs1Fields | null {
  let text = input.replace(/[\r\n]/g, "").trim();
  if (!text) return null;
  text = text.replace(/^\][A-Za-z]\d/, "");

  let pairs = parseParenthesized(text);
  let ambiguous = false;
  if (!pairs) {
    if (/^\d{8}$|^\d{12,14}$/.test(text)) pairs = new Map([["01", normalizeGtin(text)]]);
    else {
      const raw = parseRaw(text);
      pairs = raw.pairs;
      ambiguous = raw.ambiguous;
    }
  }
  const gtin = pairs.get("01") ?? "";
  if (!gtin) return null;

  const fields: Gs1Fields = {
    gtin,
    expirationDate: gs1Date(pairs.get("17") ?? ""),
    manufactureDate: gs1Date(pairs.get("11") ?? ""),
    lot: pairs.get("10") ?? "",
    serial: pairs.get("21") ?? "",
    ambiguous,
    hri: "",
  };
  fields.hri = [
    ["01", fields.gtin],
    ["11", pairs.get("11") ?? ""],
    ["17", pairs.get("17") ?? ""],
    ["10", fields.lot],
    ["21", fields.serial],
  ]
    .filter(([, value]) => value)
    .map(([ai, value]) => `(${ai})${value}`)
    .join("");
  return fields;
}
