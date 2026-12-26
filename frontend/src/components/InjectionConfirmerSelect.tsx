import { usePractitionerOptions } from "../api/queries";
import { practitionerDisplayName } from "../fhir/practitionerHelpers";

/** ダブルチェックの確認者。実施者は選べない。 */
export function InjectionConfirmerSelect({
  value,
  performerId,
  onChange,
}: {
  value: string;
  performerId: string;
  onChange: (id: string, name: string) => void;
}) {
  const { practitioners, isError } = usePractitionerOptions();
  return (
    <label>
      確認者 *
      <select
        value={value}
        onChange={(e) => {
          const found = practitioners.find((p) => p.id === e.target.value);
          onChange(found?.id ?? "", found ? practitionerDisplayName(found) : "");
        }}
      >
        <option value="">{isError ? "読み込めませんでした" : "選択してください"}</option>
        {practitioners
          .filter((p) => p.id !== performerId)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {practitionerDisplayName(p)}
            </option>
          ))}
      </select>
    </label>
  );
}
