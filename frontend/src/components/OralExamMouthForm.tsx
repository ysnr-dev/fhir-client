import { useState } from "react";
import {
  MOUTH_SECTIONS,
  newMouthRecord,
  type MouthRecord,
  type OralExamCodeBook,
} from "../fhir/oralExamHelpers";
import { ToothIcon } from "./icons/ToothIcon";
import { TrashIcon } from "./icons/TrashIcon";
import { OralExamItemField } from "./OralExamItemField";
import { ToothNotation } from "./ToothNotation";
import { ToothPicker } from "./ToothPicker";

/** 歯を選んでいる口腔全体の項目(どの行のどの項目か)。 */
interface MouthPick {
  key: string;
  item: string;
}

interface OralExamMouthFormProps {
  book: OralExamCodeBook | undefined;
  mouth: MouthRecord[];
  onChange: (mouth: MouthRecord[]) => void;
  showDeciduous: boolean;
}

/**
 * 口腔全体(口腔内装置等・矯正関係・その他の疾病及び異常・所見)。区分ごとに行を足せる
 * (矯正装置が 2 つなら矯正関係を 2 行)。
 */
export function OralExamMouthForm({ book, mouth, onChange, showDeciduous }: OralExamMouthFormProps) {
  const [picking, setPicking] = useState<MouthPick | null>(null);

  function replace(key: string, next: MouthRecord) {
    onChange(mouth.map((m) => (m.key === key ? next : m)));
  }

  return (
    <div className="oral-exam__mouth">
      {MOUTH_SECTIONS.map((section) => {
        const entries = mouth.filter((m) => m.record === section.record);
        return (
          <fieldset key={section.record} className="oral-exam__section">
            <legend>{section.label}</legend>
            {entries.map((entry, index) => (
              <div key={entry.key} className={entries.length > 1 ? "oral-exam__mouth-entry" : undefined}>
                {entries.length > 1 && (
                  <div className="oral-exam__content-head">
                    <span>{index + 1}</span>
                    <button
                      type="button"
                      className="rp-card__icon-button"
                      title={`${section.label}を削除`}
                      aria-label={`${section.label}を削除`}
                      onClick={() => onChange(mouth.filter((m) => m.key !== entry.key))}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                )}
                <MouthEntryFields
                  book={book}
                  section={section}
                  entry={entry}
                  onChange={(next) => replace(entry.key, next)}
                  picking={picking}
                  onPick={setPicking}
                  showDeciduous={showDeciduous}
                />
              </div>
            ))}
            <div className="oral-exam__subhead">
              <button
                type="button"
                className="rp-card__compact-button"
                onClick={() => onChange([...mouth, newMouthRecord(section.record)])}
              >
                追加
              </button>
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

function MouthEntryFields({
  book,
  section,
  entry,
  onChange,
  picking,
  onPick,
  showDeciduous,
}: {
  book: OralExamCodeBook | undefined;
  section: (typeof MOUTH_SECTIONS)[number];
  entry: MouthRecord;
  onChange: (entry: MouthRecord) => void;
  picking: MouthPick | null;
  onPick: (pick: MouthPick | null) => void;
  showDeciduous: boolean;
}) {
  function setValue(item: string, code: string) {
    const values = { ...entry.values };
    if (code) values[item] = code;
    else delete values[item];
    onChange({ ...entry, values });
  }

  return (
    <div className="oral-exam__fields">
      {section.items.map((def) => {
        if (def.teeth) {
          const active = picking?.key === entry.key && picking.item === def.item;
          return (
            <div key={def.item} className="oral-exam__field oral-exam__field--wide">
              <span>{def.label}</span>
              <div className="oral-exam__teeth-pick">
                <button
                  type="button"
                  className={`rp-card__compact-button oral-exam__teeth-button${active ? " is-active" : ""}`}
                  title="歯式を選ぶ"
                  aria-pressed={active}
                  onClick={() => onPick(active ? null : { key: entry.key, item: def.item })}
                >
                  <ToothIcon />
                  歯式
                </button>
                <ToothNotation codes={entry.teeth[def.item] ?? []} />
              </div>
              {active && (
                <ToothPicker
                  selected={entry.teeth[def.item] ?? []}
                  onChange={(toothCodes) => onChange({ ...entry, teeth: { ...entry.teeth, [def.item]: toothCodes } })}
                  showDeciduous={showDeciduous}
                />
              )}
            </div>
          );
        }
        if (def.text) {
          return (
            <label key={def.item} className="oral-exam__field oral-exam__field--wide">
              {def.label}
              <input
                type="text"
                value={entry.texts[def.item] ?? ""}
                onChange={(e) => onChange({ ...entry, texts: { ...entry.texts, [def.item]: e.target.value } })}
              />
            </label>
          );
        }
        return (
          <OralExamItemField
            key={def.item}
            book={book}
            item={def.item}
            label={def.label}
            value={entry.values[def.item] ?? ""}
            onChange={(code) => setValue(def.item, code)}
          />
        );
      })}
    </div>
  );
}
