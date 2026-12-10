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

type KindSection = "record" | "medication" | "exam" | "treatment" | "request" | "other";

const SECTION_LABELS: Record<KindSection | "template", string> = {
  record: "記録",
  medication: "薬剤",
  exam: "検査",
  treatment: "治療",
  request: "指導・依頼",
  other: "その他",
  template: "テンプレート",
};

// 種別の区分。種別を足したらここに 1 行足す。区分の中の並びは KARTE_KIND_LABELS の定義順。
const KIND_SECTIONS: Record<Exclude<KarteItemKind, "qr">, KindSection> = {
  note: "record",
  vital: "record",
  prescription: "medication",
  injection: "medication",
  "lab-order": "exam",
  "micro-order": "exam",
  "patho-order": "exam",
  "rad-order": "exam",
  "physio-order": "exam",
  "endoscopy-order": "exam",
  "treatment-order": "treatment",
  "surgery-order": "treatment",
  "meal-order": "treatment",
  "transfusion-order": "treatment",
  "rehab-order": "treatment",
  "dialysis-order": "treatment",
  "radiotherapy-order": "treatment",
  "nutrition-guidance-order": "request",
  "medication-guidance-order": "request",
  "medical-management-order": "request",
  "consult-order": "request",
  "team-request": "request",
  "pathway-evaluation": "other",
  "adverse-event": "other",
  "line-drain": "other",
  implant: "other",
  immunization: "other",
};

const KIND_SECTION_ORDER: KindSection[] = ["record", "medication", "exam", "treatment", "request", "other"];

const KINDS_BY_SECTION = KIND_SECTION_ORDER.map((section) => ({
  section,
  kinds: (Object.keys(KARTE_KIND_LABELS) as KarteItemKind[]).filter(
    (kind) => kind !== "qr" && KIND_SECTIONS[kind] === section,
  ),
}));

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
