import { useId, useState, type ReactNode } from "react";
import { focusField, useFocusAfterRender } from "../hooks/useFocusAfterRender";
import { RowMenu } from "./RowMenu";
import { SlidersIcon } from "./icons/SlidersIcon";
import { TrashIcon } from "./icons/TrashIcon";

/**
 * オーダーの共通の枠(「処方共通」「依頼共通」など)に置く任意のコメント欄と、枠の右上のメニュー。
 * 欄は値があれば初めから開き、無ければメニューから開く。
 * 開いているときにメニューから選ぶと、欄にカーソルを移す。共通の枠の `<fieldset>` の直下に置く。
 */
export function OrderCommonComment({
  section,
  label,
  value,
  onChange,
  placeholder,
  children,
}: {
  /** 枠の見出し。メニューのボタンの名前(「処方共通の操作」)に使う。 */
  section: string;
  /** コメント欄の項目名。 */
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** メニューに並べるほかの操作。 */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(value));
  const inputId = useId();
  const focusAfterRender = useFocusAfterRender();

  function openField() {
    if (open) {
      focusField(inputId);
      return;
    }
    setOpen(true);
    focusAfterRender(inputId);
  }

  return (
    <>
      {open && (
        <div className="prescription-form__comment-field">
          <label>
            {label}
            <input
              type="text"
              id={inputId}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
            />
          </label>
          <button
            type="button"
            className="rp-card__icon-button"
            title={`${label}を削除`}
            aria-label={`${label}を削除`}
            onClick={() => {
              setOpen(false);
              onChange("");
            }}
          >
            <TrashIcon />
          </button>
        </div>
      )}
      <div className="order-common-menu">
        <RowMenu label={`${section}の操作`} icon={<SlidersIcon />} escapesClipping>
          <button type="button" className="row-menu__item" onClick={openField}>
            {label}
          </button>
          {children}
        </RowMenu>
      </div>
    </>
  );
}
