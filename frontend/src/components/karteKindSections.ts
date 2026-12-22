import { KARTE_KIND_LABELS, type KarteItemKind } from "../fhir/karteTimeline";

// カルテの種別の区分(記録・検査など)。左端のペインの「種別」とマトリックスビューの行が同じ区分・並びで出す。

export type KindSection = "record" | "medication" | "exam" | "treatment" | "request" | "other";

export const SECTION_LABELS: Record<KindSection | "template", string> = {
  record: "記録",
  medication: "薬剤",
  exam: "検査",
  treatment: "治療",
  request: "指導・依頼",
  other: "その他",
  template: "テンプレート",
};

// 種別の区分。種別を足したらここに 1 行足す。区分の中の並びは KARTE_KIND_LABELS の定義順。
export const KIND_SECTIONS: Record<Exclude<KarteItemKind, "qr">, KindSection> = {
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
  "tumor-response": "other",
  "line-drain": "other",
  implant: "other",
  immunization: "other",
};

const KIND_SECTION_ORDER: KindSection[] = ["record", "medication", "exam", "treatment", "request", "other"];

export const KINDS_BY_SECTION = KIND_SECTION_ORDER.map((section) => ({
  section,
  kinds: (Object.keys(KARTE_KIND_LABELS) as KarteItemKind[]).filter(
    (kind) => kind !== "qr" && KIND_SECTIONS[kind] === section,
  ),
}));
