import type { ComponentType, ReactNode } from "react";
import type { KarteItemKind } from "../../fhir/karteTimeline";
import { PillIcon } from "./PillIcon";

// カルテの種別ごとのアイコン(マトリックスビューのセルと、カードの種別バッジ)。図柄はライブラリを使わず、他の画面と同じ
// 手書きのインライン SVG(16px / viewBox 0 0 16 16 / stroke=currentColor)で持つ。
// 対応表は Record<KarteItemKind, …> なので、種別を足したときの足し忘れは型エラーになる。
// 図柄は種別で選ぶだけなので、外へ出すのは KarteKindIcon だけにする。

function Line({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const dot = { fill: "currentColor", stroke: "none" } as const;

/** 診療記録: 角を折った文書。 */
function NoteKindIcon() {
  return (
    <Line>
      <path d="M4 1.5h5.5l3 3v10h-8.5z" />
      <path d="M9.5 1.5v3h3" />
      <path d="M6 8h4.5M6 10.5h4.5" />
    </Line>
  );
}

/** バイタル: 体温計。 */
function VitalIcon() {
  return (
    <Line>
      <path d="M8 1.5a1.5 1.5 0 0 1 1.5 1.5v5.8a3 3 0 1 1-3 0V3A1.5 1.5 0 0 1 8 1.5z" />
      <circle cx="8" cy="11.3" r="1.2" {...dot} />
      <path d="M8 10V5.5" />
    </Line>
  );
}

/** 注射: 注射器。 */
function InjectionIcon() {
  return (
    <Line>
      <g transform="rotate(-45 8 8)">
        <rect x="4.5" y="6" width="6.5" height="4" rx="0.5" />
        <path d="M11 4.8v6.4M11 8h3M14 6.3v3.4M4.5 8H1.2M6.5 6v1.5M8.5 6v1.5" />
      </g>
    </Line>
  );
}

/** 検体検査: 試験管。 */
function LabIcon() {
  return (
    <Line>
      <path d="M5.5 1.5h5M6.3 1.5v10.3a1.7 1.7 0 0 0 3.4 0V1.5" />
      <path d="M6.3 7.5h3.4" />
    </Line>
  );
}

/** 細菌検査: シャーレとコロニー。 */
function MicroIcon() {
  return (
    <Line>
      <circle cx="8" cy="8" r="6.2" />
      <circle cx="6" cy="6.2" r="1.1" {...dot} />
      <circle cx="10.2" cy="7.4" r="0.9" {...dot} />
      <circle cx="7.4" cy="10.4" r="1" {...dot} />
    </Line>
  );
}

/** 病理検査: 顕微鏡。 */
function PathoIcon() {
  return (
    <Line>
      <path d="M8.6 1.6l2 1-2.9 5.8-2-1z" />
      <path d="M11 6.2a4.4 4.4 0 0 1-2.4 7.8" />
      <path d="M3.5 14h9M4.2 10.6h4.6" />
    </Line>
  );
}

/** 放射線検査: 胸部のフィルム。 */
function RadIcon() {
  return (
    <Line>
      <rect x="2.5" y="1.8" width="11" height="12.4" rx="1.5" />
      <path d="M8 4.3v7.4M5.6 5.8h4.8M5 8h6M5.6 10.2h4.8" />
    </Line>
  );
}

/** 生理検査: 心電図の波形。 */
function PhysioIcon() {
  return (
    <Line>
      <path d="M1.2 8.6h3l1.4-4.2 2.6 8 1.6-3.8h5" />
    </Line>
  );
}

/** 内視鏡: 曲がるスコープと先端のレンズ。 */
function EndoscopyIcon() {
  return (
    <Line>
      <path d="M2 2h3M3.5 2v6.5a4 4 0 0 0 8 0v-1" />
      <circle cx="11.5" cy="5.3" r="2" />
    </Line>
  );
}

/** 処置: 絆創膏。 */
function TreatmentIcon() {
  return (
    <Line>
      <g transform="rotate(-45 8 8)">
        <rect x="1.2" y="5" width="13.6" height="6" rx="3" />
        <path d="M5.8 5v6M10.2 5v6" />
        <circle cx="8" cy="8" r="0.7" {...dot} />
      </g>
    </Line>
  );
}

/** 手術: メス。 */
function SurgeryIcon() {
  return (
    <Line>
      <path d="M7.2 8.8l5.3-6.6c1.4 2 .8 4.9-2.3 6.8z" />
      <path d="M7.2 8.8L2 14" strokeWidth="1.8" />
    </Line>
  );
}

/** 食事: フォークとナイフ。 */
function MealIcon() {
  return (
    <Line>
      <path d="M3.8 1.5v3.6a1.7 1.7 0 0 0 3.4 0V1.5M5.5 1.5v13" />
      <path d="M11.2 14.5v-13c-1.6 1.1-2.2 3.2-2.2 5.7 0 1 .8 1.5 2.2 1.5" />
    </Line>
  );
}

/** 輸血: 血液のしずく。 */
function TransfusionIcon() {
  return (
    <Line>
      <path d="M8 1.5c2.6 3.3 4.2 5.5 4.2 7.8a4.2 4.2 0 0 1-8.4 0c0-2.3 1.6-4.5 4.2-7.8z" />
      <path d="M8 7.3v4M6 9.3h4" />
    </Line>
  );
}

/** リハビリ: 歩く人。 */
function RehabIcon() {
  return (
    <Line>
      <circle cx="8.8" cy="2.6" r="1.3" />
      <path d="M8.3 5.2L7 9.2l2.6 2v3.3M7 9.2l-2.2 5.3M5.2 7.3l3.1-2.1 2 2.3 2.2.5" />
    </Line>
  );
}

/** 透析: ダイアライザー。 */
function DialysisIcon() {
  return (
    <Line>
      <rect x="5.5" y="2.5" width="5" height="11" rx="1" />
      <path d="M8 .8v1.7M8 13.5v1.7M10.5 5h2.7M2.8 11h2.7M7.2 5v6M8.8 5v6" />
    </Line>
  );
}

/** 放射線治療: 照射の的。 */
function RadiotherapyIcon() {
  return (
    <Line>
      <circle cx="8" cy="8" r="2.3" />
      <path d="M8 1.2v2.6M8 12.2v2.6M1.2 8h2.6M12.2 8h2.6M3.2 3.2l1.8 1.8M11 11l1.8 1.8M12.8 3.2L11 5M5 11l-1.8 1.8" />
    </Line>
  );
}

/** 栄養指導: りんご。 */
function NutritionGuidanceIcon() {
  return (
    <Line>
      <path d="M8 5.2c-1.2-1.3-4.6-1-4.6 2.6 0 3.2 2 6.2 3.5 6.2.5 0 .7-.3 1.1-.3s.6.3 1.1.3c1.5 0 3.5-3 3.5-6.2 0-3.6-3.4-3.9-4.6-2.6z" />
      <path d="M8 5.2c0-1.6.6-2.8 1.8-3.4" />
    </Line>
  );
}

/** 服薬指導: 吹き出しの中の錠剤。 */
function MedicationGuidanceIcon() {
  return (
    <Line>
      <path d="M2 2.5h12v8.5H7.3L4.3 13.8V11H2z" />
      <path d="M6 6.8h4" strokeWidth="2.2" />
    </Line>
  );
}

/** 指導・管理料: 円の中の円記号。 */
function MedicalManagementIcon() {
  return (
    <Line>
      <circle cx="8" cy="8" r="6.3" />
      <path d="M5.8 4.8L8 8l2.2-3.2M8 8v3.6M6 8.3h4M6 10h4" />
    </Line>
  );
}

/** 他科依頼: 相手へ向かう矢印。 */
function ConsultIcon() {
  return (
    <Line>
      <path d="M1.8 8h9.4M8 4.5L11.5 8 8 11.5M14.2 3.5v9" />
    </Line>
  );
}

/** チーム依頼: 3 人。 */
function TeamRequestIcon() {
  return (
    <Line>
      <circle cx="8" cy="5" r="2" />
      <path d="M4.5 13.5a3.5 3.5 0 0 1 7 0" />
      <circle cx="3" cy="6.8" r="1.4" />
      <circle cx="13" cy="6.8" r="1.4" />
      <path d="M.8 12.3a2.3 2.3 0 0 1 2.6-2.3M12.6 10a2.3 2.3 0 0 1 2.6 2.3" />
    </Line>
  );
}

/** テンプレート: チェック欄のある用紙(クリップボード)。 */
function TemplateIcon() {
  return (
    <Line>
      <rect x="3" y="2.8" width="10" height="11.7" rx="1" />
      <path d="M6 2.8V1.5h4v1.3M5.3 7l1 1 1.5-2M9.5 7.2h2M5.3 11h1.8M9.5 11h2" />
    </Line>
  );
}

/** パス評価: 円の中のチェック。 */
function PathwayEvaluationIcon() {
  return (
    <Line>
      <circle cx="8" cy="8" r="6.3" />
      <path d="M5 8.3l2.1 2.1L11 6" />
    </Line>
  );
}

/** 有害事象: 警告の三角。 */
function AdverseEventIcon() {
  return (
    <Line>
      <path d="M8 2l6.3 11.5H1.7z" />
      <path d="M8 6.5v3.3" />
      <circle cx="8" cy="11.6" r="0.7" {...dot} />
    </Line>
  );
}

/** 治療効果: 下がっていく折れ線。 */
function TumorResponseIcon() {
  return (
    <Line>
      <path d="M2 2v12h12" />
      <path d="M4.5 5l3 3.5 2.5-1.5 3.5 3.5" />
    </Line>
  );
}

/** 留置物: 接続口のあるチューブ。 */
function LineDrainIcon() {
  return (
    <Line>
      <path d="M1.8 2h3.4M3.5 2v3.5a3 3 0 0 0 3 3h3a3 3 0 0 1 3 3V14" />
      <path d="M11 14h3" />
    </Line>
  );
}

/** 植込み機器: リードの出た本体。 */
function ImplantIcon() {
  return (
    <Line>
      <rect x="2" y="5" width="9.5" height="8.5" rx="2.8" />
      <path d="M9 5c0-2.2 2-3.3 5-3.3M4 9.3h1.5l1-1.6 1 3.2 1-1.6H10" />
    </Line>
  );
}

/** 予防接種: 盾に十字。 */
function ImmunizationIcon() {
  return (
    <Line>
      <path d="M8 1.5l5 2v4c0 3.3-2 5.7-5 7-3-1.3-5-3.7-5-7v-4z" />
      <path d="M8 5.5v5M5.5 8h5" />
    </Line>
  );
}

const KARTE_KIND_ICONS: Record<KarteItemKind, ComponentType> = {
  note: NoteKindIcon,
  vital: VitalIcon,
  prescription: PillIcon,
  injection: InjectionIcon,
  "lab-order": LabIcon,
  "micro-order": MicroIcon,
  "patho-order": PathoIcon,
  "rad-order": RadIcon,
  "physio-order": PhysioIcon,
  "endoscopy-order": EndoscopyIcon,
  "treatment-order": TreatmentIcon,
  "surgery-order": SurgeryIcon,
  "meal-order": MealIcon,
  "transfusion-order": TransfusionIcon,
  "rehab-order": RehabIcon,
  "dialysis-order": DialysisIcon,
  "radiotherapy-order": RadiotherapyIcon,
  "nutrition-guidance-order": NutritionGuidanceIcon,
  "medication-guidance-order": MedicationGuidanceIcon,
  "medical-management-order": MedicalManagementIcon,
  "consult-order": ConsultIcon,
  "team-request": TeamRequestIcon,
  qr: TemplateIcon,
  "pathway-evaluation": PathwayEvaluationIcon,
  "adverse-event": AdverseEventIcon,
  "tumor-response": TumorResponseIcon,
  "line-drain": LineDrainIcon,
  implant: ImplantIcon,
  immunization: ImmunizationIcon,
};

export function KarteKindIcon({ kind }: { kind: KarteItemKind }) {
  const Icon = KARTE_KIND_ICONS[kind];
  return <Icon />;
}
