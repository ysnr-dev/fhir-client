import { useState, type Dispatch, type SetStateAction } from "react";
import type { Medicine } from "../api/masterClient";
import { useMedicineSubstitutes } from "../api/masterQueries";
import {
  applyMedicineSubstitutes,
  substitutableCodes,
  type SubstitutableForm,
} from "../fhir/medicineSubstitutionHelpers";

/**
 * 開いたフォームの、投与開始日に使えない薬を代替薬に置き換える(docs/lot-number-design.md §1.5)。
 * 開いたときの行を 1 度だけ置き換え、その後に選んだ薬は動かさない。処方・注射の DO とセットの展開で使う。
 */
export function useSubstituteOnOpen<T extends SubstitutableForm>(args: {
  /** 置き換えるフォームか(DO・セットの展開)。 */
  enabled: boolean;
  values: T;
  setValues: Dispatch<SetStateAction<T>>;
  /** 投与開始日(注射日)。 */
  startDate: string;
  /** 院内で調剤するオーダーか(真なら採用中止日も見る)。 */
  internal: boolean;
  /** 代替薬を行に入れる前の加工。 */
  prepare?: (medicine: Medicine) => Medicine;
}) {
  const { enabled, values, setValues, startDate, internal, prepare } = args;
  const [pending, setPending] = useState(() => enabled && substitutableCodes(values).length > 0);
  const substitutes = useMedicineSubstitutes(pending ? substitutableCodes(values) : [], startDate, internal, pending);
  if (pending && substitutes.data) {
    const found = substitutes.data;
    setPending(false);
    if (found.size > 0) setValues((current) => applyMedicineSubstitutes(current, found, prepare));
  }
}
