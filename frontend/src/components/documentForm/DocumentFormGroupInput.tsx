import { useId } from "react";
import { HelpTip } from "../HelpTip";

/** チェックのグループの名前。付けてある名前を候補に出す。 */
export function DocumentFormGroupInput({
  value,
  names,
  onChange,
}: {
  value: string;
  names: string[];
  onChange: (group: string | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="document-form-props__field">
      <span className="document-form-props__caption">
        <label htmlFor={id}>グループ</label>
        <HelpTip text="同じ名前のグループでは 1 つだけチェックできます。" />
      </span>
      <input
        id={id}
        type="text"
        list={`${id}-names`}
        maxLength={100}
        value={value}
        onChange={(e) => onChange(e.target.value || undefined)}
      />
      <datalist id={`${id}-names`}>
        {names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </div>
  );
}
