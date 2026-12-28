import { useCallback, useRef, useState } from "react";
import {
  mergeAdvisories,
  overridesOf,
  sameAdvisories,
  stackAdvisories,
  type Advisory,
  type AdvisoryOverride,
  type StackedAdvisory,
} from "../fhir/advisoryHelpers";
import { heldAdvisoriesDuring, type HeldAdvisories } from "../lib/advisoryOverrideStage";
import { scrollIntoViewVisibly } from "../lib/scroll";
import type { AdvisoryReporter } from "./useAdvisorySession";

// 縦に積んだ複数のオーダーフォームを外から一括 submit して、各フォームが onSubmit に
// 返した値を集めるフック。オーダーセットの登録画面(患者なし)と適用パネル(患者あり)が
// 共有する。
//
// 仕組み: form.requestSubmit() は submit イベントを同期的に発火し、React のハンドラ
// (各フォームの handleSubmit → 検証 → onSubmit)もその呼び出しの中で同期に走る。
// なので for ループで requestSubmit() を呼び、onSubmit から collect() された値を ref の
// Map に貯めれば、ループを抜けた時点で全件そろっている(await は要らない)。
// フォームは検証に落ちたとき onSubmit を呼ばないので、Map に無いキー = 検証に落ちた
// エントリ。1 件でも欠けたら submitAll は null を返し、呼び出し側は登録を中止する。
//
// 折りたたんだ・除外したエントリもアンマウントせず hidden で隠すこと(アンマウント
// すると入力中の値が消える)。display:none の form でも requestSubmit() は動く。
//
// 確認を要する警告は、フォームが submit の中で預けてくる(useAdvisorySession の stacked)。
// 患者に出すオーダーを登録する画面は、集めた値を confirmAdvisories に通してから登録する。

export interface SubmittedValues {
  values: unknown;
  /** onSubmit の 2 番目以降の引数(放射線などの即実施・予約)。 */
  extra: unknown[];
  /** フォームが預けた警告の確認。確認モーダルを持たない種別は null。 */
  advisories: HeldAdvisories | null;
}

/** 警告の確認まで済んだ値。 */
export interface ConfirmedValues extends SubmittedValues {
  /** このオーダーに出た警告と、無視した理由。 */
  overrides: AdvisoryOverride[];
}

/** 一括登録の前の「警告の確認」(StackedAdvisoryConfirmModal に渡す)。 */
export interface StackedAdvisoryConfirmation<K> {
  rows: StackedAdvisory<K>[];
  confirm: (overrides: AdvisoryOverride[]) => void;
  cancel: () => void;
}

/** submitAll の結果。検証に落ちたエントリがあれば failedKey にその最初の 1 件。 */
export type SubmitAllResult<K> =
  | { ok: true; collected: Map<K, SubmittedValues> }
  | { ok: false; failedKey: K };

export interface StackedOrderForms<K extends string | number> {
  /** 各エントリの入れ物 div に渡す ref コールバック。 */
  registerContainer: (key: K) => (el: HTMLDivElement | null) => void;
  /** keys の順に requestSubmit し、集まった値を返す。1 件でも欠けたら失敗。 */
  submitAll: (keys: K[]) => SubmitAllResult<K>;
  /** 各フォームの onSubmit に仕込む収集口。 */
  collect: (key: K, values: unknown, ...extra: unknown[]) => void;
  /**
   * 全部のフォームの警告をまとめて確認してから register を呼ぶ。確認を要する警告が無ければその場で、
   * あれば確認モーダルで理由を選んだあとに呼ぶ(「戻る」なら呼ばない)。
   */
  confirmAdvisories: (
    collected: Map<K, SubmittedValues>,
    register: (confirmed: Map<K, ConfirmedValues>) => void,
  ) => void;
  /** 開いている「警告の確認」。 */
  confirmation: StackedAdvisoryConfirmation<K> | null;
  /** 各エントリのフォームを包む AdvisoryReporterContext に渡す値(key ごとに同じ関数)。 */
  advisoryReporter: (key: K) => AdvisoryReporter;
  /** エントリのフォームにいま出ている警告(閉じた行の見出しに件数を出す)。 */
  advisoriesOf: (key: K) => Advisory[];
  /** 検証に落ちたエントリまでスクロールする。 */
  scrollTo: (key: K) => void;
}

