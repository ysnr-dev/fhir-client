import { useId, useState, type ReactNode } from "react";
import { useAtcClassOptions, useMedicineTypeOptions } from "../api/masterQueries";
import { ruleCodeKind } from "../fhir/ingredientIndex";

// 薬を成分・薬効分類・ATC 分類のいずれかで指す入力欄(docs/drug-check-master-design.md §3)。
// コードは成分マスタの成分(`I` + 成分の ID)、YJ コードの先頭 4〜7 桁、ATC 分類の 2〜4 階層目。

/** 成分で指すか、薬効分類(4 桁)で指すか、ATC 分類(薬理の群)で指すか。 */
type CodeLevel = "ingredient" | "yakko" | "atc";

function codeLevelOf(code: string): CodeLevel {
  if (/^\d{4}$/.test(code)) return "yakko";
  return code && ruleCodeKind(code) === "atc" ? "atc" : "ingredient";
}

/**
 * 医薬品の指定。成分なら医薬品検索から選び(名称は手で直せる)、薬効分類なら
 * 薬効分類の一覧から直接選ぶ(成分を選んだ結果は `useIngredientPicker` で作る)。薬剤チェックの規則と薬剤群の構成が使う。
 */
export function DrugCodeField({
  label,
  hideLabel = false,
  code,
  name,
  onChange,
  onPick,
  children,
}: {
  label: string;
  /** 並びの 1 行として置くとき。ラベルは入力欄の aria-label にだけ使う。 */
  hideLabel?: boolean;
  code: string;
  name: string;
  onChange: (code: string, name: string) => void;
  /** 成分を医薬品検索から選ぶ。 */
  onPick: () => void;
  /** 行の末尾に置くもの(行の削除ボタンなど)。 */
  children?: ReactNode;
}) {
  const [level, setLevel] = useState<CodeLevel>(codeLevelOf(code));

  function changeLevel(next: CodeLevel) {
    setLevel(next);
    onChange("", "");
  }

  return (
    <div className="drug-check__drug">
      {!hideLabel && <span>{label}</span>}
      <select
        value={level}
        onChange={(e) => changeLevel(e.target.value as CodeLevel)}
        aria-label={`${label}の指定方法`}
      >
        <option value="ingredient">成分</option>
        <option value="yakko">薬効分類</option>
        <option value="atc">ATC分類</option>
      </select>
      {level === "atc" ? (
        <AtcInput label={label} code={code} name={name} onChange={onChange} />
      ) : level === "ingredient" ? (
        <>
          <input
            type="text"
            className="drug-check__code"
            value={code}
            onChange={(e) => onChange(e.target.value, name)}
            placeholder="コード"
            aria-label={`${label}のコード`}
            required
          />
          <input
            type="text"
            className="drug-check__name"
            value={name}
            onChange={(e) => onChange(code, e.target.value)}
            placeholder="名称"
            aria-label={`${label}の名称`}
            required
          />
          <button type="button" onClick={onPick}>
            医薬品選択
          </button>
        </>
      ) : (
        <YakkoInput label={label} code={code} name={name} onChange={onChange} />
      )}
      {children}
    </div>
  );
}

/**
 * ATC 分類(薬理の群)の選択。候補("C10AA HMG CoA reductase inhibitors（アトルバスタチン・…）")を選ぶか、
 * コードを直接打つと確定する。分類名は英語なので、候補には属する成分の名前を添え、名称は手で直せる。
 */
function AtcInput({
  label,
  code,
  name,
  onChange,
}: {
  label: string;
  code: string;
  name: string;
  onChange: (code: string, name: string) => void;
}) {
  const options = useAtcClassOptions();
  const listId = useId();
  const [text, setText] = useState(code);

  function handleChange(value: string) {
    setText(value);
    const typed = value.trim().toUpperCase();
    const matched = options.find((o) => o.text === value) ?? options.find((o) => o.code === typed);
    if (matched) {
      onChange(matched.code, matched.code === code && name ? name : matched.name);
      setText(matched.code);
    } else {
      onChange("", "");
    }
  }

  return (
    <>
      <input
        type="text"
        className="drug-check__code"
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        list={listId}
        placeholder="分類"
        aria-label={`${label}のATC分類`}
        required
      />
      <datalist id={listId}>
        {options.map((option) => (
          <option key={option.code} value={option.text} />
        ))}
      </datalist>
      <input
        type="text"
        className="drug-check__name"
        value={name}
        onChange={(e) => onChange(code, e.target.value)}
        placeholder="名称"
        aria-label={`${label}の名称`}
        required
      />
    </>
  );
}

/** 薬効分類の選択。候補("2171 冠血管拡張剤")を選ぶか、4 桁の番号を直接打つと確定する。 */
function YakkoInput({
  label,
  code,
  name,
  onChange,
}: {
  label: string;
  code: string;
  name: string;
  onChange: (code: string, name: string) => void;
}) {
  const options = useMedicineTypeOptions(true);
  const listId = useId();
  const [text, setText] = useState(code ? `${code} ${name}` : "");

  function handleChange(value: string) {
    setText(value);
    const matched =
      options.data?.find((t) => `${t.code} ${t.name ?? ""}` === value) ??
      (/^\d{4}$/.test(value) ? options.data?.find((t) => t.code === value) : undefined);
    if (matched) {
      onChange(matched.code, matched.name ?? matched.code);
      setText(`${matched.code} ${matched.name ?? ""}`);
    } else {
      onChange("", "");
    }
  }

  return (
    <>
      <input
        type="text"
        className="drug-check__name"
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        list={listId}
        placeholder="薬効名・番号"
        aria-label={`${label}の薬効分類`}
        required
      />
      <datalist id={listId}>
        {options.data?.map((type) => (
          <option key={type.id} value={`${type.code} ${type.name ?? ""}`} />
        ))}
      </datalist>
    </>
  );
}
