import type { MedicineUsage } from "../api/masterClient";
import { foldText } from "../lib/medicineNameMatch";
import { hourOfLetter, SLOT_OFFSET, timesPerDay, usageCommentSubject } from "./medicationScheduleHelpers";
import type { PatientUsage } from "./patientMedicineHelpers";

// 用法を選ぶモーダルの一覧。用法マスタは用法名と 16 桁の用法コードしか持たないので、服用時点と 1 日の回数を
// コードから読み(桁の意味は medicationScheduleHelpers)、並べ替え・絞り込み・検索に使う。

/** 用法コードの 3 桁目(タイミング区分)。 */
const TIMING_KINDS = {
  "1": "slot",
  "2": "interval",
  "3": "clock",
  "4": "event",
  "5": "asNeeded",
  "6": "slot",
  "7": "count",
  "8": "interval",
} as const;

type TimingKind = (typeof TIMING_KINDS)[keyof typeof TIMING_KINDS];

/** 服用時点の列(1 日の中の順)。 */
export const USAGE_SLOTS = [
  { label: "起", offset: SLOT_OFFSET.wake },
  { label: "朝", offset: SLOT_OFFSET.breakfast },
  { label: "昼", offset: SLOT_OFFSET.lunch },
  { label: "夕", offset: SLOT_OFFSET.dinner },
  { label: "寝", offset: SLOT_OFFSET.bedtime },
] as const;

type SlotLabel = (typeof USAGE_SLOTS)[number]["label"];

/** 食事の桁の印。 */
const MEAL_MARKS: Record<string, string> = { "1": "前", "2": "直前", "3": "直後", "4": "後", "5": "2h後", "6": "中" };

export interface UsageCandidate {
  usage: MedicineUsage;
  kind: TimingKind;
  /** 服用時点の列に出す印。食事・起床・就寝で決まらない用法は null。 */
  slots: Record<SlotLabel, string> | null;
  /** 服用時点の列に、印の代わりに出す文字(「頓用」「8時・20時」「8時間毎」)。回数だけの用法は空。 */
  timing: string;
  /** 1 日の回数。頓用と、回数の決まっていない用法は null。 */
  times: number | null;
  /** 検索に使う用法名。 */
  name: string;
}

function slotMark(label: SlotLabel, digit: string): string {
  if (digit === "0") return "";
  if (label === "起" || label === "寝") return "○";
  if (digit === "A") return label === "朝" ? "午前" : "午後";
  return MEAL_MARKS[digit] ?? "○";
}

function usageCandidate(usage: MedicineUsage): UsageCandidate {
  const code = usage.usage_code;
  const kind = TIMING_KINDS[code[2] as keyof typeof TIMING_KINDS] ?? "count";
  const name = foldText(usage.usage_name).replace(/[\s・]+/g, "").replace(/〜/g, "~");
  let timing = "";
  if (kind === "asNeeded") timing = "頓用";
  else if (kind === "clock") {
    const hours = [...code.slice(4)].map(hourOfLetter).filter((hour) => hour !== null);
    timing = hours.map((hour) => `${hour}時`).join("・");
  } else if (kind === "interval" || kind === "event") {
    timing = name.match(/[\d~]+時間毎|空腹時|哺乳時/)?.[0] ?? "";
  }
  const slots =
    kind === "slot"
      ? (Object.fromEntries(USAGE_SLOTS.map(({ label, offset }) => [label, slotMark(label, code[offset])])) as Record<
          SlotLabel,
          string
        >)
      : null;
  return { usage, kind, slots, timing, times: timesPerDay(code), name };
}

// ---- 並び順 ----

/** 頓用の中で先に並べる症状。残りはマスタの並び。 */
const COMMON_SYMPTOMS = [
  "疼痛時",
  "発熱時",
  "頭痛時",
  "不眠時",
  "便秘時",
  "吐き気時",
  "下痢時",
  "咳込時",
  "かゆい時",
  "発作時",
  "必要時",
].map(foldText);

/** 食事の前後の並び。よく使う食後から、食前(と起床時)・食直前・食直後・食後 2 時間・食事中の順。 */
const MEAL_ORDER = ["後", "前", "直前", "直後", "2h後", "中"];

/** 時点を持つ用法の後ろに並べる種類。 */
const LATER_KINDS: Partial<Record<TimingKind, number>> = { interval: 6, clock: 7, event: 8 };

const LAST = 99;

/**
 * 並べ替えの鍵。投与方法ごとに、定時の用法、用法コメントで補う用法、頓用の順。定時の用法は、内服と注射は食後・食前などのまとまりごとに回数の少ない順、
 * 外用は回数の少ない順(「1〜2回」「3回程度」は後ろ)。
 */
function sortKey({ usage, kind, slots, times, name }: UsageCandidate): number[] {
  const code = usage.usage_code;
  const route = parseInt(code.slice(0, 2), 36);
  const incomplete = usageCommentSubject(code) ? 1 : 0;
  if (kind === "asNeeded") {
    const symptom = COMMON_SYMPTOMS.findIndex((word) => name.startsWith(word));
    return [route, 2 + incomplete, symptom < 0 ? LAST : symptom, usage.id];
  }
  let group = LATER_KINDS[kind] ?? 0;
  if (code[0] === "2") group = /~|程度/.test(name) ? 1 : 0;
  else if (slots) {
    const meals = [slots.朝, slots.昼, slots.夕].map((mark) => MEAL_ORDER.indexOf(mark));
    group = Math.max(slots.起 ? 1 : 0, ...meals);
  }
  const kindOrder = kind === "count" ? 0 : kind === "slot" ? 1 : 2;
  return [route, incomplete, group, times ?? LAST, kindOrder, usage.id];
}

