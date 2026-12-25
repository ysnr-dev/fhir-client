import { useMemo } from "react";
import type { Medicine } from "../api/masterClient";
import { useMedicineAttributeLookup } from "../api/masterQueries";
import { useMedicationWarnings } from "./MedicineWarnings";

// 医薬品を選ぶモーダルの候補の行に出す印(アレルギー・投与中・採用中止・使える期限)。
// 判定は、選んだ後に行の下へ出す警告(useMedicationWarnings)と同じものを使う。

/** 候補を照合する相手。オーダーのフォームが警告を出すときと同じ条件を渡す。 */
export type MedicineCandidateCheck = Omit<Parameters<typeof useMedicationWarnings>[0], "rps" | "candidates">;

export interface MedicineCandidateMark {
  label: string;
  /** 印に重ねたときに出す説明。 */
  title: string;
  strong: boolean;
}

const NO_CHECK: MedicineCandidateCheck = { patientId: "", startDate: "" };
const EMPTY: Medicine[] = [];
const NO_MARKS: ReadonlyMap<string, MedicineCandidateMark[]> = new Map();

/** 候補ごとの印(医薬品コード → 印)。check を渡さなければ何も出さない。medicines は描画をまたいで同じ配列を渡す。 */
export function useMedicineCandidateMarks(
  medicines: Medicine[],
  check: MedicineCandidateCheck | undefined,
): ReadonlyMap<string, MedicineCandidateMark[]> {
  const checked = check ? medicines : EMPTY;
  const rps = useMemo(() => checked.map((medicine) => ({ medicines: [{ medicine }] })), [checked]);
  const warnings = useMedicationWarnings({ ...(check ?? NO_CHECK), rps, candidates: true });
  const attributes = useMedicineAttributeLookup(checked.map((medicine) => medicine.medicine_code));
  const startDate = check?.startDate ?? "";

  return useMemo(() => {
    if (checked.length === 0) return NO_MARKS;
    return new Map(
      checked.map((medicine, index) => {
        const marks = new Map<string, MedicineCandidateMark>();
        for (const { mark, text, detail, high } of warnings[index]?.[0] ?? []) {
          if (!mark) continue;
          const title = detail ? `${text}(${detail})` : text;
          const same = marks.get(mark);
          marks.set(mark, {
            label: mark,
            title: same ? `${same.title}\n${title}` : title,
            strong: high || Boolean(same?.strong),
          });
        }
        const lastDay = attributes.get(medicine.medicine_code)?.last_available_on;
        if (lastDay) {
          marks.set("expiry", {
            label: `${lastDay}まで`,
            title: "廃止・経過措置の期限",
            strong: Boolean(startDate) && lastDay < startDate,
          });
        }
        return [medicine.medicine_code, [...marks.values()]];
      }),
    );
  }, [checked, warnings, attributes, startDate]);
}

export function MedicineCandidateMarks({ marks }: { marks: MedicineCandidateMark[] | undefined }) {
  return marks?.map((mark) => (
    <span
      key={mark.label}
      className={`medicine-caution medicine-caution--${mark.strong ? "strong" : "notice"}`}
      title={mark.title}
    >
      {mark.label}
    </span>
  ));
}