export function useStackedOrderForms<K extends string | number>(): StackedOrderForms<K> {
  const containers = useRef(new Map<K, HTMLDivElement>());
  const received = useRef(new Map<K, Pick<SubmittedValues, "values" | "extra">>());
  const [confirmation, setConfirmation] = useState<StackedAdvisoryConfirmation<K> | null>(null);

  const reporters = useRef(new Map<K, AdvisoryReporter>());
  // エントリの key → 警告のセッション → 出ている警告(フォームの中のモーダルも自分のセッションを持つ)。
  const [reported, setReported] = useState<Map<K, Map<string, Advisory[]>>>(new Map());

  const advisoryReporter = useCallback((key: K): AdvisoryReporter => {
    const existing = reporters.current.get(key);
    if (existing) return existing;
    const reporter: AdvisoryReporter = (sessionId, advisories) =>
      setReported((prev) => {
        // 同じ内容なら描き直さない(フォームが描画のたびに警告を組み直しても回り続けないように)。
        if (sameAdvisories(prev.get(key)?.get(sessionId) ?? [], advisories)) return prev;
        return new Map(prev).set(key, new Map(prev.get(key)).set(sessionId, advisories));
      });
    reporters.current.set(key, reporter);
    return reporter;
  }, []);

  const advisoriesOf = (key: K) => mergeAdvisories([...(reported.get(key)?.values() ?? [])]);

  const registerContainer = useCallback(
    (key: K) => (el: HTMLDivElement | null) => {
      if (el) containers.current.set(key, el);
      else containers.current.delete(key);
    },
    [],
  );

  const collect = useCallback((key: K, values: unknown, ...extra: unknown[]) => {
    received.current.set(key, { values, extra });
  }, []);

  const submitAll = useCallback((keys: K[]): SubmitAllResult<K> => {
    received.current = new Map();
    const collected = new Map<K, SubmittedValues>();
    for (const key of keys) {
      const form = containers.current.get(key)?.querySelector("form");
      const advisories = heldAdvisoriesDuring(() => form?.requestSubmit());
      // 入れ物が無い(描画されていない)エントリは検証できないので欠け扱いにする。
      const submitted = received.current.get(key);
      if (!submitted) return { ok: false, failedKey: key };
      collected.set(key, { ...submitted, advisories });
    }
    return { ok: true, collected };
  }, []);

  const confirmAdvisories = useCallback<StackedOrderForms<K>["confirmAdvisories"]>((collected, register) => {
    const rows = stackAdvisories([...collected].map(([key, { advisories }]) => [key, advisories?.pending ?? []] as const));
    const confirm = (overrides: AdvisoryOverride[]) => {
      setConfirmation(null);
      const confirmed = new Map<K, ConfirmedValues>();
      for (const [key, submitted] of collected) {
        const own = overridesOf(submitted.advisories?.pending ?? [], overrides);
        submitted.advisories?.record(own);
        confirmed.set(key, { ...submitted, overrides: own });
      }
      register(confirmed);
    };
    if (rows.length === 0) confirm([]);
    else setConfirmation({ rows, confirm, cancel: () => setConfirmation(null) });
  }, []);

  const scrollTo = useCallback((key: K) => {
    // 入力欄ではなくエントリの枠(種別名の見出しを含む)へ寄せる。入力欄の先頭に合わせると、
    // どの種別の誤りかを示す見出しが上に外れてしまう。
    const container = containers.current.get(key);
    scrollIntoViewVisibly(container?.closest(".order-set-stack__item") ?? container);
  }, []);

  return {
    registerContainer,
    submitAll,
    collect,
    confirmAdvisories,
    confirmation,
    advisoryReporter,
    advisoriesOf,
    scrollTo,
  };
}
