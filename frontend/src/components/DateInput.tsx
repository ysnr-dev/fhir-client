import { useState, type ComponentProps } from "react";

type Props = Omit<ComponentProps<"input">, "type" | "value"> & {
  type: "date" | "month";
  value: string;
};

/**
 * 空にすると既定値(今日など)に戻る日付欄。基準日や集計期間のように、必ず値を持つ条件に使う。
 *
 * ブラウザは日付が揃うまで空の値を通知する(「08」の「0」を打った時点など)。それを親に渡すと
 * 既定値が書き戻され、打ちかけの年月が消える。打ちかけの値はこの欄だけで持ち、onChange は
 * 日付が揃ったときと、本当に空にされたときだけ呼ぶ。揃わないまま欄を離れたら元の値に戻る。
 */
export function DateInput({ value, onChange, onBlur, ...props }: Props) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <input
      {...props}
      value={draft ?? value}
      onChange={(e) => {
        const cleared = e.target.value === "" && !e.target.validity.badInput;
        setDraft(cleared ? null : e.target.value);
        // 年は 1 桁打つごとに 0002 年・0020 年として届くので、4 桁になるまでは揃っていない扱い。
        if (cleared || /^[1-9]/.test(e.target.value)) onChange?.(e);
      }}
      onBlur={(e) => {
        setDraft(null);
        onBlur?.(e);
      }}
    />
  );
}
