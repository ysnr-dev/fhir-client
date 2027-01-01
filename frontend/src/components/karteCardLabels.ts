import { KARTE_KIND_LABELS, isOrderItem, type KarteTimelineItem } from "../fhir/karteTimeline";
import { adverseEventLabel, adverseEventTreatmentLabel } from "../fhir/adverseEventHelpers";
import { treatmentNames } from "../fhir/tumorResponseHelpers";
import { criteriaOf } from "../fhir/tumorResponseRules";
import { immunizationLabel } from "../fhir/immunizationHelpers";
import { lineDrainLabel } from "../fhir/lineDrainHelpers";
import { implantLabel } from "../fhir/implantHelpers";
import { statusLabel } from "../fhir/clinicalNoteHelpers";
import { injectionSeriesLabel, summarizeInjectionServiceRequest } from "../fhir/injectionHelpers";
import { injectionTaskStatusDisplay } from "../fhir/injectionTaskHelpers";
import { DOCUMENT_REVIEW_STATE_LABELS, documentReviewOf } from "../fhir/documentReviewHelpers";
import { departmentOf, orderContextSummary, orderRequester } from "../fhir/orderHeader";
import { summarizeServiceRequest } from "../fhir/prescriptionHelpers";
import { summarizeQuestionnaireResponse } from "../fhir/questionnaireResponseHelpers";
import { regimenOrderLabel } from "../fhir/regimenOrderHelpers";
import { vitalEntryDepartment } from "../fhir/vitalHelpers";
import { clockTime } from "../lib/dates";
import { orderKindDefOf } from "./orderKindRegistry";

// カルテのカードの見出し(表題・進捗・時刻と記録者などのメタ)。タイムラインのカードは
// 区分(cardSetting)と見出し(cardHeadline)を分けて、変更履歴の版とカルテ印刷はつないだ表題(cardTitle)で出す。

/** 注射・部門オーダーの進捗(依頼済・受付済・実施済・中止など)。進捗を持たない種別は、中止のとき以外 undefined。 */
export function cardStatus(item: KarteTimelineItem): { code: string; label: string } | undefined {
  if (item.kind === "injection") {
    // 照会中(on-hold)は、回答待ちか処方の変更待ちかを出し分ける。
    // 投与中の点滴は、カードを畳んでいても、中止したオーダーでも分かるように添える。
    const label = item.inquiryBadge || injectionTaskStatusDisplay(item.status);
    return { code: item.status, label: item.performs.some((perform) => perform.running) ? `${label}・投与中` : label };
  }
  const status = isOrderItem(item) ? orderKindDefOf(item).status?.(item) : undefined;
  // 進捗を出さない種別(処方・食事など)も、中止だけは読み落とせないので出す。
  if (!status && "serviceRequest" in item && item.serviceRequest.status === "revoked") {
    return { code: "cancelled", label: "中止" };
  }
  return status;
}

/**
 * 確定前の下書き(診療記録・退院時サマリーの preliminary、テンプレート・様式文書の in-progress)か。
 * カードでは見出しの印と枠で出すので、メタには状態を重ねて出さない。
 */
export function isKarteDraft(item: KarteTimelineItem): boolean {
  if (item.kind === "note") return item.note.status === "preliminary";
  if (item.kind === "qr") return item.response.status === "in-progress";
  return false;
}

/** 下書きのカードの印。代行入力の様式文書は、指示医師の確認の段階を出す。 */
export function karteDraftLabel(item: KarteTimelineItem): string {
  if (!isKarteDraft(item)) return "";
  const review = item.kind === "qr" ? documentReviewOf(item.response) : null;
  return DOCUMENT_REVIEW_STATE_LABELS[review?.state ?? "draft"];
}

/** 入外区分と、処方・注射の区分(院内・院外など)。カードではメタ行に出す。 */
export function cardSetting(item: KarteTimelineItem): string {
  if (item.kind === "prescription" || item.kind === "injection") {
    const summary =
      item.kind === "prescription"
        ? summarizeServiceRequest(item.serviceRequest)
        : summarizeInjectionServiceRequest(item.serviceRequest);
    return [summary.settingDisplay, summary.categoryDisplay].filter(Boolean).join(" | ");
  }
  return isOrderItem(item) ? (orderKindDefOf(item).setting?.(item) ?? "") : "";
}

/** カードを 1 行で言い表す表題(区分と見出し)。カルテ印刷・変更履歴・リンク・文書への転記で使う。 */
export function cardTitle(item: KarteTimelineItem): string {
  return [cardSetting(item), cardHeadline(item)].filter(Boolean).join(" | ");
}

