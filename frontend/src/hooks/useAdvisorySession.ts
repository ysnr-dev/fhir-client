import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { recordAdvisoryEvents, type AdvisoryEventPayload } from "../api/advisoryClient";
import { useFacilitySettings } from "../api/queries";
import {
  type Advisory,
  type AdvisoryContext,
  type AdvisoryOverride,
  applySeverityOverrides,
  overrideReasonText,
} from "../fhir/advisoryHelpers";
import { clearStagedAdvisoryOverrides, holdAdvisories, stageAdvisoryOverrides } from "../lib/advisoryOverrideStage";
import { nowFhirDateTime } from "../lib/dates";

/** 警告を出す場面(台帳の context)。一覧は `ADVISORY_CONTEXTS`。 */
export type { AdvisoryContext };

/**
 * いま出ている警告の届け先。フォームを積む画面(`useStackedOrderForms`)が渡し、閉じた行の見出しに件数を出す。
 * セッションが外れるときは空で届ける。
 */
export type AdvisoryReporter = (sessionId: string, advisories: Advisory[]) => void;
export const AdvisoryReporterContext = createContext<AdvisoryReporter | null>(null);

export interface AdvisorySession {
  /** 施設設定(種別ごとの調整)を当てたあとの警告。画面はこれを描く。 */
  advisories: Advisory[];
  /** 止める警告。1 件でもあれば登録できない。 */
  blocked: Advisory[];
  /** 確認を要する警告。登録するときに理由を選ぶ。積んだフォームでは空(一括登録の画面が確認する)。 */
  pending: Advisory[];
  /**
   * 登録の直前に呼ぶ。無視した警告を来歴に載せる準備(`stageAdvisoryOverrides`)をし、
   * セッション中に出た警告の発火と無視を台帳に送る。確認が要る警告が無ければ空で呼ぶ。
   * 積んだフォームでは何も記録せず、一括登録の画面に確認を預ける。
   */
  confirm(overrides: AdvisoryOverride[]): void;
}

/**
 * フォームを開いてから閉じるまでを 1 セッションとして、警告の発火と無視を追う
 * (docs/advisory-design.md §2.5)。発火 = セッション中に一度でも表示された警告(key で同一視)。
 * 登録せずに閉じたときは発火だけを送る。送信はサーバー側で冪等なので、StrictMode の
 * 二重 unmount や再送は数を増やさない。
 *
 * `stacked` は、確認モーダルを持つフォームが一括登録の画面(`useStackedOrderForms`)に積まれていること。
 * 一括の submit は同期に値を集めるので、フォームごとに確認を挟めない。
 */
export function useAdvisorySession(
  input: Advisory[],
  context: AdvisoryContext,
  enabled = true,
  stacked = false,
): AdvisorySession {
  const settings = useFacilitySettings();
  const advisories = useMemo(
    () => (enabled ? applySeverityOverrides(input, settings.data?.advisory_severity) : []),
    [enabled, input, settings.data?.advisory_severity],
  );

  const sessionId = useRef(crypto.randomUUID());
  /** 表示した警告と、初めて表示した日時。 */
  const seen = useRef(new Map<string, { advisory: Advisory; at: string }>());
  const submitted = useRef(false);
  const report = useContext(AdvisoryReporterContext);
  useEffect(() => report?.(sessionId.current, advisories), [report, advisories]);
  useEffect(() => {
    const id = sessionId.current;
    return () => report?.(id, []);
  }, [report]);
  const contextRef = useRef(context);
  contextRef.current = context;

  useEffect(() => {
    const now = nowFhirDateTime();
    for (const advisory of advisories) {
      if (!seen.current.has(advisory.key)) seen.current.set(advisory.key, { advisory, at: now });
    }
  }, [advisories]);

  const firedEvents = useCallback(
    (): AdvisoryEventPayload[] =>
      [...seen.current.values()].map(({ advisory, at }) => ({
        key: advisory.key,
        kind: advisory.kind,
        severity: advisory.severity,
        outcome: "fired",
        occurred_at: at,
      })),
    [],
  );

  useEffect(
    () => () => {
      // 来歴に載せる準備をしたのがこのセッションのときだけ片付ける(患者帯のように確認の無い
      // セッションが外れても、開いているフォームの準備を消さない)。
      if (submitted.current && !stacked) clearStagedAdvisoryOverrides();
      if (submitted.current || seen.current.size === 0) return;
      recordAdvisoryEvents({ context: contextRef.current, session_id: sessionId.current, events: firedEvents() });
    },
    [firedEvents, stacked],
  );

  const record = useCallback(
    (overrides: AdvisoryOverride[]) => {
      submitted.current = true;
      const now = nowFhirDateTime();
      const overridden: AdvisoryEventPayload[] = overrides.map((override) => ({
        key: override.advisory.key,
        kind: override.advisory.kind,
        severity: override.advisory.severity,
        outcome: "overridden",
        reason_code: override.reasonCode,
        reason_text: overrideReasonText(override),
        occurred_at: now,
      }));
      recordAdvisoryEvents({
        context: contextRef.current,
        session_id: sessionId.current,
        events: [...firedEvents(), ...overridden],
      });
    },
    [firedEvents],
  );

  return useMemo<AdvisorySession>(() => {
    const pending = advisories.filter((advisory) => advisory.severity === "warning");
    return {
      advisories,
      blocked: advisories.filter((advisory) => advisory.severity === "block"),
      pending: stacked ? [] : pending,
      confirm: stacked
        ? () => holdAdvisories({ pending, record })
        : (overrides) => {
            stageAdvisoryOverrides(overrides);
            record(overrides);
          },
    };
  }, [advisories, record, stacked]);
}