function compareKeys(a: number[], b: number[]): number {
  const at = a.findIndex((value, i) => value !== b[i]);
  return at < 0 ? 0 : a[at] - b[at];
}

/** マスタの用法を、よく使うものから並べる。 */
export function usageCandidates(usages: MedicineUsage[]): UsageCandidate[] {
  return usages
    .map(usageCandidate)
    .map((candidate) => ({ candidate, key: sortKey(candidate) }))
    .sort((a, b) => compareKeys(a.key, b.key))
    .map(({ candidate }) => candidate);
}

/** この患者の用法を先頭に集める。 */
export function patientUsagesFirst(candidates: UsageCandidate[], patientUsages: PatientUsage[]): UsageCandidate[] {
  const order = new Map(patientUsages.map(({ usageCode }, index) => [usageCode, index]));
  const orderOf = ({ usage }: UsageCandidate) => order.get(usage.usage_code) ?? order.size;
  return [...candidates].sort((a, b) => orderOf(a) - orderOf(b));
}

// ---- 絞り込みと検索 ----

type UsageTest = (candidate: UsageCandidate) => boolean;

const byTimes =
  (test: (times: number) => boolean): UsageTest =>
  ({ kind, times }) =>
    kind !== "clock" && kind !== "interval" && times !== null && test(times);

/** 1 日の回数の切り替え。時刻・間隔で決める用法と頓用は、回数の選択肢には入れない。 */
export const USAGE_COUNT_OPTIONS: { label: string; test: UsageTest }[] = [
  { label: "すべて", test: () => true },
  { label: "1回", test: byTimes((times) => times === 1) },
  { label: "2回", test: byTimes((times) => times === 2) },
  { label: "3回", test: byTimes((times) => times === 3) },
  { label: "4回以上", test: byTimes((times) => times >= 4) },
  { label: "時刻・間隔", test: ({ kind }) => kind === "clock" || kind === "interval" },
  { label: "頓用", test: ({ kind }) => kind === "asNeeded" },
];

/** 用法名に当てる。数字は桁の途中では当てない(「1回」は「11回」に当たらない)。 */
function named(word: string): UsageTest {
  const pattern = new RegExp(`${/^\d/.test(word) ? "(?<!\\d)" : ""}${foldText(word)}${/\d$/.test(word) ? "(?!\\d)" : ""}`);
  return ({ name }) => pattern.test(name);
}

const MEALS = ["朝", "昼", "夕"] as const;

/** 食事の前後の言い方(「食」に続く部分)→ 服用時点の印。食間は食後 2 時間。 */
const MARK_OF_WORD: Record<string, string> = {
  "2時間後": "2h後",
  間: "2h後",
  直前: "直前",
  直後: "直後",
  前: "前",
  後: "後",
  事中: "中",
};
const MEAL_WORD = `(${Object.keys(MARK_OF_WORD).join("|")})`;

/**
 * 用法名に無い言い方(毎食後・眠前・頓服など)と、文字の一致では当たり方がずれる言い方(回数・時刻)の当て方。
 * 検索語から上の順に取り出し、残った語は用法名に当てる。
 */
const PHRASES: [RegExp, (...groups: string[]) => UsageTest][] = [
  [
    new RegExp(`毎食${MEAL_WORD}`, "g"),
    (word) => ({ slots }) => slots !== null && MEALS.every((meal) => slots[meal] === MARK_OF_WORD[word]),
  ],
  // 「朝夕食後」のように食事を並べた言い方は、用法名のまま当てる。
  [
    new RegExp(`(?<![朝昼夕])([朝昼夕])食${MEAL_WORD}`, "g"),
    (meal, word) => ({ slots }) => slots?.[meal as SlotLabel] === MARK_OF_WORD[word],
  ],
  [/食間|食後2時間|2時間後/g, () => ({ slots }) => slots !== null && MEALS.some((meal) => slots[meal] === "2h後")],
  [/眠前|寝る前|就寝[前時]/g, () => named("就寝")],
  [/頓服|頓用/g, () => ({ kind }) => kind === "asNeeded"],
  [/嘔気|吐き?気|悪心/g, () => named("吐き気")],
  [/痛[いみ]/g, () => named("痛時")],
  [/(?:かゆ|痒)[いみ]/g, () => named("かゆい")],
  [/眠れない/g, () => named("不眠")],
  [
    /分(\d+)|(?:1日)?(\d+)回/g,
    (divided, count) => {
      const times = divided ?? count;
      const upTo = named(`~${times}回`);
      return (candidate) => candidate.times === Number(times) || upTo(candidate);
    },
  ],
  [/(\d+)時間(?:毎|ごと|おき)?/g, (hours) => named(`${hours}時間毎`)],
  [/(\d+)時/g, (hour) => named(`${hour}時(?!間)`)],
];

/** 検索語に当たるかを返す関数を作る。空の検索語は何にでも当たる。 */
export function usageMatcher(query: string): UsageTest {
  const tests: UsageTest[] = [];
  let rest = query.normalize("NFKC");
  for (const [phrase, testOf] of PHRASES) {
    rest = rest.replace(phrase, (_, ...groups) => {
      tests.push(testOf(...groups));
      return " ";
    });
  }
  // 「1日○回」の丸は用法名の一部なので、区切りの記号にしない。
  const words = rest.replace(/[〇◯]/g, "○").split(/(?:(?!○)[\s\p{P}\p{S}と])+/u).filter(Boolean);
  tests.push(...words.map(named));
  return (candidate) => tests.every((test) => test(candidate));
}
