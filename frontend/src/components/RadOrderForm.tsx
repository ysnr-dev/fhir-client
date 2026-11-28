import { makeFieldUpdater } from "../lib/form";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { RadItem } from "../api/masterClient";
import {
  elementName,
  radItemLayoutHooks,
  useRadItemSearch,
  useRadItemsByCodes,
  useRadSetMembers,
} from "../api/masterQueries";
import { refreshProblemDisplay } from "../fhir/conditionHelpers";
import { SETTING_OPTIONS, type PrescriptionSetting } from "../fhir/prescriptionHelpers";
import {
  questionnaireResponsePlainText,
  type TemplateBinding,
} from "../fhir/questionnaireResponseHelpers";
import {
  EXAM_PRIORITY_OPTIONS,
  RETRO_PRIORITY,
  bodySiteLabel,
  emptyRadOrderForm,
  entryModalityName,
  orderEntries,
  splitRadOrderValues,
  topLevelItems,
  type RadOrderEntry,
  type RadOrderFormValues,
  type RadOrderItemLine,
  type RadOrderPriority,
  type RadOrderSplit,
} from "../fhir/radOrderHelpers";
import {
  radPerformSummary,
  type RadImmediatePerforms,
  type RadPerformFormValues,
} from "../fhir/radResultHelpers";
import { slotDate, slotTime, today } from "../fhir/scheduleHelpers";
import type { SlotSelection } from "../fhir/appointmentHelpers";
import { AppointmentSlotPicker } from "./AppointmentSlotPicker";
import { Modal } from "./Modal";
import { ConditionPickerModal } from "./ConditionPickerModal";
import { useBulkStartDate } from "../hooks/useBulkStartDate";
import { useProblemOptions } from "../hooks/useProblemOptions";
import { useValidationError } from "../hooks/useValidationError";
import type { ValidationFailure } from "../lib/validation";
import { shownValidationError, useFieldAlert, type FieldAlert } from "./FieldAlert";
import { TemplateEntryModal } from "./TemplateEntryModal";
import { ErrorBanner } from "./ErrorBanner";
import { AdvisoryConfirmModal } from "./AdvisoryConfirmModal";
import { AdvisoryNotice } from "./AdvisoryNotice";
import { useAdvisoryRuleAdvisories } from "../hooks/useAdvisoryRuleAdvisories";
import { useAdvisorySession } from "../hooks/useAdvisorySession";
import { useInfectionAdvisory, usePregnancyAdvisory } from "../hooks/usePatientStateAdvisories";
import { isContrastExam } from "../fhir/radSafetyHelpers";
import { useRadDuplicateAdvisories } from "../hooks/useRadDuplicateAdvisories";
import { useRadSafetyAdvisories } from "../hooks/useRadSafetyAdvisories";
import { ProblemSelect } from "./ProblemSelect";
import { RadPerformInputModal } from "./RadPerformModal";
import { TemplateTextField } from "./TemplateTextField";
import { TrashIcon } from "./icons/TrashIcon";
import { bookingLabel } from "../fhir/appointmentHelpers";

// 放射線検査オーダーの入力フォーム。撮影伝票(放射線オーダーレイアウト)のタブと
// 個別検索から項目を選び、選んだ内容を GP ごとに確認・記入してから登録する。
//
// 1 GP = 単独で選んだ撮影項目 1 つ、またはセット 1 つ。セットは親を GP とし、
// 構成する撮影は GP の中身として並べる。FHIR には検体検査のパネルと同じく
// セット親と構成項目を親子の ServiceRequest で保存する。
//
// GP ごとに依頼病名・検査目的・特別指示を入力する。検査目的と特別指示は診療記録の
// SOAP と同じテンプレート(Questionnaire)から記入でき、撮影項目マスタに既定の
// テンプレートが設定してあればそれを最初から選んだ状態で開く。
//
// 選んだ項目は、オーダー時点のマスタの内容(名称・JJ1017 コード・種別・部位・左右)を
// 写して持つ。マスタを直しても過去のオーダーの中身が変わらないようにするため。
//
// 「即実施」を選ぶと、診察室でその場で撮る運用のために、登録と同時に実施記録を作って
// Task を実施済にする。実施入力は放射線検査一覧と同じモーダルで、登録されるオーダー
// 単位に入れる(単独オーダーの項目を混ぜて選ぶとオーダーが分かれるため)。

/**
 * 必須チェックで弾いた項目の鍵。ラベルの印(FieldAlert)の宛先になる。
 * date・perform の後ろはオーダー枠のキー(まとめ枠は空文字、単独枠は撮影項目コード)。
 */
type RadField =
  | "items"
  | `solo:${string}`
  | `date:${string}`
  | `booking:${string}`
  | `perform:${string}`;

type RadFieldAlert = FieldAlert<RadField>;

/**
 * 登録する撮影日・日付未定・明細。至急のオーダーは当日撮影に倒す(予約も取らない)。
 * 至急区分はオーダー枠ごとの入力なので、まとめ枠と単独枠をそれぞれ見る。
 * 日付未定は通常のオーダーだけ(至急は当日、事後は実施済みの日が決まっている)。
 */
function scheduledForSubmit(values: RadOrderFormValues, refreshedItems: RadOrderItemLine[]) {
  const startDate = values.priority === "urgent" ? today() : values.startDate;
  const undated = values.priority === "routine" && values.undated;
  const items = refreshedItems.map((line) =>
    !line.parentCode && !line.groupable && line.priority === "urgent"
      ? { ...line, date: today(), undated: false }
      : line.priority !== "routine"
        ? { ...line, undated: false }
        : line,
  );
  return { startDate, undated, items };
}

/**
 * 登録前の入力検証。最初に落ちた項目と文言を返す(無ければ null)。
 * 登録時に弾くのと、弾いた項目が直されたかを表示側で見るのとで同じ規則を使う。
 */
