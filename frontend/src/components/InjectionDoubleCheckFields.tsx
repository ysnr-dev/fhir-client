import type { DoubleCheckDraft } from "../fhir/injectionDoubleCheckHelpers";
import { DrugCodeField } from "./DrugCodeField";
import { HelpTip } from "./HelpTip";
import { RemoveRowButton } from "./RemoveRowButton";

/** 施設設定「注射のダブルチェック」。医薬品検索は設定のフォームの外に置くので、開く行を onPick で返す。 */
export function InjectionDoubleCheckFields({
  draft,
  onChange,
  onPick,
}: {
  draft: DoubleCheckDraft;
  onChange: (draft: DoubleCheckDraft) => void;
  onPick: (key: string) => void;
}) {
  const { medicines } = draft;
  return (
    <div className="facility-settings__schedule-body">
      <label className="connection-settings-form__checkbox">
        <input
          type="checkbox"
          checked={draft.high_risk}
          onChange={(e) => onChange({ ...draft, high_risk: e.target.checked })}
        />
        ハイリスク薬すべて
        <HelpTip text="医薬品名の横に「ハイリスク」の印が出る薬(抗がん剤・インスリン・カリウム製剤など)です。" />
      </label>
      <div className="lab-order-item__fields injection-double-check__medicines">
        {medicines.map((row, index) => (
          <DrugCodeField
            key={row.key}
            label={`医薬品${index + 1}`}
            hideLabel
            code={row.code}
            name={row.name}
            onChange={(code, name) =>
              onChange({ ...draft, medicines: medicines.map((m) => (m.key === row.key ? { ...m, code, name } : m)) })
            }
            onPick={() => onPick(row.key)}
            allowGroup
          >
            <RemoveRowButton
              title={`医薬品${index + 1}を削除`}
              onClick={() => onChange({ ...draft, medicines: medicines.filter((m) => m.key !== row.key) })}
            />
          </DrugCodeField>
        ))}
      </div>
      <button
        type="button"
        className="rp-card__compact-button"
        onClick={() =>
          onChange({ ...draft, medicines: [...medicines, { key: crypto.randomUUID(), code: "", name: "" }] })
        }
      >
        医薬品追加
      </button>
    </div>
  );
}
