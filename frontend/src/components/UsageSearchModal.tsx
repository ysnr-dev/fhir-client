import { useMemo, useState } from "react";
import type { Medicine, MedicineUsage } from "../api/masterClient";
import { useMedicineUsageCategories, useMedicineUsages, type MedicineUsageFilters } from "../api/masterQueries";
import { usePatientUsages, type PatientOrderConditions } from "../api/queries";
import { usageCommentSubject } from "../fhir/medicationScheduleHelpers";
import type { PatientUsage } from "../fhir/patientMedicineHelpers";
import type { MedicineLineValues } from "../fhir/prescriptionHelpers";
import {
  patientUsagesFirst,
  USAGE_COUNT_OPTIONS,
  USAGE_SLOTS,
  usageCandidates,
  usageMatcher,
  type UsageCandidate,
} from "../fhir/usagePickHelpers";
import { usePickTableKeys } from "../hooks/usePickTableKeys";
import { ErrorBanner } from "./ErrorBanner";
import { Modal } from "./Modal";
import { TruncatedNotice } from "./TruncatedNotice";

const NO_USAGES: MedicineUsage[] = [];
const NO_MEDICINES: Medicine[] = [];
const NO_PATIENT: PatientOrderConditions = { patientId: "", startDate: "" };

/** 処方オーダーから開いたときの、用法を選ぶ RP の薬と患者。 */
interface UsagePickOrder {
  medicines: MedicineLineValues[];
  /** 患者が決まらない入力(オーダーセットの内容)では patientId を空にする。 */
  patient: PatientOrderConditions;
}

interface UsageSearchModalProps {
  onSelect: (usage: MedicineUsage) => void;
  onClose: () => void;
  /** 投与方法の初期値(選んだ薬の剤形から決まるもの)。利用者は切り替えられる。 */
  initialFilters?: MedicineUsageFilters;
  /** 渡すと、この患者の用法を先頭に並べる。 */
  order?: UsagePickOrder;
}

function routeLabel({ basicUsageCategory, detailedUsageCategory }: MedicineUsageFilters): string {
  return [basicUsageCategory, detailedUsageCategory].filter(Boolean).join("・") || "すべて";
}

