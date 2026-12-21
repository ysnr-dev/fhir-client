import { type ReactNode, useState } from "react";
import { useQuestionnaireCategories } from "../api/adminQueries";
import { groupTemplatesByCategory } from "../fhir/questionnaireCategory";
import {
  KARTE_KIND_LABELS,
  KARTE_NOTE_TYPES,
  type KarteCardFilter,
  type KarteItemKind,
} from "../fhir/karteTimeline";
import { readClosedCategorySections, storeClosedCategorySections } from "../karteLayout";
import { KIND_SECTIONS, KINDS_BY_SECTION, SECTION_LABELS, type KindSection } from "./karteKindSections";

// カルテ左端のペインの「種別」表示。情報の種別を選ぶとタイムラインがその種別の
// カードだけになる。種別は区分(記録・検査など)の見出しの下に並べ、区分ごとに畳める。
// テンプレートは種別が 1 つしか無く、社会歴のように「そのテンプレートだけを時系列で
// 読みたい」ものがあるため、テンプレート名まで並べる。並べるのはこの患者に回答がある
// テンプレートだけ(useKarteTemplatesInUse)。

/** この患者に回答があるテンプレート。 */
export interface KarteCategoryTemplates {
  questionnaires: fhir4.Questionnaire[];
  isPending: boolean;
  isError: boolean;
}

interface KarteCategoryListProps {
  filter: KarteCardFilter | null;
  onSelect: (filter: KarteCardFilter | null) => void;
  templates: KarteCategoryTemplates;
}

function sectionOf(filter: KarteCardFilter | null): KindSection | "template" | null {
  if (!filter) return null;
  return filter.kind === "qr" ? "template" : KIND_SECTIONS[filter.kind];
}

export function KarteCategoryList({ filter, onSelect, templates }: KarteCategoryListProps) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(readClosedCategorySections()));
  const { data: categories } = useQuestionnaireCategories();
  const grouped = groupTemplatesByCategory(templates.questionnaires, categories ?? []);
  const selectedSection = sectionOf(filter);

  function toggleSection(key: string) {
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      storeClosedCategorySections([...next]);
      return next;
    });
  }

  // 同じ行をもう一度押したら絞り込みを解除する。
  function select(next: KarteCardFilter) {
    const same =
      filter?.kind === next.kind &&
      filter?.questionnaireUrl === next.questionnaireUrl &&
      filter?.noteType === next.noteType;
    onSelect(same ? null : next);
  }

  function itemButton(key: string, label: string, selected: boolean, next: KarteCardFilter, extraClass = "") {
    return (
      <li key={key}>
        <button
          type="button"
          className={`karte-catlist__item${selected ? " karte-catlist__item--selected" : ""}${extraClass}`}
          aria-pressed={selected}
          // ペインが狭く名前が省略されるので、全体はツールチップで見せる。
          title={label}
          onClick={() => select(next)}
        >
          {label}
        </button>
      </li>
    );
  }

  function renderSection(key: KindSection | "template", children: ReactNode) {
    const open = !closed.has(key);
    // 畳んだ区分の中で選んでいる種別があることは、見出しの色で分かるようにする。
    const holdsSelection = !open && selectedSection === key;
    return (
      <li key={key} className="karte-catlist__section">
        <button
          type="button"
          className={`karte-catlist__heading${holdsSelection ? " karte-catlist__heading--selected" : ""}`}
          aria-expanded={open}
          onClick={() => toggleSection(key)}
        >
          <span className="karte-catlist__caret" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          {SECTION_LABELS[key]}
        </button>
        {open && <ul className="karte-catlist__items">{children}</ul>}
      </li>
    );
  }

  function renderKind(kind: KarteItemKind) {
    // 診療記録は中の種別(診療記録・退院時サマリー・看護サマリー)で分けて選ぶ(同じ Composition の器)。
    if (kind === "note") {
      return KARTE_NOTE_TYPES.map((type) =>
        itemButton(
          `note:${type.code}`,
          type.label,
          filter?.kind === "note" && filter.noteType === type.code,
          { kind: "note", noteType: type.code },
        ),
      );
    }
    return itemButton(kind, KARTE_KIND_LABELS[kind], filter?.kind === kind, { kind });
  }

  function renderTemplate(questionnaire: fhir4.Questionnaire) {
    const url = questionnaire.url ?? "";
    if (!url) return null;
    const title = questionnaire.title ?? questionnaire.name ?? url;
    return itemButton(
      url,
      title,
      filter?.kind === "qr" && filter.questionnaireUrl === url,
      { kind: "qr", questionnaireUrl: url },
      " karte-catlist__item--template",
    );
  }

  function renderTemplates() {
    if (templates.isPending) return <li className="karte-catlist__note">読み込み中...</li>;
    if (templates.isError) return <li className="karte-catlist__note">読み込めません</li>;
    if (templates.questionnaires.length === 0) return <li className="karte-catlist__note">-</li>;
    return (
      <>
        {itemButton("qr", "全て", filter?.kind === "qr" && !filter.questionnaireUrl, { kind: "qr" })}
        {grouped.groups.map((group) => (
          <li key={group.code}>
            <span className="karte-catlist__group">{group.name}</span>
            <ul>{group.questionnaires.map(renderTemplate)}</ul>
          </li>
        ))}
        {grouped.uncategorized.length > 0 && (
          <li>
            {grouped.groups.length > 0 && <span className="karte-catlist__group">未分類</span>}
            <ul>{grouped.uncategorized.map(renderTemplate)}</ul>
          </li>
        )}
      </>
    );
  }

  return (
    <ul className="karte-catlist">
      <li>
        <button
          type="button"
          className={`karte-catlist__item${filter ? "" : " karte-catlist__item--selected"}`}
          aria-pressed={!filter}
          onClick={() => onSelect(null)}
        >
          全て
        </button>
      </li>
      {KINDS_BY_SECTION.map(({ section, kinds }) => renderSection(section, kinds.map(renderKind)))}
      {renderSection("template", renderTemplates())}
    </ul>
  );
}