function findValidationFailure({
  values,
  refreshedItems,
  splits,
  bookings,
  performs,
  editing,
  setMode,
  booksSlot,
  performsNow,
  needsPerformInput,
}: {
  values: RadOrderFormValues;
  refreshedItems: RadOrderItemLine[];
  splits: RadOrderSplit[];
  bookings: Record<string, SlotSelection>;
  performs: Record<string, RadPerformFormValues>;
  editing: boolean;
  setMode: boolean;
  booksSlot: (priority: RadOrderPriority, code: string) => boolean;
  performsNow: (split: RadOrderSplit) => boolean;
  needsPerformInput: (items: RadOrderItemLine[]) => boolean;
}): ValidationFailure<RadField> | null {
  if (values.items.length === 0) {
    return { field: "items", message: "撮影項目を 1 つ以上選択してください。" };
  }
  const groups = topLevelItems(refreshedItems);
  const solo = groups.find((line) => !line.groupable);
  if (editing && solo && groups.length > 1) {
    return {
      field: `solo:${solo.code}`,
      message: `単独オーダーの項目「${solo.name}」は他の撮影項目と同じオーダーにできません。`,
    };
  }

  const { startDate, undated, items } = scheduledForSubmit(values, refreshedItems);

  // セットの内容としての入力では日付・予約を持たない(適用時に入れる)。
  if (
    !setMode &&
    values.priority !== "urgent" &&
    groups.some((line) => line.groupable) &&
    !undated &&
    !startDate
  ) {
    return { field: "date:", message: "撮影日を入力してください。" };
  }
  if (!editing && !setMode) {
    const soloGroups = items.filter((line) => !line.parentCode && !line.groupable);
    const withoutDate = soloGroups.find(
      (line) =>
        line.priority !== "urgent" &&
        !line.undated &&
        !booksSlot(line.priority, line.code) &&
        !line.date,
    );
    if (withoutDate) {
      return {
        field: `date:${withoutDate.code}`,
        message: `「${withoutDate.name}」の撮影日を入力してください。`,
      };
    }
    // 予約必須の枠は予約が撮影日時そのもの。選ばずには登録させない(至急・事後を除く)。
    const unbooked = soloGroups.find(
      (line) => booksSlot(line.priority, line.code) && !line.undated && !bookings[line.code],
    );
    if (unbooked) {
      return {
        field: `booking:${unbooked.code}`,
        message: `「${unbooked.name}」の予約を取得してください。`,
      };
    }
  }

  // 事後は済んだ検査を入れるオーダーなので、当日を含む過去日だけを受ける。
  const future = splits.find(
    (split) => split.values.priority === RETRO_PRIORITY && split.values.startDate > today(),
  );
  if (future) {
    return {
      field: `date:${future.key}`,
      message: "事後のオーダーの撮影日には当日以前の日付を入力してください。",
    };
  }

  // 即実施は実施記録まで作る操作なので、入れずに登録できてしまわないようにする
  // (実施入力をしない項目だけのオーダーは、実施記録を作らないので対象外)。
  // 予約必須の通常オーダーはチェックボックス自体を無効化しているが、状態に残った
  // 値で実施記録を作らないよう判定(performsNow)にも噛ませる。
  const withoutPerform = splits
    .filter(performsNow)
    .find((split) => needsPerformInput(split.values.items) && !performs[split.key]);
  if (withoutPerform) {
    return {
      field: `perform:${withoutPerform.key}`,
      message: "即実施にする検査の実施入力を行ってください。",
    };
  }
  return null;
}

interface RadOrderFormProps {
  patientId: string;
  initialValues?: RadOrderFormValues;
  /**
   * performs は即実施の実施入力(オーダーごと)。即実施でない場合は null。
   * 編集では即実施を出さないので常に null。
   */
  onSubmit: (
    values: RadOrderFormValues,
    performs: RadImmediatePerforms | null,
    /**
     * 予約必須オーダーの予約(キーは撮影項目コード)。至急のオーダーでは取らない。
     * 編集では、予約日時を選び直したときだけ付け替え先の枠が入る。
     */
    bookings: Record<string, SlotSelection> | null,
  ) => void;
  submitting: boolean;
  submitError?: unknown;
  submitLabel?: string;
  /**
   * 保存済みオーダーの編集。更新は 1 つのヘッダへの書き戻しなのでオーダーを
   * 分けられず、単独の項目を他の項目と同居させられない(新規登録は分けられる)。
   */
  editing?: boolean;
  /**
   * 編集で、このオーダーに紐づく検査予約が見つかっているか。予約があるときだけ
   * 日時の変更を出す(付け替える先の予約が無ければ変えようがない)。
   */
  hasBooking?: boolean;
  /**
   * オーダーセットの適用日。外から開始日をまとめて入れるときに渡す(値が変わった
   * ときだけ反映し、他の入力は保つ)。
   */
  bulkStartDate?: string;
  /**
   * オーダーセットの内容として入力する(既定は患者に出すオーダー)。患者と日付に
   * 依存する入力を出さず、その検証も外す。値そのものは既定値のまま残り、保存時に
   * サニタイザが落とす(fhir/orderSetHelpers.ts)。
   */
  setMode?: boolean;
  /** 送信ボタンを出さない(積んだフォームを外から一括 submit する画面で使う)。 */
  hideSubmit?: boolean;
}

type ActiveTab = { kind: "layout"; id: number } | { kind: "search" };

/** テンプレート記入モーダルの対象。どの GP のどちらの欄かを持つ。 */
type TemplateTarget = { code: string; field: "purpose" | "remarks" };