/** タイムラインのカードで太字にする見出し。区分だけのカードは空(区分はメタ行に出す)。 */
export function cardHeadline(item: KarteTimelineItem): string {
  if (item.kind === "note") return item.note.title ?? "";
  // パス評価はどのアウトカムの評価かが見出し(パス名・病日は本文の先頭に出す)。
  if (item.kind === "pathway-evaluation") return item.evaluation.unitName;
  if (item.kind === "adverse-event") return adverseEventLabel(item.record);
  if (item.kind === "tumor-response") return treatmentNames(item.assessment);
  if (item.kind === "line-drain") return lineDrainLabel(item.record);
  if (item.kind === "implant") return implantLabel(item.record);
  if (item.kind === "immunization") return immunizationLabel(item.record);
  // バイタル・処方・注射は種別バッジと本文だけで内容が分かるので、見出しは持たない。
  if (item.kind === "vital" || item.kind === "prescription" || item.kind === "injection") return "";
  if (isOrderItem(item)) return orderKindDefOf(item).title?.(item) ?? "";
  return item.label;
}

export function cardMeta(item: KarteTimelineItem): string {
  return [cardBaseMeta(item), item.proxyEntererName ? `代行入力：${item.proxyEntererName}` : ""]
    .filter(Boolean)
    .join(" | ");
}

function cardBaseMeta(item: KarteTimelineItem): string {
  const time = clockTime(item.dateTime);
  // 記録系のカードも、オーダーの「依頼科 | 依頼医師」と同じ並びで診療科・記入者を出す。
  const draft = isKarteDraft(item);
  if (item.kind === "note") {
    return [
      time,
      draft ? "" : statusLabel(item.note.status),
      departmentOf(item.note).departmentName,
      item.note.author?.[0]?.display,
    ]
      .filter(Boolean)
      .join(" | ");
  }
  if (item.kind === "qr") {
    const summary = summarizeQuestionnaireResponse(item.response);
    return [time, draft ? "" : summary.statusLabel, departmentOf(item.response).departmentName, summary.authorName]
      .filter(Boolean)
      .join(" | ");
  }
  // バイタルは測定時刻と診療科(誰が測ったかは Observation に持たせていない)。
  if (item.kind === "vital") {
    return [time, vitalEntryDepartment(item.entry).departmentName].filter(Boolean).join(" | ");
  }
  if (item.kind === "pathway-evaluation") {
    return [
      time,
      item.evaluation.achievementLabel,
      departmentOf(item.evaluation.observation).departmentName,
      item.evaluation.performerName,
    ]
      .filter(Boolean)
      .join(" | ");
  }
  // 有害事象は日付だけで時刻を持たない。原因の治療と記録者を出す。
  if (item.kind === "adverse-event") {
    return [adverseEventTreatmentLabel(item.record), item.record.performer?.display].filter(Boolean).join(" | ");
  }
  // 治療効果も日付だけ。判定方式と判定した医師を出す。
  if (item.kind === "tumor-response") {
    return [criteriaOf(item.assessment.criteria).display, item.assessment.performer?.display].filter(Boolean).join(" | ");
  }
  // 留置物は挿入時刻・診療科・挿入者。
  if (item.kind === "line-drain") {
    return [time, departmentOf(item.record.procedure).departmentName, item.record.performer?.display]
      .filter(Boolean)
      .join(" | ");
  }
  // 植込み機器は植込み時刻(他院は日付だけなので出さない)・診療科・植え込んだ医師。
  if (item.kind === "implant") {
    return [item.record.reported ? "" : time, departmentOf(item.record.procedure).departmentName, item.record.performer?.display]
      .filter(Boolean)
      .join(" | ");
  }
  // 予防接種は接種時刻(転記は日付だけなので出さない)・診療科・接種者。
  if (item.kind === "immunization") {
    return [
      item.record.transcribed ? "" : time,
      departmentOf(item.record.immunization).departmentName,
      item.record.performer?.display,
    ]
      .filter(Boolean)
      .join(" | ");
  }
  const requesterSummary = orderContextSummary(orderRequester(item.serviceRequest));
  if (isOrderItem(item)) {
    return [...(orderKindDefOf(item).metaLead?.(item) ?? []), requesterSummary].filter(Boolean).join(" | ");
  }
  // 連日オーダーの注射は「何日目」かを添える(単日のオーダーでは出ない)。レジメンから
  // 出た注射・処方は「レジメン名 C1 Day8」を添え、種別バッジが「化学療法」になるぶん
  // どちらのオーダーかもここに出す。
  if (item.kind === "injection") {
    const regimen = regimenOrderLabel(item.serviceRequest);
    return [
      regimen,
      regimen ? KARTE_KIND_LABELS[item.kind] : "",
      injectionSeriesLabel(item.serviceRequest),
      requesterSummary,
    ]
      .filter(Boolean)
      .join(" | ");
  }
  if (item.kind === "prescription") {
    const regimen = regimenOrderLabel(item.serviceRequest);
    return [regimen, regimen ? KARTE_KIND_LABELS[item.kind] : "", requesterSummary]
      .filter(Boolean)
      .join(" | ");
  }
  // 処方・注射は診療記録の作成者と同じ位置に、依頼科・依頼医師を出す。登録日時
  // (authoredOn)はカードには出さない(カードの日はオーダー開始日で、いつ登録したかは
  // 詳細の「登録日時」で見る)。
  return requesterSummary;
}
