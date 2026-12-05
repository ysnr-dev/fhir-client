import { useState, type Dispatch, type SetStateAction } from "react";
import type { Medicine } from "../api/masterClient";
import { useMedicineSubstitutes } from "../api/masterQueries";
import {
  applyMedicineSubstitutes,
  substitutableCodes,
  substitutedCodes,
  type SubstitutableForm,
} from "../fhir/medicineSubstitutionHelpers";

/**
 * 開いたフォームの、投与開始日に使えない薬を代替薬に置き換える(docs/lot-number-design.md §1.5)。
 * 置き換えるのは開いたときにあった薬(と、その代替薬)の行だけで、その後に選んだ薬は動かさない。
 * 投与開始日か調剤の場所が変わったら、その条件で引き直す。処方・注射の DO とセットの展開で使う。
 * checking は代替薬を引いている間(登録を待たせる)、error は引けなかったときのエラー。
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
}): { checking: boolean; error: unknown } {
  const { enabled, values, setValues, startDate, internal, prepare } = args;
  const [openedCodes] = useState(() => substitutableCodes(values));
  // 置き換えを済ませた条件(投与開始日と調剤の場所)。
  const [checked, setChecked] = useState<string | null>(null);
  const condition = `${startDate}|${internal}`;
  const pending = enabled && openedCodes.length > 0 && Boolean(startDate) && checked !== condition;
  // 置き換えた先の薬も、変わった投与開始日には使えないことがあるので合わせて引く。
  const codes = pending ? [...openedCodes, ...substitutedCodes(values)] : [];
  const substitutes = useMedicineSubstitutes(codes, startDate, internal, pending);
  if (pending && substitutes.data) {
    const found = substitutes.data;
    setChecked(condition);
    if (found.size > 0) setValues((current) => applyMedicineSubstitutes(current, found, prepare));
  }
  return { checking: pending && !substitutes.isError, error: pending ? substitutes.error : null };
}
