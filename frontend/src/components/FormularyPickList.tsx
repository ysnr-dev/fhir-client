import { useMemo } from "react";
import type { FormularyEntry, FormularyGroup, Medicine } from "../api/masterClient";
import { useFormularyGroups } from "../api/masterQueries";
import { dosageFormLabel } from "../fhir/medicineHelpers";
import { medicineNameMatcher } from "../lib/medicineNameMatch";
import { ErrorBanner } from "./ErrorBanner";
import {
  MedicineCandidateMarks,
  useMedicineCandidateMarks,
  type MedicineCandidateCheck,
  type MedicineCandidateMark,
} from "./MedicineCandidateMarks";

// 院内フォーミュラリから選ぶモード(docs/formulary-design.md)。医薬品の検索モーダルに足す。
// 薬効群ごとに見出しを置き、その下に推奨順位の順で薬剤を並べる。
// モーダルは全件検索から始まり、フォーミュラリから選びたいときに切り替える。

export interface FormularyPickProps {
  /** 群の剤形での絞り込み(注射オーダーは "4")。指定しなければ全剤形の群。 */
  dosageForm?: string;
}

/**
 * 群名・薬剤名・一般名のどれかにクエリが当たる群だけ残す(群が当たれば薬剤は全部出す)。
 * medicineForm を渡すと、その剤形区分の薬剤だけにする。
 */
function filterGroups(groups: FormularyGroup[], query: string, medicineForm: string): FormularyGroup[] {
  const matches = medicineNameMatcher(query);
  const shown = medicineForm
    ? groups.flatMap((group) => {
        const entries = group.entries.filter((e) => e.medicine_dosage_form === medicineForm);
        return entries.length > 0 ? [{ ...group, entries }] : [];
      })
    : groups;
  return shown.flatMap((group) => {
    if (matches([group.name, group.code])) return [group];
    const entries = group.entries.filter((e) => matches([e.medicine_name, e.generic_name]));
    return entries.length > 0 ? [{ ...group, entries }] : [];
  });
}

/** 照合に渡す医薬品。フォーミュラリの行が持たない列は空にする。 */
function entryMedicine(entry: FormularyEntry): Medicine {
  return {
    id: entry.id,
    medicine_code: entry.medicine_code,
    name: entry.medicine_name ?? "",
    name_kana: null,
    unit_code: null,
    unit_name: entry.medicine_unit_name,
    dosage_form: entry.medicine_dosage_form,
    injection_volume: null,
    yakka_code: null,
    price: null,
    generic_name_description: entry.generic_name,
    abolished_on: null,
    yakko_code: entry.yakko_code,
    yakko_name: entry.yakko_name,
    yj_code: entry.yj_code,
  };
}

export function FormularyPickTable({
  dosageForm,
  medicineForm,
  candidateCheck,
  query,
  onQueryChange,
  onSelect,
  selecting,
}: FormularyPickProps & {
  /** 薬剤の剤形区分での絞り込み。空なら絞らない。 */
  medicineForm: string;
  /** 絞り込みの語。候補を切り替えても残るよう、モーダルが持つ。 */
  query: string;
  onQueryChange: (query: string) => void;
  onSelect: (entry: FormularyEntry) => void;
  /** 選択後に医薬品マスタを引いている間。二重に選ばせない。 */
  selecting?: boolean;
  /** 行に患者のアレルギー・投与中の薬などの印を出す。 */
  candidateCheck?: MedicineCandidateCheck;
}) {
  const groups = useFormularyGroups(dosageForm);
  const medicines = useMemo(
    () => (groups.data ?? []).flatMap((group) => group.entries.filter((e) => e.medicine_name).map(entryMedicine)),
    [groups.data],
  );
  const marks = useMedicineCandidateMarks(medicines, candidateCheck);
  const visible = useMemo(
    () => filterGroups(groups.data ?? [], query, medicineForm),
    [groups.data, query, medicineForm],
  );

  return (
    <>
      <div className="master-search__form">
        <label>
          薬効群・医薬品名
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="群名・薬剤名で絞り込み(かな・全半角の違いは無視)"
          />
        </label>
      </div>
      <ErrorBanner error={groups.error} />
      <div className="master-search__table-wrap">
        <table className="master-search__table formulary-pick">
          <thead>
            <tr>
              <th className="rad-item__compact">順位</th>
              <th>名称</th>
              <th>単位</th>
              <th>剤形</th>
              <th>推奨理由・使い分け</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((group) => (
              <GroupRows key={group.id} group={group} marks={marks} onSelect={onSelect} selecting={selecting} />
            ))}
            {groups.data && visible.length === 0 && (
              <tr>
                <td colSpan={6} className="master-search__empty">
                  {groups.data.length === 0
                    ? "フォーミュラリの登録がありません"
                    : "該当する薬効群・医薬品がありません"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function GroupRows({
  group,
  marks,
  onSelect,
  selecting,
}: {
  group: FormularyGroup;
  marks: ReadonlyMap<string, MedicineCandidateMark[]>;
  onSelect: (entry: FormularyEntry) => void;
  selecting?: boolean;
}) {
  return (
    <>
      <tr className="formulary-pick__group">
        <th colSpan={6}>
          {group.name}
          <span className="lab-order-item__code">{group.code}</span>
          {group.note && <span className="formulary-pick__group-note">{group.note}</span>}
        </th>
      </tr>
      {group.entries.map((entry) => {
        const selectable = !selecting && Boolean(entry.medicine_name);
        return (
          <tr
            key={entry.id}
            className={selectable ? "master-search__row" : undefined}
            onClick={selectable ? () => onSelect(entry) : undefined}
          >
            <td className="rad-item__compact">
              <span className="medicine-caution formulary-mark">第{entry.rank}選択</span>
            </td>
            <td>
              {entry.medicine_name ?? `(マスタに無いコード ${entry.medicine_code})`}
              <MedicineCandidateMarks marks={marks.get(entry.medicine_code)} />
              {entry.generic_name && (
                <span className="lab-order-item__code">{entry.generic_name}</span>
              )}
            </td>
            <td>{entry.medicine_unit_name}</td>
            <td>{dosageFormLabel(entry.medicine_dosage_form)}</td>
            <td className="formulary-pick__note">{entry.note}</td>
            <td className="master-search__actions">
              {entry.yj_code && (
                <a
                  className="master-search__medley-link"
                  href={`https://medley.life/medicines/prescription/${entry.yj_code}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                >
                  DI
                </a>
              )}
            </td>
          </tr>
        );
      })}
      {group.entries.length === 0 && (
        <tr>
          <td colSpan={6} className="master-search__empty">
            この群に薬剤が登録されていません
          </td>
        </tr>
      )}
    </>
  );
}
