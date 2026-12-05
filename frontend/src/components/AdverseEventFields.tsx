import { useState } from "react";
import type { AdverseEventFormValues } from "../fhir/adverseEventHelpers";
import { CTCAE_GRADE_OPTIONS } from "../fhir/regimenHelpers";
import { CtcaeTermSearchModal } from "./CtcaeTermSearchModal";

// 有害事象の入力欄(CTCAE 用語 + Grade + 発現日 / 回復日 + 対処)。治療の記録のモーダルと、
// カルテ右ペインの登録で同じものを使う。

interface AdverseEventFieldsProps {
  values: AdverseEventFormValues;
  onChange: <K extends keyof AdverseEventFormValues>(key: K, value: AdverseEventFormValues[K]) => void;
  /** 用語の候補(レジメンマスタの「想定される副作用」など)。 */
  candidates?: string[];
}

const NO_CANDIDATES: string[] = [];

export function AdverseEventFields({ values, onChange, candidates = NO_CANDIDATES }: AdverseEventFieldsProps) {
  const [picking, setPicking] = useState(false);

  return (
    <>
      <div className="lab-order-item__fields">
        <label className="regimen-apply__reason">
          用語(CTCAE)
          <span className="regimen-adverse__term-row">
            <input
              type="text"
              list="adverse-event-terms"
              value={values.term}
              onChange={(e) => onChange("term", e.target.value)}
            />
            {/* マスタから選ぶと Grade の定義を読みながら決められる。マスタを取り込んで
                いない施設でも入力できるよう、自由入力と治療ごとの候補は残す。 */}
            <button type="button" className="rp-card__compact-button" onClick={() => setPicking(true)}>
              CTCAE から選択
            </button>
          </span>
          <datalist id="adverse-event-terms">
            {candidates.map((term) => (
              <option key={term} value={term} />
            ))}
          </datalist>
        </label>
        <label>
          Grade
          <select value={values.grade} onChange={(e) => onChange("grade", e.target.value)}>
            {CTCAE_GRADE_OPTIONS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label>
          発現日
          <input type="date" value={values.onset} onChange={(e) => onChange("onset", e.target.value)} />
        </label>
        <label>
          回復日
          <input type="date" value={values.resolved} onChange={(e) => onChange("resolved", e.target.value)} />
        </label>
        <label className="regimen-apply__reason">
          対処・経過
          <input type="text" value={values.note} onChange={(e) => onChange("note", e.target.value)} />
        </label>
      </div>

      {picking && (
        <CtcaeTermSearchModal
          onSelect={(term) => {
            onChange("term", term.term_ja);
            setPicking(false);
          }}
          onSelectGrade={(term, grade) => {
            onChange("term", term.term_ja);
            onChange("grade", String(grade));
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}
