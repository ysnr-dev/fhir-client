import type { MedicineSubstitute } from "../api/masterClient";
import { withPackageUnit } from "./doseConversionHelpers";
import type { MedicineLineValues, PrescriptionFormValues } from "./prescriptionHelpers";

// 使えなくなった薬(採用中止日を迎えた薬・廃止日を過ぎた薬)の、代替薬への置き換え(docs/lot-number-design.md §1.5)。
// 処方の DO とセットの展開で、開いたフォームの行を薬剤付加情報の代替薬に差し替える。

const REASON_LABEL: Record<MedicineSubstitute["reason"], string> = {
  discontinued: "採用中止",
  abolished: "廃止",
};

/** 置き換えの対象になる行か。一般名の行と約束処方の構成薬は置き換えない。 */
function substitutable(line: MedicineLineValues): boolean {
  return Boolean(line.medicine) && !line.medicine?.generic && !line.promised;
}

/** 代替薬を引く医薬品コード。 */
export function substitutableCodes(values: PrescriptionFormValues): string[] {
  return values.rps.flatMap((rp) =>
    rp.medicines.flatMap((line) => (substitutable(line) && line.medicine ? [line.medicine.medicine_code] : [])),
  );
}

/**
 * 代替薬のある行を置き換える。量は単位が同じときだけ引き継ぎ、違うとき(と力価で入れた行)は空にして入れ直させる。
 */
export function applyMedicineSubstitutes(
  values: PrescriptionFormValues,
  substitutes: ReadonlyMap<string, MedicineSubstitute>,
): PrescriptionFormValues {
  return {
    ...values,
    rps: values.rps.map((rp) => ({
      ...rp,
      medicines: rp.medicines.map((line) => {
        const substitute = substitutable(line) && line.medicine ? substitutes.get(line.medicine.medicine_code) : undefined;
        if (!substitute || !line.medicine) return line;
        const medicine = withPackageUnit(substitute.medicine);
        const sameUnit = !line.potency && medicine.unit_name === line.medicine.unit_name;
        return {
          ...line,
          medicine,
          potency: false,
          dose: sameUnit ? line.dose : "",
          unevenDoses: sameUnit ? line.unevenDoses : null,
          doseBeforeSwitch: undefined,
          substitutedFrom: { name: line.medicine.name, reason: substitute.reason },
        };
      }),
    })),
  };
}

/** 置き換えた行に出す文言(「○○(採用中止)から変更」)。 */
export function substitutedFromLabel(from: NonNullable<MedicineLineValues["substitutedFrom"]>): string {
  return `${from.name}(${REASON_LABEL[from.reason]})から変更`;
}
