import type { Medicine, MedicineSubstitute } from "../api/masterClient";
import { INSULIN_UNIT } from "./insulinScaleHelpers";
import type { MedicineLineValues } from "./prescriptionHelpers";

// 使えなくなった薬(採用中止日を迎えた薬・廃止日を過ぎた薬)の、代替薬への置き換え(docs/lot-number-design.md §1.5)。
// 処方・注射の DO とセットの展開で、開いたフォームの行を薬剤付加情報の代替薬に差し替える。

/** 置き換えの対象になるフォームの値(処方・注射)。 */
export interface SubstitutableForm {
  rps: { medicines: MedicineLineValues[] }[];
}

const REASON_LABEL: Record<MedicineSubstitute["reason"], string> = {
  discontinued: "採用中止",
  abolished: "廃止",
};

/**
 * 置き換えの対象になる行か。一般名の行と約束処方の構成薬は置き換えない。インスリンの行(単位で量を入れる行と
 * スケールを持つ行)も、置き換えると量とスケールの意味が変わるので置き換えない。
 */
function substitutable(line: MedicineLineValues): boolean {
  if (!line.medicine || line.medicine.generic || line.promised) return false;
  return !line.insulinScale && line.medicine.unit_name !== INSULIN_UNIT;
}

/** 代替薬を引く医薬品コード。 */
export function substitutableCodes(values: SubstitutableForm): string[] {
  return values.rps.flatMap((rp) =>
    rp.medicines.flatMap((line) => (substitutable(line) && line.medicine ? [line.medicine.medicine_code] : [])),
  );
}

/** 代替薬に置き換えた行の、いまの医薬品コード。 */
export function substitutedCodes(values: SubstitutableForm): string[] {
  return values.rps.flatMap((rp) =>
    rp.medicines.flatMap((line) =>
      line.substitutedFrom && substitutable(line) && line.medicine ? [line.medicine.medicine_code] : [],
    ),
  );
}

/**
 * 代替薬のある行を置き換える。量は単位が同じときだけ引き継ぎ、違うとき(と力価で入れた行)は空にして入れ直させる。
 * prepare は代替薬を行に入れる前の加工(処方は包装単位を用量の単位の初期値にする)。
 */
export function applyMedicineSubstitutes<T extends SubstitutableForm>(
  values: T,
  substitutes: ReadonlyMap<string, MedicineSubstitute>,
  prepare: (medicine: Medicine) => Medicine = (medicine) => medicine,
): T {
  return {
    ...values,
    rps: values.rps.map((rp) => ({
      ...rp,
      medicines: rp.medicines.map((line) => {
        const substitute = substitutable(line) && line.medicine ? substitutes.get(line.medicine.medicine_code) : undefined;
        if (!substitute || !line.medicine) return line;
        const medicine = prepare(substitute.medicine);
        const sameUnit = !line.potency && medicine.unit_name === line.medicine.unit_name;
        return {
          ...line,
          medicine,
          potency: false,
          dose: sameUnit ? line.dose : "",
          unevenDoses: sameUnit ? line.unevenDoses : null,
          doseBeforeSwitch: undefined,
          // 置き換えた先をさらに置き換えるときも、元の薬の名前を残す。
          substitutedFrom: { name: line.substitutedFrom?.name ?? line.medicine.name, reason: substitute.reason },
        };
      }),
    })),
  };
}

/** 置き換えた行に出す文言(「○○(採用中止)から変更」)。 */
export function substitutedFromLabel(from: NonNullable<MedicineLineValues["substitutedFrom"]>): string {
  return `${from.name}(${REASON_LABEL[from.reason]})から変更`;
}
