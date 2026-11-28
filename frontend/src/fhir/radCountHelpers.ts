import { departmentOf } from "./orderHeader";
import { entryModalityName, orderEntries, radOrderItems } from "./radOrderHelpers";
import { isContrastExam } from "./radSafetyHelpers";
import { radTaskStatus, type RadTaskStatus } from "./radTaskHelpers";
import { careSettingOf, orderDay, type CareSetting } from "./shared";

// 放射線検査の件数集計(docs/rad-result-design.md §8.5)。撮影日が期間に入るオーダーを、
// 撮影 1 件(GP。単独で選んだ撮影項目 1 つ、セットは親で 1 件)に開いて数える。

/** 集計のもとになるオーダー 1 件ぶん。 */
export interface RadCountSource {
  order: fhir4.ServiceRequest;
  itemRequests: fhir4.ServiceRequest[];
  task?: fhir4.Task;
}

/** 撮影 1 件。 */
export interface RadExamCount {
  orderId: string;
  /** 撮影日。 */
  day: string;
  status: RadTaskStatus;
  modalityCode: string;
  modalityName: string;
  itemCode: string;
  itemName: string;
  /** 撮影内容の表示(種別 | 項目名)。 */
  itemLabel: string;
  setting: CareSetting | "";
  departmentId: string;
  departmentName: string;
  urgent: boolean;
  contrast: boolean;
}

export function radExamCounts(sources: RadCountSource[]): RadExamCount[] {
  const exams = sources.flatMap(({ order, itemRequests, task }) => {
    const department = departmentOf(order);
    const base = {
      orderId: order.id ?? "",
      day: orderDay(order),
      status: radTaskStatus(task),
      setting: careSettingOf(order),
      departmentId: department.departmentId,
      departmentName: department.departmentName,
      urgent: order.priority === "urgent",
    };
    return orderEntries(radOrderItems(order, itemRequests)).map((entry): RadExamCount => {
      // セットは自身に種別・JJ1017 を持たないので、構成する撮影から採る。
      const shots = entry.members.length > 0 ? entry.members : [entry.item];
      return {
        ...base,
        modalityCode: entry.item.modalityCode || shots[0].modalityCode,
        modalityName: entryModalityName(entry),
        itemCode: entry.item.code,
        itemName: entry.item.name,
        itemLabel: "",
        contrast: shots.some(isContrastExam),
      };
    });
  });

  // 種別の表示名を持たないオーダーがあるので、同じコードの名前を期間の中から補う
  // (補えなければコードのまま出す)。同じ撮影項目が別の行に割れないよう、見出しも組み直す。
  const modalityNames = new Map<string, string>();
  for (const exam of exams) {
    if (exam.modalityCode && exam.modalityName) modalityNames.set(exam.modalityCode, exam.modalityName);
  }
  return exams.map((exam) => {
    const modalityName = modalityNames.get(exam.modalityCode) ?? exam.modalityCode;
    return { ...exam, modalityName, itemLabel: [modalityName, exam.itemName].filter(Boolean).join(" | ") };
  });
}

/** 撮影日を過ぎても依頼済・受付済のままの撮影か。 */
export function isRadExamOverdue(exam: RadExamCount, todayDay: string): boolean {
  return (exam.status === "requested" || exam.status === "accepted") && exam.day < todayDay;
}

/** 集計表の 1 行。 */
export interface RadCountRow {
  key: string;
  label: string;
  outpatient: number;
  inpatient: number;
  total: number;
  urgent: number;
  contrast: number;
}

function emptyRow(key: string, label: string): RadCountRow {
  return { key, label, outpatient: 0, inpatient: 0, total: 0, urgent: 0, contrast: 0 };
}

function addTo(row: RadCountRow, exam: RadExamCount) {
  row.total += 1;
  if (exam.setting === "outpatient") row.outpatient += 1;
  if (exam.setting === "inpatient") row.inpatient += 1;
  if (exam.urgent) row.urgent += 1;
  if (exam.contrast) row.contrast += 1;
}

/** 軸の値が無い撮影をまとめる行のキー。 */
const UNSET_KEY = "";

/** 撮影を軸(種別・依頼科など)ごとに数える。行は軸のキーの順で、未設定は末尾。 */
export function radCountRows(
  exams: RadExamCount[],
  axis: (exam: RadExamCount) => { key: string; label: string },
): RadCountRow[] {
  const rows = new Map<string, RadCountRow>();
  for (const exam of exams) {
    const { key, label } = axis(exam);
    let row = rows.get(key);
    if (!row) {
      row = emptyRow(key, label);
      rows.set(key, row);
    }
    addTo(row, exam);
  }
  return [...rows.values()].sort((a, b) => {
    if (a.key === UNSET_KEY || b.key === UNSET_KEY) return a.key === UNSET_KEY ? (b.key === UNSET_KEY ? 0 : 1) : -1;
    return a.key.localeCompare(b.key, "ja");
  });
}

export function radCountTotal(exams: RadExamCount[]): RadCountRow {
  const total = emptyRow("total", "合計");
  for (const exam of exams) addTo(total, exam);
  return total;
}

const UNSET = "(未設定)";

/** 集計の軸。 */
export const RAD_COUNT_AXES = {
  modality: (exam: RadExamCount) => ({
    key: exam.modalityCode || UNSET_KEY,
    label: exam.modalityName || UNSET,
  }),
  department: (exam: RadExamCount) => ({
    key: exam.departmentName || UNSET_KEY,
    label: exam.departmentName || UNSET,
  }),
  month: (exam: RadExamCount) => ({ key: exam.day.slice(0, 7), label: exam.day.slice(0, 7) }),
  item: (exam: RadExamCount) => ({
    key: `${exam.modalityCode || "~"}|${exam.itemCode}`,
    label: exam.itemLabel,
  }),
} as const;