export function RadOrderForm({
  patientId,
  initialValues,
  onSubmit,
  submitting,
  submitError,
  submitLabel = "登録",
  editing = false,
  hasBooking = false,
  bulkStartDate,
  setMode = false,
  hideSubmit = false,
}: RadOrderFormProps) {
  const [values, setValues] = useState<RadOrderFormValues>(initialValues ?? emptyRadOrderForm);
  const [validationError, setValidationError, validationErrorRef, invalidField] =
    useValidationError<RadField>();
  const [active, setActive] = useState<ActiveTab | null>(null);
  const [searchCodes, setSearchCodes] = useState<string[]>([]);
  const [templateTarget, setTemplateTarget] = useState<TemplateTarget | null>(null);
  // 依頼病名の選択モーダルを開いている GP(撮影項目コード)。
  const [conditionTarget, setConditionTarget] = useState<string | null>(null);
  // 即実施。オーダー単位に選べる(添字はどちらも splitRadOrderValues のキー)。
  const [performNow, setPerformNow] = useState<Record<string, boolean>>({});
  const [performs, setPerforms] = useState<Record<string, RadPerformFormValues>>({});
  // 実施入力を開いているオーダー。まとめオーダーのキーは空文字なので null と区別する。
  const [performTarget, setPerformTarget] = useState<string | null>(null);
  // 予約必須項目の予約(撮影項目コード → 選んだ枠)。モーダルで選ぶだけで、
  // サーバーに書かれるのはオーダー登録の transaction のとき。
  const [bookings, setBookings] = useState<Record<string, SlotSelection>>({});
  // 予約モーダルを開いている撮影項目と、モーダル内で選択中の枠(確定前)。
  const [bookingTarget, setBookingTarget] = useState<string | null>(null);
  const [pendingBooking, setPendingBooking] = useState<SlotSelection | null>(null);
  // 構成項目を入れ終えたセット。保存済みオーダーを開いたときは、登録時に外した
  // 構成項目が復活しないよう、最初から入っているセットを入れ終わり扱いにする。
  const expandedSets = useRef<Set<string>>(
    new Set(topLevelItems(initialValues?.items ?? []).map((item) => item.code)),
  );

  const problemOptions = useProblemOptions(patientId);
  const layouts = radItemLayoutHooks.useLayouts();

  const layoutTabs = useMemo(
    () => (layouts.data?.items ?? []).filter((layout) => layout.active),
    [layouts.data],
  );

  // 初期表示は先頭のレイアウト。レイアウトが 1 つも無ければ検索タブ。
  useEffect(() => {
    if (active === null && layouts.data) {
      setActive(
        layoutTabs.length > 0 ? { kind: "layout", id: layoutTabs[0].id } : { kind: "search" },
      );
    }
  }, [active, layouts.data, layoutTabs]);

  // 選べる項目のマスタを先に揃えておく。選んだ瞬間にオーダーへ写す値
  // (JJ1017 コード・種別・部位・セットの構成・既定テンプレート)が要るため、
  // 伝票・検索結果・選択済みをまとめて引く。
  const layout = radItemLayoutHooks.useLayout(active?.kind === "layout" ? active.id : undefined);
  const layoutCodes = useMemo(
    () =>
      (layout.data?.cells ?? [])
        .filter((cell) => cell.cell_type === "item" && cell.item_code)
        .map((cell) => cell.item_code as string),
    [layout.data],
  );
  const catalogCodes = useMemo(
    () => [...layoutCodes, ...searchCodes, ...values.items.map((item) => item.code)],
    [layoutCodes, searchCodes, values.items],
  );

  const setMembers = useRadSetMembers(catalogCodes);
  // 構成項目もオーダーに写すので、マスタ行は構成項目のぶんまで引く。
  const memberCodes = useMemo(
    () => Array.from(setMembers.data?.values() ?? []).flat(),
    [setMembers.data],
  );
  const catalog = useRadItemsByCodes([...catalogCodes, ...memberCodes]);
  const catalogByCode = useMemo(() => {
    const map = new Map<string, RadItem>();
    for (const item of catalog.data?.items ?? []) map.set(item.item_code, item);
    return map;
  }, [catalog.data]);

  // マスタの放射線オーダー項目を、オーダーに写す 1 行に変換する。要素コードの名称は
  // 一覧APIが添えて返すもの(elements)を使うので、追加の取得はいらない。
  const catalogResult = catalog.data;
  const buildLine = useCallback(
    (item: RadItem, parentCode: string): RadOrderItemLine => ({
      // 画面で足した項目は登録時に採番されるので、この時点では id を持たない。
      id: "",
      code: item.item_code,
      name: item.name,
      shortName: item.short_name ?? "",
      jj1017Code: item.jj1017_code ?? "",
      modalityCode: item.modality_code ?? "",
      modalityName: elementName(catalogResult, "modality", item.modality_code),
      bodyPartCode: item.body_part_code ?? "",
      bodyPartName: elementName(catalogResult, "body_part", item.body_part_code),
      lateralityCode: item.laterality_code ?? "",
      lateralityName: elementName(catalogResult, "laterality", item.laterality_code),
      reasonConditionId: "",
      reasonName: "",
      purpose: "",
      remarks: "",
      reportRequired: item.report_required,
      purposeTemplate: null,
      remarksTemplate: null,
      parentCode,
      groupable: item.groupable,
      // オーダー枠ごとの撮影日時・至急区分(単独枠用)。まとめ枠は values 側。
      date: today(),
      time: "",
      priority: "routine",
      undated: false,
    }),
    [catalogResult],
  );

  const selectedCodes = useMemo(
    () => new Set(values.items.map((item) => item.code)),
    [values.items],
  );

  // セットを選んだら構成項目も入れる。マスタ行が届くのを待つので効果で処理する。
  // 一度入れたセットは二度と自動で足さない(外した構成項目が復活しないように)。
  //
  // 組み立ては setValues の外で行う。更新関数の中で expandedSets を書き換えると、
  // StrictMode が更新関数を 2 回呼ぶときに 2 回目が「追加済み」と判断してしまう。
  useEffect(() => {
    const members = setMembers.data;
    if (!members) return;

    const pending = topLevelItems(values.items).filter(
      (item) => !expandedSets.current.has(item.code) && (members.get(item.code)?.length ?? 0) > 0,
    );
    if (pending.length === 0) return;

    const items = [...values.items];
    const expanded: string[] = [];
    let changed = false;

    for (const set of pending) {
      const memberCodesOfSet = members.get(set.code) ?? [];
      const memberRows = memberCodesOfSet
        .map((code) => catalogByCode.get(code))
        .filter((row): row is RadItem => Boolean(row));
      // マスタ行がまだ揃っていないセットは次の描画に回す。
      if (memberRows.length !== memberCodesOfSet.length) continue;

      expanded.push(set.code);
      for (const row of memberRows) {
        const index = items.findIndex((item) => item.code === row.item_code);
        if (index < 0) {
          items.push(buildLine(row, set.code));
          changed = true;
        } else if (!items[index].parentCode) {
          // 単独で選んでいた項目は、二重に入らないようセットの構成項目に寄せる。
          items[index] = { ...items[index], parentCode: set.code };
          changed = true;
        }
      }
    }

    if (expanded.length === 0) return;
    for (const code of expanded) expandedSets.current.add(code);
    if (changed) setValues((current) => ({ ...current, items }));
  }, [buildLine, catalogByCode, setMembers.data, values.items]);

  const update = makeFieldUpdater(setValues);

  function updateItem(code: string, patch: Partial<RadOrderItemLine>) {
    setValues((current) => ({
      ...current,
      items: current.items.map((line) => (line.code === code ? { ...line, ...patch } : line)),
    }));
  }

  // 撮影項目の選択・解除。セットを外すと構成項目も一緒に外れ、構成項目だけを外すと
  // そのセットからその撮影を除いたオーダーになる。
  function toggle(item: RadItem) {
    const code = item.item_code;
    // 解除なら予約(未登録の選択)も捨てる。選択かどうかは setValues の外で判定すると
    // StrictMode の二重呼び出しで狂うので、素朴に「あれば消す」だけにする。
    if (values.items.some((line) => line.code === code)) {
      setBookings((current) => {
        if (!current[code]) return current;
        const next = { ...current };
        delete next[code];
        return next;
      });
    }
    setValues((current) => {
      const selected = current.items.find((line) => line.code === code);
      if (selected) {
        expandedSets.current.delete(code);
        return {
          ...current,
          items: current.items.filter((line) => line.code !== code && line.parentCode !== code),
        };
      }
      // 選択済みのセットの構成項目なら、単独ではなくそのセットにぶら下げて戻す。
      const parent = topLevelItems(current.items).find((line) =>
        (setMembers.data?.get(line.code) ?? []).includes(code),
      );
      return { ...current, items: [...current.items, buildLine(item, parent?.code ?? "")] };
    });
  }

  // 撮影項目を外す。セットを外すと構成項目も一緒に外れる。
  // オーダー枠ごと外すときは、その枠の GP をまとめて渡す。
  function removeCodes(codes: string[]) {
    const targets = new Set(codes);
    setValues((current) => {
      for (const code of codes) expandedSets.current.delete(code);
      return {
        ...current,
        items: current.items.filter(
          (line) => !targets.has(line.code) && !targets.has(line.parentCode),
        ),
      };
    });
    // 外した項目の予約(未登録の選択)も一緒に捨てる。
    setBookings((current) => {
      if (!codes.some((code) => current[code])) return current;
      const next = { ...current };
      for (const code of codes) delete next[code];
      return next;
    });
  }

  function remove(code: string) {
    removeCodes([code]);
  }

  // 単独オーダーかどうかは登録時点のマスタで決める(保存済みのオーダーを開いた
  // ときは明細から復元できないため)。マスタから消えた項目は今の値のままにする。
  const refreshedItems = useMemo(
    () =>
      values.items.map((line) =>
        line.parentCode
          ? line
          : { ...line, groupable: catalogByCode.get(line.code)?.groupable ?? line.groupable },
      ),
    [values.items, catalogByCode],
  );
  // 登録すると分かれるオーダーの単位。即実施の実施入力もこの単位で入れる。
  const splits = useMemo(
    () => splitRadOrderValues({ ...values, items: refreshedItems }),
    [values, refreshedItems],
  );

  // 予約必須かどうか・所要時間はマスタの今の値で見る(groupable と同じ扱い)。
  const requiresBooking = useCallback(
    (code: string) => catalogByCode.get(code)?.requires_appointment ?? false,
    [catalogByCode],
  );

  // 予約を取るのは通常のオーダーだけ。至急と事後は予約必須の項目でも予約せず、
  // 日時を直接入れる(至急は当日、事後は実施済みの日)。
  const booksSlot = useCallback(
    (priority: RadOrderPriority, code: string) => priority === "routine" && requiresBooking(code),
    [requiresBooking],
  );

  // セット適用で撮影日をまとめて入れる。まとめ枠と単独枠の両方に入れるが、予約する項目は
  // 予約した枠の日時が正なので動かさない。
  useBulkStartDate(bulkStartDate, (date) =>
    setValues((v) => ({
      ...v,
      startDate: date,
      undated: false,
      items: v.items.map((line) =>
        line.parentCode || line.groupable || requiresBooking(line.code)
          ? line
          : { ...line, date, undated: false },
      ),
    })),
  );

  // 予約必須の検査は予約した日時に撮るものなので、登録と同時に実施済にはできない。
  // 至急・事後(予約なしのオーダー)なら可。判定はオーダー単位。
  const canPerformNow = useCallback(
    (split: RadOrderSplit) =>
      // 即実施は当日の実施記録を作るので、日付未定のオーダーではできない。
      !(split.values.priority === "routine" && split.values.undated) &&
      (split.values.priority !== "routine" ||
        !topLevelItems(split.values.items).some((line) => requiresBooking(line.code))),
    [requiresBooking],
  );

  // 即実施にするオーダーか。事後は実施済みの検査を入れるオーダーなので固定で ON。
  const performsNow = useCallback(
    (split: RadOrderSplit) =>
      split.values.priority === RETRO_PRIORITY ||
      (Boolean(performNow[split.key]) && canPerformNow(split)),
    [performNow, canPerformNow],
  );

  // 実施入力を開く項目が 1 つでもあるか(放射線検査一覧の「実施」と同じ判定)。
  // セットは撮影そのものではなく依頼の束ね方なので、構成項目だけで判定する。
  const needsPerformInput = useCallback(
    (items: RadOrderItemLine[]): boolean => {
      const codes = items
        .map((item) => item.code)
        .filter((code) => catalogByCode.get(code)?.kind !== "set");
      if (codes.length === 0) return true;

      return codes.some((code) => catalogByCode.get(code)?.requires_perform_input ?? true);
    },
    [catalogByCode],
  );

  // 被曝の判断に要る妊娠・授乳、検査室の感染対策に要る感染症、選んだ撮影項目で決まる造影・MRI の注意。
  const pregnancy = usePregnancyAdvisory(setMode ? "" : patientId);
  const infection = useInfectionAdvisory(setMode ? "" : patientId);
  const radSafety = useRadSafetyAdvisories(setMode ? "" : patientId, values.items);
  const duplicates = useRadDuplicateAdvisories(
    setMode ? "" : patientId,
    values.items,
    values.undated ? "" : values.startDate,
  );
  const advisoryInput = useMemo(
    () => [...radSafety, ...duplicates, ...pregnancy, ...infection],
    [radSafety, duplicates, pregnancy, infection],
  );
  const ruleAdvisories = useAdvisoryRuleAdvisories(setMode ? "" : patientId, "rad-order");
  const sessionInput = useMemo(() => [...advisoryInput, ...ruleAdvisories], [advisoryInput, ruleAdvisories]);
  const session = useAdvisorySession(sessionInput, "rad-order", !setMode);
  /** 確認を要する警告の理由を選んだあとに行う登録。 */
  const [confirmSubmit, setConfirmSubmit] = useState<(() => void) | null>(null);

  const validationInput = useMemo(
    () => ({
      values,
      refreshedItems,
      splits,
      bookings,
      performs,
      editing,
      setMode,
      booksSlot,
      performsNow,
      needsPerformInput,
    }),
    [values, refreshedItems, splits, bookings, performs, editing, setMode, booksSlot, performsNow, needsPerformInput],
  );
  // 弾いた項目が直されたら(同じ規則が通るようになったら)、バナーと印を消す。
  const liveFailure = useMemo(() => findValidationFailure(validationInput), [validationInput]);
  const shownError = shownValidationError(validationError, invalidField, liveFailure);
  const fieldAlert = useFieldAlert<RadField>(invalidField, shownError);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const failure = findValidationFailure(validationInput);
    if (failure) {
      setValidationError(failure.message, failure.field);
      return;
    }
    if (session.blocked.length > 0) {
      setValidationError(session.blocked.map((advisory) => advisory.message).join(" / "));
      return;
    }

    const { startDate, undated, items } = scheduledForSubmit(values, refreshedItems);
    const groups = topLevelItems(items);
    const performingSplits = splits.filter(performsNow);

    // 至急のオーダーの予約は取らない。編集では、枠を選び直したぶんだけが入る
    // (選ばなければ空なので、予約は今のままになる)。
    const selected = Object.fromEntries(
      Object.entries(bookings).filter(([code]) =>
        groups.some((line) => line.code === code && booksSlot(line.priority, line.code)),
      ),
    );
    const activeBookings = Object.keys(selected).length > 0 ? selected : null;

    setValidationError(null);
    const submit = () =>
      onSubmit(
        {
          ...values,
          undated,
          startDate,
          items,
          problem: refreshProblemDisplay(values.problem, problemOptions),
        },
        performingSplits.length > 0
          ? new Map(
              performingSplits.map((split) => [
                split.key,
                needsPerformInput(split.values.items) ? (performs[split.key] ?? null) : null,
              ]),
            )
          : null,
        activeBookings,
      );
    // 確認を要する警告があれば理由を選んでから登録する。
    if (session.pending.length > 0) {
      setConfirmSubmit(() => submit);
      return;
    }
    session.confirm([]);
    submit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    // input 上での Enter による暗黙の form submit を抑止する(処方・注射と同じ)。
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
    }
  }

  const entries = orderEntries(values.items);
  // 単独オーダーの印はマスタが持つ。保存済みのオーダーを開いた場合は明細から
  // 復元できないので、選択中の一覧も登録時と同じくマスタの今の値で見せる。
  const isSolo = (entry: RadOrderEntry) =>
    !(catalogByCode.get(entry.item.code)?.groupable ?? entry.item.groupable);
  // オーダー枠。まとめられる GP は 1 枠、単独の項目は項目ごとに 1 枠。
  const groupedEntries = entries.filter((entry) => !isSolo(entry));
  const soloEntries = entries.filter(isSolo);

  function openBooking(code: string) {
    setPendingBooking(bookings[code] ?? null);
    setBookingTarget(code);
  }

  function clearBooking(code: string) {
    setBookings((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
  }

  function commitBooking() {
    if (!bookingTarget || !pendingBooking) return;
    setBookings((current) => ({ ...current, [bookingTarget]: pendingBooking }));
    // 編集は 1 オーダーへの書き戻しで、ヘッダの撮影日時が予約の枠と同期している値。
    // 選び直した枠に合わせてここで書き換える(新規登録では登録時に枠から写す)。
    // 枠を選んだら日付は決まるので、日付未定は外す。
    if (editing) {
      const slot = pendingBooking.slots[0];
      setValues((current) => ({
        ...current,
        undated: false,
        startDate: slotDate(slot),
        startTime: slotTime(slot),
      }));
    } else {
      updateItem(bookingTarget, { undated: false });
    }
    setBookingTarget(null);
    setPendingBooking(null);
  }

  // 予約モーダルを開いている項目の所要時間。未設定は 1 枠ぶん(picker の既定)。
  const bookingDuration = bookingTarget
    ? (catalogByCode.get(bookingTarget)?.duration_minutes ?? undefined)
    : undefined;
  // 実施入力を開いているオーダー。
  const performSplit =
    performTarget === null ? undefined : splits.find((split) => split.key === performTarget);
  // テンプレートの既定は撮影項目マスタが持つ。記入内容は診療記録(SOAP)と同じく
  // QuestionnaireResponse として保存し、後からテンプレート画面で開き直せる。
  const templateMaster = templateTarget ? catalogByCode.get(templateTarget.code) : undefined;
  const templateCanonical =
    templateTarget?.field === "purpose"
      ? templateMaster?.purpose_template_canonical
      : templateMaster?.remarks_template_canonical;
  // 記入済みの欄を開いたときは、その回答を読み込んで続きから直せるようにする。
  const templateItem = templateTarget
    ? values.items.find((line) => line.code === templateTarget.code)
    : undefined;
  const templateBinding =
    templateTarget && templateItem
      ? templateTarget.field === "purpose"
        ? templateItem.purposeTemplate
        : templateItem.remarksTemplate
      : null;

  return (
    <>
      <form className="prescription-form" onSubmit={handleSubmit} onKeyDown={handleKeyDown}>
        {shownError && (
          <div className="error-banner" role="alert" ref={validationErrorRef}>
            <p className="error-banner__line error-banner__line--error">{shownError}</p>
          </div>
        )}
        <ErrorBanner error={submitError} reveal />
        <ErrorBanner error={layouts.error ?? setMembers.error ?? catalog.error} />
        <AdvisoryNotice advisories={session.advisories} />

        <fieldset>
          <legend>検査共通</legend>
          {!setMode && (
            <label>
              対象プロブレム
              <ProblemSelect
                value={values.problem}
                options={problemOptions}
                onChange={(problem) => update("problem", problem)}
              />
            </label>
          )}
          <label>
            入外区分
            <select
              value={values.setting}
              onChange={(e) => update("setting", e.target.value as PrescriptionSetting)}
            >
              <option value="">選択してください</option>
              {SETTING_OPTIONS.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.display}
                </option>
              ))}
            </select>
          </label>
          {/* 至急区分・撮影日・撮影時刻は伝票共通ではなく「選択中」のオーダー枠ごとに
              入力する(オーダー単位で扱いが変わり、予約必須の項目は予約から日時が
              入るため)。 */}
          {/* 伝票共通の依頼コメントは持たない。1 オーダーの単位が撮影項目ごとに
              変わり、伝票全体への申し送りが行き先を持たなくなったため
              (申し送りは GP 単位の特別指示に書く)。 */}
        </fieldset>

        {/* 撮影伝票(レイアウト)と撮影項目検索の切替。伝票が複数あればその数だけタブが並ぶ。 */}
        <div className="order-select__tabs" role="tablist">
          {layoutTabs.map((tab) => {
            const selected = active?.kind === "layout" && active.id === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? "order-select__tab is-active" : "order-select__tab"}
                onClick={() => setActive({ kind: "layout", id: tab.id })}
              >
                {tab.name}
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={active?.kind === "search"}
            className={
              active?.kind === "search" ? "order-select__tab is-active" : "order-select__tab"
            }
            onClick={() => setActive({ kind: "search" })}
          >
            撮影項目検索
          </button>
        </div>

        {active?.kind === "layout" && (
          <LayoutSelectGrid
            layout={layout.data}
            error={layout.error}
            catalogByCode={catalogByCode}
            selectedCodes={selectedCodes}
            onToggle={toggle}
          />
        )}
        {active?.kind === "search" && (
          <ItemSearchTab
            selectedCodes={selectedCodes}
            onToggle={toggle}
            onResults={setSearchCodes}
          />
        )}

        <section className="order-select__preview">
          <h3>選択中({entries.length})</h3>
          {fieldAlert.icon("items")}
          {entries.length === 0 && (
            <p className="order-select__muted">撮影項目を選択してください</p>
          )}

          {/* 1 枠 = 登録される 1 オーダー。まとめられる GP は 1 つの枠に集め、
              単独の項目は項目ごとに枠が分かれる。至急区分・撮影日時・即実施は
              オーダー単位の設定なので枠の中に置く。 */}
          {groupedEntries.length > 0 && (
            <OrderFrame
              setMode={setMode}
              number={groupedEntries.length > 0 && soloEntries.length > 0 ? 1 : undefined}
              priority={values.priority}
              onChangePriority={(priority) => update("priority", priority)}
              onRemove={() => removeCodes(groupedEntries.map((entry) => entry.item.code))}
              perform={
                editing || setMode
                  ? null
                  : {
                      split: splits.find((split) => split.key === "") ?? null,
                      checked: Boolean(performNow[""]),
                      onToggle: (checked) =>
                        setPerformNow((current) => ({ ...current, "": checked })),
                      onOpen: () => setPerformTarget(""),
                      needsInput: (split) => needsPerformInput(split.values.items),
                      canPerform: canPerformNow,
                      summary: performs[""] ? radPerformSummary(performs[""]) : null,
                      alert: fieldAlert.icon("perform:"),
                    }
              }
              schedule={
                <FrameDateTime
                  fieldAlert={fieldAlert}
                  dateField="date:"
                  date={values.startDate}
                  time={values.startTime}
                  urgent={values.priority === "urgent"}
                  maxDate={values.priority === RETRO_PRIORITY ? today() : undefined}
                  undated={values.priority === "routine" && values.undated}
                  onChangeUndated={
                    values.priority === "routine"
                      ? (undated) => update("undated", undated)
                      : undefined
                  }
                  onChangeDate={(date) => update("startDate", date)}
                  onChangeTime={(time) => update("startTime", time)}
                />
              }
            >
              {groupedEntries.map((entry, index) => (
                <GroupEditor
                  setMode={setMode}
                  key={entry.item.code}
                  entry={entry}
                  number={index + 1}
                  solo={false}
                  onRemove={remove}
                  onOpenConditionPicker={setConditionTarget}
                  onChange={updateItem}
                  onOpenTemplate={setTemplateTarget}
                  alert={fieldAlert.icon(`solo:${entry.item.code}`)}
                />
              ))}
            </OrderFrame>
          )}

          {soloEntries.map((entry, index) => {
            const code = entry.item.code;
            const reserved = booksSlot(entry.item.priority, code);
            const booking = bookings[code];
            const urgent = entry.item.priority === "urgent";
            const retro = entry.item.priority === RETRO_PRIORITY;
            // 日付未定は通常のオーダーだけ。編集はヘッダ 1 件への書き戻しなので values 側。
            const canUndate = entry.item.priority === "routine";
            const undated = canUndate && (editing ? values.undated : entry.item.undated);
            const changeUndated = canUndate
              ? (next: boolean) =>
                  editing ? update("undated", next) : updateItem(code, { undated: next })
              : undefined;

            return (
              <OrderFrame
                key={code}
                setMode={setMode}
                number={
                  entries.length > 1
                    ? (groupedEntries.length > 0 ? 1 : 0) + index + 1
                    : undefined
                }
                priority={entry.item.priority}
                onChangePriority={(priority) => updateItem(code, { priority })}
                onRemove={() => remove(code)}
                perform={
                  editing || setMode
                    ? null
                    : {
                        split: splits.find((split) => split.key === code) ?? null,
                        checked: Boolean(performNow[code]),
                        onToggle: (checked) =>
                          setPerformNow((current) => ({ ...current, [code]: checked })),
                        onOpen: () => setPerformTarget(code),
                        needsInput: (split) => needsPerformInput(split.values.items),
                        canPerform: canPerformNow,
                        summary: performs[code] ? radPerformSummary(performs[code]) : null,
                        alert: fieldAlert.icon(`perform:${code}`),
                      }
                }
                schedule={
                  reserved ? (
                    editing && hasBooking ? (
                      // 編集では、予約日時もここから変える(予約タブからは変えない。
                      // オーダーの撮影日時と予約を必ず一緒に動かすため)。日時は予約と
                      // 同期しているヘッダの値で、枠を選び直すとその枠の日時になる。
                      <span className="rad-order-frame__booking">
                        <span className="rad-order-frame__booked">
                          撮影日時 {values.startDate} {values.startTime}
                        </span>
                        <button type="button" onClick={() => openBooking(code)}>
                          予約日時変更
                        </button>
                      </span>
                    ) : booking ? (
                      <span className="rad-order-frame__booking">
                        <span className="rad-order-frame__booked">{bookingLabel(booking)}</span>
                        <button type="button" onClick={() => openBooking(code)}>
                          変更
                        </button>
                        <button type="button" onClick={() => clearBooking(code)}>
                          解除
                        </button>
                      </span>
                    ) : (
                      // 予約が無い(新規、または日付未定で出したオーダーの編集)。枠を取るか、
                      // 日付未定のまま出す。
                      <span className="rad-order-frame__booking">
                        {editing && !undated && (
                          <span className="rad-order-frame__booked">
                            {values.startDate} {values.startTime}
                          </span>
                        )}
                        <button type="button" onClick={() => openBooking(code)}>
                          予約
                        </button>
                        {fieldAlert.icon(`booking:${code}`)}
                        {changeUndated && (
                          <UndatedCheckbox checked={undated} onChange={changeUndated} />
                        )}
                      </span>
                    )
                  ) : (
                    <FrameDateTime
                      fieldAlert={fieldAlert}
                      dateField={`date:${code}`}
                      date={editing ? values.startDate : urgent ? today() : entry.item.date}
                      time={editing ? values.startTime : entry.item.time}
                      urgent={urgent}
                      maxDate={retro ? today() : undefined}
                      undated={undated}
                      onChangeUndated={changeUndated}
                      onChangeDate={(date) =>
                        editing ? update("startDate", date) : updateItem(code, { date })
                      }
                      onChangeTime={(time) =>
                        editing ? update("startTime", time) : updateItem(code, { time })
                      }
                    />
                  )
                }
              >
                <GroupEditor
                  setMode={setMode}
                  entry={entry}
                  number={1}
                  solo
                  onRemove={remove}
                  onOpenConditionPicker={setConditionTarget}
                  onChange={updateItem}
                  onOpenTemplate={setTemplateTarget}
                  alert={fieldAlert.icon(`solo:${code}`)}
                />
              </OrderFrame>
            );
          })}
        </section>

        {!hideSubmit && (
          <div className="prescription-form__submit">
            <button type="submit" disabled={submitting}>
              {submitting ? "送信中..." : submitLabel}
            </button>
          </div>
        )}
        {confirmSubmit && (
          <AdvisoryConfirmModal
            advisories={session.pending}
            submitting={submitting}
            onConfirm={(overrides) => {
              session.confirm(overrides);
              setConfirmSubmit(null);
              confirmSubmit();
            }}
            onCancel={() => setConfirmSubmit(null)}
          />
        )}
      </form>

      {/* モーダル内の QuestionnaireResponseForm は独自の <form> を持つため、
          外側フォームの子孫に置かない(form の入れ子は不正で、送信が外へ漏れる)。 */}
      {templateTarget && (
        <TemplateEntryModal
          patientId={patientId}
          draft={templateBinding?.draft ?? null}
          responseId={templateBinding?.responseId ?? null}
          defaultCanonical={templateCanonical ?? undefined}
          onSubmit={(draft) => {
            const text = questionnaireResponsePlainText(draft.questionnaire, draft.response);
            // 保存済みの回答を再編集した場合は同じ id へ書き戻す(id は保存時に使う)。
            const binding: TemplateBinding = {
              responseId: templateBinding?.responseId ?? null,
              draft,
            };
            updateItem(
              templateTarget.code,
              templateTarget.field === "purpose"
                ? { purpose: text, purposeTemplate: binding }
                : { remarks: text, remarksTemplate: binding },
            );
            setTemplateTarget(null);
          }}
          onClose={() => setTemplateTarget(null)}
        />
      )}

      {/* 依頼病名の選択。Modal はポータルではないので、外側フォームの中に置くと
          モーダル内の操作が外側フォームのイベントに乗る。他のモーダルと同じく外へ出す。 */}
      {conditionTarget && (
        <ConditionPickerModal
          patientId={patientId}
          title="依頼病名を選択"
          onSelect={({ conditionId, name }) => {
            updateItem(conditionTarget, { reasonConditionId: conditionId, reasonName: name });
            setConditionTarget(null);
          }}
          onClose={() => setConditionTarget(null)}
        />
      )}

      {/* 実施入力も独自の <form> を持つので、テンプレートと同じく外側フォームの外に置く。 */}
      {performSplit && (
        <RadPerformInputModal
          items={performSplit.values.items}
          initialValues={performs[performSplit.key] ?? null}
          submitLabel="実施内容確定"
          onSubmit={(performValues) => {
            setPerforms((current) => ({ ...current, [performSplit.key]: performValues }));
            setPerformTarget(null);
          }}
          onClose={() => setPerformTarget(null)}
        />
      )}

      {/* 検査予約。ここでは枠を選ぶだけで、予約が書かれるのはオーダー登録のとき
          (同じ transaction に同梱)。登録をやめれば予約も残らない。 */}
      {bookingTarget && (
        <Modal
          title={`検査予約: ${catalogByCode.get(bookingTarget)?.name ?? bookingTarget}`}
          onClose={() => setBookingTarget(null)}
          className="rad-booking-modal"
        >
          <div className="rad-booking">
            {bookingDuration && (
              <p className="order-select__muted">
                所要時間 {bookingDuration} 分。覆うだけの連続した空き枠を押さえます。
              </p>
            )}
            <AppointmentSlotPicker
              scheduleType="exam"
              requiredMinutes={bookingDuration}
              // 項目マスタに紐づけた枠表(CT なら CT 室の枠、など)を最初から選んでおく。
              defaultScheduleId={
                catalogByCode.get(bookingTarget)?.appointment_schedule_id ?? undefined
              }
              selected={pendingBooking}
              onSelect={setPendingBooking}
            />
            <div className="rad-booking__actions">
              <button type="button" onClick={commitBooking} disabled={!pendingBooking}>
                この枠で予約
              </button>
              <button type="button" onClick={() => setBookingTarget(null)}>
                キャンセル
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** 即実施の設定(オーダー単位)。編集画面では使わないので null を渡す。 */
interface FramePerform {
  split: RadOrderSplit | null;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  onOpen: () => void;
  needsInput: (split: RadOrderSplit) => boolean;
  canPerform: (split: RadOrderSplit) => boolean;
  summary: string | null;
  /** 実施入力が無いまま登録しようとしたときの印。 */
  alert: ReactNode;
}

/**
 * 登録される 1 オーダーぶんの枠。至急区分・撮影日時(または予約)・即実施という
 * オーダー単位の設定を上下に置き、間に GP を並べる。
 */
function OrderFrame({
  setMode = false,
  number,
  priority,
  onChangePriority,
  schedule,
  perform,
  onRemove,
  children,
}: {
  /** セットの内容としての入力(日時・予約・即実施は出さない)。 */
  setMode?: boolean;
  /** オーダーが複数に分かれるときだけ振る通し番号。1 件なら付けない。 */
  number?: number;
  priority: RadOrderPriority;
  onChangePriority: (priority: RadOrderPriority) => void;
  /** 撮影日時の入力、または予約の操作。 */
  schedule: ReactNode;
  perform: FramePerform | null;
  /** このオーダー(枠内の撮影項目すべて)を選択から外す。 */
  onRemove: () => void;
  children: ReactNode;
}) {
  const split = perform?.split ?? null;
  // 予約必須の検査を含む通常オーダーは、登録と同時に実施済にできない。
  const canPerform = split ? perform?.canPerform(split) : false;
  // 事後は済んだ検査を入れるオーダーなので、即実施を固定で ON にする。
  const forced = split?.values.priority === RETRO_PRIORITY;
  const performChecked = forced || (perform?.checked === true && canPerform === true);

  return (
    <div className="rad-order-frame">
      <div className="rad-order-frame__head">
        {number !== undefined && <span className="rad-order-frame__number">{number}</span>}
        <label className="rad-order-frame__priority">
          至急区分
          <select
            value={priority}
            onChange={(e) => onChangePriority(e.target.value as RadOrderPriority)}
          >
            {EXAM_PRIORITY_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.display}
              </option>
            ))}
          </select>
        </label>
        {!setMode && schedule}
        {/* このオーダーを丸ごと外す。GP 単位で外すときは GP の × を使う。 */}
        <button
          type="button"
          className="rp-card__icon-button rad-order-frame__remove"
          title="このオーダーを削除"
          aria-label="このオーダーを削除"
          onClick={onRemove}
        >
          <TrashIcon />
        </button>
      </div>

      <div className="rad-order-frame__body">{children}</div>

      {perform && split && (
        <div className="rad-order-frame__foot">
          <label className="rad-order-frame__perform">
            <input
              type="checkbox"
              checked={performChecked}
              disabled={forced || !canPerform}
              onChange={(e) => perform.onToggle(e.target.checked)}
            />
            即実施
          </label>
          {!canPerform && (
            <span className="order-select__muted">
              {split.values.priority === "routine" && split.values.undated
                ? "日付未定の検査は即実施にできません"
                : "予約する検査は即実施にできません"}
            </span>
          )}
          {performChecked &&
            (perform.needsInput(split) ? (
              <>
                <button type="button" onClick={perform.onOpen}>
                  実施入力
                </button>
                {perform.alert}
                {perform.summary ? (
                  <span className="rad-perform-now__summary">{perform.summary}</span>
                ) : (
                  <span className="order-select__muted">未入力</span>
                )}
              </>
            ) : (
              <span className="order-select__muted">
                実施入力のない検査です(実施済にします)
              </span>
            ))}
        </div>
      )}
    </div>
  );
}

/**
 * オーダー枠の撮影日・撮影時刻。時刻は撮影側に任せる場合は未入力でよい任意入力。
 * 至急のオーダーは当日撮影に固定する。
 */
function FrameDateTime({
  fieldAlert,
  dateField,
  date,
  time,
  urgent,
  maxDate,
  undated = false,
  onChangeUndated,
  onChangeDate,
  onChangeTime,
}: {
  fieldAlert: RadFieldAlert;
  /** この枠の撮影日の鍵(未入力・事後の未来日の印の宛先)。 */
  dateField: RadField;
  date: string;
  time: string;
  urgent?: boolean;
  /** 選べる最終日。事後のオーダーで当日までに絞るのに使う。 */
  maxDate?: string;
  undated?: boolean;
  /** 日付未定の切替。日付未定にできない枠(至急・事後)では渡さない。 */
  onChangeUndated?: (undated: boolean) => void;
  onChangeDate: (date: string) => void;
  onChangeTime: (time: string) => void;
}) {
  return (
    <span className="rad-order-frame__datetime">
      <label className={fieldAlert.className(dateField)}>
        {fieldAlert.label(dateField, "撮影日")}
        <input
          type="date"
          value={date}
          max={maxDate}
          disabled={urgent || undated}
          onChange={(e) => onChangeDate(e.target.value)}
        />
      </label>
      <label>
        撮影時刻
        <input
          type="time"
          value={time}
          disabled={undated}
          onChange={(e) => onChangeTime(e.target.value)}
        />
      </label>
      {onChangeUndated && <UndatedCheckbox checked={undated} onChange={onChangeUndated} />}
      {urgent && <span className="rad-order-frame__note">当日撮影</span>}
    </span>
  );
}

/** 日付未定のチェック。日付欄の横に置く。 */
function UndatedCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="rad-order-frame__undated">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      日付未定
    </label>
  );
}