export function UsageSearchModal({ onSelect, onClose, initialFilters = {}, order }: UsageSearchModalProps) {
  const [name, setName] = useState("");
  // 絞り込みに使う用法名。変換中の読みは用法名に当たらないので、確定した文字だけを使う。
  const [term, setTerm] = useState("");
  const [count, setCount] = useState(USAGE_COUNT_OPTIONS[0]);
  const [route, setRoute] = useState(initialFilters);
  const categories = useMedicineUsageCategories();
  const usages = useMedicineUsages(route);

  const lines = order?.medicines;
  const medicines = useMemo(
    () => lines?.flatMap(({ medicine, promised }) => (medicine && !promised ? [medicine] : [])) ?? NO_MEDICINES,
    [lines],
  );
  const history = usePatientUsages(order?.patient ?? NO_PATIENT, medicines);
  const patientUsageOf = useMemo(
    () => new Map(history.usages.map((usage) => [usage.usageCode, usage])),
    [history.usages],
  );

  // 患者の用法がそろうまで一覧を出さない(選ぼうとした行が、後から並び替わって動かないように)。
  const ready = Boolean(usages.data) && !history.isLoading;
  const candidates = useMemo(
    () => patientUsagesFirst(usageCandidates(usages.data ?? NO_USAGES), history.usages),
    [usages.data, history.usages],
  );
  const matched = useMemo(() => {
    const matches = usageMatcher(term);
    return candidates.filter((candidate) => count.test(candidate) && matches(candidate));
  }, [candidates, count, term]);
  // 時点の列は、並べた投与方法に時点を持つ用法があるときだけ置く(絞り込みでは変えない)。
  const showsSlots = useMemo(() => candidates.some((candidate) => candidate.slots), [candidates]);
  const { clearActive, tableId, tableWrapProps, inputProps, rowProps } = usePickTableKeys({
    items: ready ? matched : undefined,
    settled: ready,
    onSelect: ({ usage }) => onSelect(usage),
  });

  const routes: MedicineUsageFilters[] = categories.data
    ? [
        {},
        ...categories.data.flatMap(({ basic_usage_category, detailed_usage_categories }) => [
          { basicUsageCategory: basic_usage_category },
          ...detailed_usage_categories.map((detailed) => ({
            basicUsageCategory: basic_usage_category,
            detailedUsageCategory: detailed,
          })),
        ]),
      ]
    : [route];

  function applyTerm(value: string) {
    setTerm(value);
    clearActive();
  }

  function handleNameChange(value: string, composing: boolean) {
    setName(value);
    if (!composing) applyTerm(value);
  }

  function handleRouteChange(label: string) {
    setRoute(routes.find((option) => routeLabel(option) === label) ?? {});
    clearActive();
  }

  return (
    <Modal title="用法を選択" onClose={onClose} className="modal--usage-search modal--fixed-height">
      <div className="master-search__mode">
        <span className="master-search__mode-legend">回数</span>
        <div className="master-search__mode-options">
          {USAGE_COUNT_OPTIONS.map((option) => (
            <label key={option.label} className="master-search__mode-option">
              <input
                type="radio"
                name="usage-count"
                checked={count === option}
                onChange={() => {
                  setCount(option);
                  clearActive();
                }}
              />
              {option.label}
            </label>
          ))}
        </div>
      </div>
      <div className="master-search__form usage-search__form">
        <label>
          用法名
          <input
            {...inputProps}
            type="text"
            value={name}
            onChange={(e) => handleNameChange(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
            onCompositionEnd={(e) => applyTerm(e.currentTarget.value)}
          />
        </label>
        <label>
          投与方法
          <select value={routeLabel(route)} onChange={(e) => handleRouteChange(e.target.value)}>
            {routes.map((option) => (
              <option key={routeLabel(option)}>{routeLabel(option)}</option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBanner error={usages.error ?? categories.error ?? history.error} />
      <TruncatedNotice show={history.truncated}>
        処方が多いため、古い処方の用法は印に入っていません。
      </TruncatedNotice>
      <div {...tableWrapProps} className="master-search__table-wrap">
        <table id={tableId} className="master-search__table usage-search__table">
          <thead>
            <tr>
              <th>用法名</th>
              {showsSlots &&
                USAGE_SLOTS.map(({ label }) => (
                  <th key={label} className="usage-search__slot">
                    {label}
                  </th>
                ))}
            </tr>
          </thead>
          <tbody>
            {ready &&
              matched.map((candidate, index) => (
                <tr key={candidate.usage.usage_code} {...rowProps(index)}>
                  <td>
                    <div className="usage-search__name">
                      <UsageName name={candidate.usage.usage_name} />
                      <CommentMark usageCode={candidate.usage.usage_code} />
                      <PatientUsageMarks usage={patientUsageOf.get(candidate.usage.usage_code)} />
                    </div>
                  </td>
                  {showsSlots && <SlotCells candidate={candidate} />}
                </tr>
              ))}
            {ready && matched.length === 0 && (
              <tr>
                <td colSpan={1 + (showsSlots ? USAGE_SLOTS.length : 0)} className="master-search__empty">
                  該当する用法がありません
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

/** 注射の用法名は末尾の「／場所・投与者」だけが違うものが並ぶので、収まらないときはその手前を省略する。 */
function UsageName({ name }: { name: string }) {
  const at = name.lastIndexOf("／");
  return (
    <span className="usage-search__name-text" title={name}>
      <span className="usage-search__name-head">{at < 0 ? name : name.slice(0, at)}</span>
      {at >= 0 && <span className="usage-search__name-tail">{name.slice(at)}</span>}
    </span>
  );
}

function CommentMark({ usageCode }: { usageCode: string }) {
  const subject = usageCommentSubject(usageCode);
  if (!subject) return null;
  return (
    <span className="medicine-caution medicine-caution--notice" title={`${subject}の補足が必要`}>
      要補足
    </span>
  );
}

function PatientUsageMarks({ usage }: { usage: PatientUsage | undefined }) {
  if (!usage) return null;
  const { previousDate, activeMedicines } = usage;
  return (
    <>
      {previousDate && (
        <span className="medicine-caution usage-mark" title={`この薬の前回の処方: ${previousDate}`}>
          前回の用法
        </span>
      )}
      {activeMedicines.length > 0 && (
        <span className="medicine-caution usage-mark" title={activeMedicines.join("\n")}>
          投与中 {activeMedicines.length}剤
        </span>
      )}
    </>
  );
}

function SlotCells({ candidate: { slots, timing } }: { candidate: UsageCandidate }) {
  if (!slots) {
    return (
      <td colSpan={USAGE_SLOTS.length} className="usage-search__slot">
        {timing}
      </td>
    );
  }
  return USAGE_SLOTS.map(({ label }) => (
    <td key={label} className="usage-search__slot">
      {slots[label] && <span className="usage-search__slot-mark">{slots[label]}</span>}
    </td>
  ));
}