// GP 1 つぶんの確認と記入。セットなら構成する撮影を並べ、依頼病名・検査目的・
// 特別指示は GP 単位で入力する(FHIR では GP を表す明細に載る)。
function GroupEditor({
  setMode = false,
  entry,
  number,
  solo,
  onRemove,
  onChange,
  onOpenTemplate,
  onOpenConditionPicker,
  alert,
}: {
  /** セットの内容としての入力(依頼病名の選択とテンプレート記入は出さない)。 */
  setMode?: boolean;
  entry: RadOrderEntry;
  number: number;
  /** 単独オーダーの項目(登録時にこの GP だけで 1 オーダーになる)。 */
  solo: boolean;
  onRemove: (code: string) => void;
  onChange: (code: string, patch: Partial<RadOrderItemLine>) => void;
  onOpenTemplate: (target: TemplateTarget) => void;
  onOpenConditionPicker: (code: string) => void;
  /** この GP が登録を弾いたときの印(単独オーダーの同居など)。 */
  alert?: ReactNode;
}) {
  const { item, members } = entry;
  const modality = entryModalityName(entry);
  const site = bodySiteLabel(item);

  return (
    <div className="rad-gp">
      <div className="rad-gp__head">
        <span className="rad-gp__number">GP{number}</span>
        <span className="rad-gp__name">{item.name}</span>
        {alert}
        {solo && <span className="dose-conversion__badge">単独</span>}
        {modality && <span className="order-select__muted">{modality}</span>}
        {site && <span className="order-select__muted">{site}</span>}
        <button
          type="button"
          className="order-select__remove"
          onClick={() => onRemove(item.code)}
          aria-label={`${item.name} を外す`}
        >
          ×
        </button>
      </div>

      {members.length > 0 && (
        <ul className="rad-gp__members">
          {members.map((member) => (
            <li key={member.code}>
              {member.name}
              {bodySiteLabel(member) && (
                <span className="order-select__muted">{bodySiteLabel(member)}</span>
              )}
              <button
                type="button"
                className="order-select__remove"
                onClick={() => onRemove(member.code)}
                aria-label={`${member.name} をこのセットから外す`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="rad-gp__flags">
        <label>
          <input
            type="checkbox"
            checked={item.reportRequired !== false}
            onChange={(e) => onChange(item.code, { reportRequired: e.target.checked })}
          />
          読影
        </label>
        {!setMode && [item, ...members].some(isContrastExam) && (
          <label>
            <input
              type="checkbox"
              checked={item.contrastConsent === true}
              onChange={(e) => onChange(item.code, { contrastConsent: e.target.checked })}
            />
            造影同意書取得済
          </label>
        )}
      </div>

      <div className="rad-gp__fields">
        {!setMode && (
          <label>
            依頼病名
          <div className="rad-gp__reason">
            <input
              type="text"
              value={item.reasonName}
              placeholder="病名を直接入力"
              // 手で書き換えたら登録病名との紐付けは外す(別の文言になるため)。
              onChange={(e) =>
                onChange(item.code, { reasonName: e.target.value, reasonConditionId: "" })
              }
              aria-label="依頼病名"
            />
            {/* 登録済みの病名から写す。候補が数十件になっても選べるよう、
                絞り込みのできるモーダルで選ぶ(プルダウンでは探せない)。 */}
            <div className="rad-gp__reason-actions">
              <button
                type="button"
                onClick={() => onOpenConditionPicker(item.code)}
                title="登録されている病名から選ぶ"
              >
                病名
              </button>
            </div>
          </div>
        </label>
        )}

        <TemplateTextField
          label="検査目的"
          value={item.purpose}
          template={item.purposeTemplate}
          onChange={(purpose) => onChange(item.code, { purpose })}
          onOpenTemplate={
            setMode ? undefined : () => onOpenTemplate({ code: item.code, field: "purpose" })
          }
          onClearTemplate={() => onChange(item.code, { purposeTemplate: null })}
        />
        <TemplateTextField
          label="特別指示"
          value={item.remarks}
          template={item.remarksTemplate}
          onChange={(remarks) => onChange(item.code, { remarks })}
          onOpenTemplate={
            setMode ? undefined : () => onOpenTemplate({ code: item.code, field: "remarks" })
          }
          onClearTemplate={() => onChange(item.code, { remarksTemplate: null })}
        />
      </div>
    </div>
  );
}

interface SelectProps {
  selectedCodes: ReadonlySet<string>;
  onToggle: (item: RadItem) => void;
}

// 撮影伝票のグリッド。マス割りはレイアウトマスタの定義そのままで、
// 撮影項目のマスにチェックボックスを重ねる。
function LayoutSelectGrid({
  layout,
  error,
  catalogByCode,
  selectedCodes,
  onToggle,
}: SelectProps & {
  layout: ReturnType<typeof radItemLayoutHooks.useLayout>["data"];
  error: unknown;
  catalogByCode: Map<string, RadItem>;
}) {
  if (!layout) {
    return <ErrorBanner error={error} />;
  }

  const cellsByPosition = new Map(
    layout.cells.map((cell) => [`${cell.grid_row}-${cell.grid_column}`, cell]),
  );
  const rows = Array.from({ length: layout.row_count }, (_, i) => i + 1);
  const columns = Array.from({ length: layout.column_count }, (_, i) => i + 1);

  return (
    <div className="order-select__grid-wrap">
      <ErrorBanner error={error} />
      {/* 列は幅いっぱいに均等割りするが、狭すぎるマスにならないよう最小幅は確保する。 */}
      <table className="order-select__grid" style={{ minWidth: columns.length * 104 }}>
        <tbody>
          {rows.map((row) => (
            <tr key={row}>
              {columns.map((column) => {
                const cell = cellsByPosition.get(`${row}-${column}`);
                if (!cell) {
                  return <td key={column} className="order-select__cell" />;
                }
                if (cell.cell_type === "label") {
                  return (
                    <td key={column} className="order-select__cell order-select__cell--label">
                      {cell.display_name}
                    </td>
                  );
                }
                const code = cell.item_code ?? "";
                const master = catalogByCode.get(code);
                return (
                  <td key={column} className="order-select__cell">
                    <label>
                      <input
                        type="checkbox"
                        checked={selectedCodes.has(code)}
                        // マスタ行が届く前に押されると JJ1017 コードが空のまま入って
                        // しまうので、揃うまでは押せないようにする。
                        disabled={!master}
                        onChange={() => master && onToggle(master)}
                      />
                      {cell.display_name ?? cell.item_name ?? code}
                    </label>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// 伝票に載っていない項目を個別に探して選ぶ。
function ItemSearchTab({
  selectedCodes,
  onToggle,
  onResults,
}: SelectProps & { onResults: (codes: string[]) => void }) {
  const [name, setName] = useState("");
  const [page, setPage] = useState(1);
  // 期限切れの項目を出しても選べないだけなので、有効期間内に絞る。
  const result = useRadItemSearch({ name, active: true }, page, name.trim().length > 0);

  const data = result.data;
  const hasNext = data ? page * data.per < data.total : false;

  // 検索でしか出てこない項目のセット構成もフォーム側で先に引いておく。
  useEffect(() => {
    onResults((data?.items ?? []).map((item) => item.item_code));
  }, [data, onResults]);

  return (
    <div className="order-select__search">
      <input
        type="text"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setPage(1);
        }}
        placeholder="名称・略称・カナで検索"
      />
      <ErrorBanner error={result.error} />
      {name.trim().length > 0 && (
        <>
          <ul className="order-select__search-list">
            {data?.items.map((item) => (
              <li key={item.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selectedCodes.has(item.item_code)}
                    onChange={() => onToggle(item)}
                  />
                  {item.name}
                  {item.short_name && <span className="order-select__muted">{item.short_name}</span>}
                  {item.kind === "set" && <span className="dose-conversion__badge">セット</span>}
                </label>
              </li>
            ))}
            {data && data.items.length === 0 && (
              <li className="order-select__muted">該当する撮影項目がありません</li>
            )}
          </ul>
          <div className="master-search__pager">
            <button
              type="button"
              onClick={() => setPage((p) => p - 1)}
              disabled={page <= 1 || result.isFetching}
            >
              前へ
            </button>
            <span>
              {page} ページ目 (全 {data?.total ?? 0} 件)
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              disabled={!hasNext || result.isFetching}
            >
              次へ
            </button>
          </div>
        </>
      )}
    </div>
  );
}
