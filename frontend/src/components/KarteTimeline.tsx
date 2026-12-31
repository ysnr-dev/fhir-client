import { collapsePromised, promisedAmountText } from "../fhir/promisedPrescriptionHelpers";
import { Fragment, memo, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { insulinScaleSummary } from "../fhir/insulinScaleHelpers";
import { LoadingSpinner } from "./LoadingSpinner";
import {
  useDeleteAdverseEvent,
  useDeleteImmunization,
  useDeleteImplant,
  useDeleteLineDrain,
  useDeleteClinicalNote,
  useDeletePrescription,
  useDeleteQuestionnaireResponse,
  useDeleteVitalEntry,
} from "../api/queries";
import {
  dischargeSummaryPdfUrl,
  microLabelPdfUrl,
  pathoLabelPdfUrl,
  questionnaireResponsePdfUrl,
  useReportLayoutStatus,
} from "../api/reportsClient";
import { fetchBinaryBlob, readResource } from "../api/fhirClient";
import { documentIdOfResponse, isDocumentFormResponse } from "../fhir/documentFormQuestionnaire";
import { DOCUMENT_EDIT_LOCKED_MESSAGE } from "../fhir/documentReviewHelpers";
import { parsePatientFile } from "../fhir/patientFileHelpers";
import {
  isDischargeSummary,
  noteBodySections,
  sectionResponseId,
  sectionTitle,
  stripSchemaImageNotes,
} from "../fhir/clinicalNoteHelpers";
import { countersignBadgeOf } from "../fhir/countersignHelpers";
import { problemLabel, type ProblemRef } from "../fhir/conditionHelpers";
import {
  karteItemKindLabel,
  karteDayHeadingLabel,
  karteDayLabel,
  karteItemKey,
  karteItemMainReferences,
  itemPathway,
  itemProblem,
  referencesProblem,
  isOrderItem,
  type KarteDayGroup,
  type KarteTimelineItem,
} from "../fhir/karteTimeline";
import { karteLinkLabel, type KarteLink } from "../fhir/karteLinkHelpers";
import type { KarteDetailTarget } from "../karteUrl";
import { copyKarteLink } from "../lib/copyKarteLink";
import {
  groupInjectionByRp,
  injectionComment,
  injectionTimesLabel,
  injectionUsageSummary,
} from "../fhir/injectionHelpers";
import { consultReply } from "../fhir/consultOrderHelpers";
import { teamRequestLastRound } from "../fhir/teamRequestHelpers";
import { summarizeRadiotherapyOrder } from "../fhir/radiotherapyOrderHelpers";
import { hasInfusionCourse, INJECTION_EDIT_LOCKED_MESSAGE } from "../fhir/injectionPerformHelpers";
import {
  canCancelInjection,
  canRestoreInjection,
  injectionDispenseComments,
} from "../fhir/injectionTaskHelpers";
import { TransfusionPerformModal } from "./TransfusionPerformModal";
import { TransfusionReactionModal } from "./TransfusionReactionModal";
import {
  doseText,
  groupByRp,
  hasDoseCount,
  hasDoseDays,
  prescriptionComment,
  substitutionBlockMark,
} from "../fhir/prescriptionHelpers";
import {
  questionnaireResponseDocumentText,
  questionnaireResponsePlainText,
  schemaAnnotatedLines,
  schemaImageRefs,
} from "../fhir/questionnaireResponseHelpers";
import { vitalDisplayRows } from "../fhir/vitalHelpers";
import { ErrorBanner } from "./ErrorBanner";
import { AnesthesiaChartModal } from "./AnesthesiaChartModal";
import { ClinicalNoteHistoryModal } from "./ClinicalNoteHistoryModal";
import { useProxyEntry } from "../hooks/useProxyEntry";
import { cardMeta, cardStatus, cardTitle, isKarteDraft, karteDraftLabel } from "./karteCardLabels";
import { KarteCardHistoryModal } from "./KarteCardHistoryModal";
import { cycleDayLabel, regimenOrderOf } from "../fhir/regimenOrderHelpers";
import { InjectionCancelModal } from "./InjectionCancelModal";
import { InjectionInfusionModal } from "./InjectionInfusionModal";
import { InjectionPerformListModal } from "./InjectionPerformListModal";
import { InjectionDispenseNote } from "./InjectionDispenseNote";
import { InjectionPerformModal } from "./InjectionPerformModal";
import { ExamReportEntryModal } from "./ExamReportEntryModal";
import { TreatmentRecordModal, type RadiotherapyRecordKind } from "./TreatmentRecordModal";
import { EXAM_REPORT_CONFIGS, EXAM_REPORT_KIND_OF_ORDER } from "../fhir/examReportHelpers";
import { InjectionDeleteModal } from "./InjectionDeleteModal";
import { KarteDeleteModal } from "./KarteDeleteModal";
import { clearDeleteReason, stageDeleteReason } from "../lib/deleteReasonStage";
import { KarteCardJsonModal } from "./KarteCardModals";
import { orderKindDefOf, useOrderKindDeletes } from "./orderKindRegistry";
import { PlainTextModal } from "./PlainTextModal";
import { RichTextView } from "./RichTextView";
import { ResponseSchemaImages, SchemaImageGallery } from "./SchemaImageGallery";
import { referenceIdOfType } from "../fhir/shared";
import { ImmunizationScreeningLink } from "./ImmunizationScreeningLink";
import { RowMenu } from "./RowMenu";
import { KarteImportantDayMark } from "./KarteImportantDayMark";
import type { KarteImportantDay } from "../api/masterClient";
import { isDateOnly } from "../lib/dates";
import { useKarteLinkActions } from "./KarteLinkContext";
import { InjectionPerformSection } from "./karteCardBodies/InjectionPerformSection";
import { PathwayEvaluationCardBody } from "./karteCardBodies/PathwayEvaluationCardBody";
import { AdverseEventCardBody } from "./karteCardBodies/AdverseEventCardBody";
import { TumorResponseCardBody } from "./karteCardBodies/TumorResponseCardBody";
import { isAdverseEventCause } from "../fhir/adverseEventHelpers";
import { ImmunizationCardBody } from "./karteCardBodies/ImmunizationCardBody";
import { LineDrainCardBody } from "./karteCardBodies/LineDrainCardBody";
import { ImplantCardBody } from "./karteCardBodies/ImplantCardBody";
import { PotencyMark } from "./MedicineWarnings";
import { PathoImportanceBadge } from "./PathoResultDetailPanel";
import { MicroCollectionModal } from "./MicroCollectionModal";
import { PathoCollectionModal } from "./PathoCollectionModal";
import { canRecordPathoCollection, pathoCollectedDateTime, pathoOrderSpecimens } from "../fhir/pathoOrderHelpers";
import { canRecordMicroCollection, microOrderContents } from "../fhir/microOrderHelpers";
import { isRevisedReportStatus, reportStatusDisplay } from "../fhir/pathoResultHelpers";

interface KarteTimelineProps {
  groups: KarteDayGroup[];
  isLoading: boolean;
  hasMore: boolean;
  isFetchingMore: boolean;
  /** 追加読み込みの再判定トリガー。ページ数や取得状態が変わるたびに変化させる。 */
  loadToken: string;
  onLoadMore: () => void;
  onEdit: (item: KarteTimelineItem) => void;
  /** DO(複写して新規登録)。処方と注射で開くフォームが違うので item ごと渡す。 */
  onDo: (item: KarteTimelineItem) => void;
  /** 詳細表示。対象は URL に載せるので、モーダルは親(カルテ画面)が描く。 */
  onOpenDetail: (target: KarteDetailTarget) => void;
  /** 放射線治療コースの記録(週次レビュー・有害事象)をモーダルで開く(docs/radiotherapy-order-design.md §6.3)。 */
  onOpenRadiotherapyRecord: (kind: RadiotherapyRecordKind, srId: string) => void;
  /** 削除された項目。右ペインで開いていたら閉じるために親へ通知する。 */
  onDeleted: (item: KarteTimelineItem) => void;
  /** スクロールコンテナ。診療日パネルからのスクロール指示に使う。 */
  containerRef: RefObject<HTMLDivElement | null>;
  /** プロブレム(Condition)を id で引く辞書。バッジを最新の名称で描くために使う。 */
  problemsById: Map<string, fhir4.Condition>;
  /** 選択中のプロブレム。これを参照しない診療記録は控えめに表示する。 */
  selectedProblemIds: ReadonlySet<string> | null;
  /** 診療日パネルから飛んだ先。該当する枠を一定時間だけ強調する。 */
  highlightKey: string | null;
  /** 表示するものが無いときの文言。プロブレムで絞り込んでいるときに差し替える。 */
  emptyMessage?: string;
  /** 重要日(診療日 → 設定)。日付見出しに印と理由を出す。 */
  importantDays?: ReadonlyMap<string, KarteImportantDay>;
  /** 日付見出しのケバブ「重要日設定」。渡さなければケバブを出さない。 */
  onSetImportantDay?: (day: string) => void;
  /** カードのメニューを枠の外へ出す。カードの数だけの高さしか無い入れ物(吹き出し)に置くときに指定する。 */
  menuEscapesClipping?: boolean;
}

// 診療日パネルからのスクロール先を引くための目印。キーは診療日 or karteItemKey。
export const KARTE_TARGET_ATTR = "data-karte-target";

export function KarteTimeline({
  groups,
  isLoading,
  hasMore,
  isFetchingMore,
  loadToken,
  onLoadMore,
  onEdit,
  onDo,
  onOpenDetail,
  onOpenRadiotherapyRecord,
  onDeleted,
  containerRef,
  problemsById,
  selectedProblemIds,
  highlightKey,
  emptyMessage,
  importantDays,
  onSetImportantDay,
  menuEscapesClipping,
}: KarteTimelineProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [sentinelVisible, setSentinelVisible] = useState(false);
  const { remove, deletingKey, failure } = useKarteItemDelete(onDeleted);

  // 追加読み込みの実体は毎レンダリングで作り直されるため、ref 経由で最新を呼ぶ
  // (effect の依存を loadToken だけに保つ)。
  const loadMoreRef = useRef(onLoadMore);
  loadMoreRef.current = onLoadMore;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => setSentinelVisible(entries.some((entry) => entry.isIntersecting)),
      // スクロールコンテナ内で、下端に近づいた時点で先読みする。
      { root: containerRef.current, rootMargin: "400px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [containerRef]);

  // 読み込み完了後もまだ末尾が見えていれば続けて読む。最古ページが同じ診療日で
  // 埋まっていて表示が増えない場合でも、これで前に進む。
  useEffect(() => {
    if (sentinelVisible) loadMoreRef.current();
  }, [sentinelVisible, loadToken]);

  return (
    <div className="karte-timeline" ref={containerRef}>
      {isLoading ? (
        <LoadingSpinner />
      ) : groups.length === 0 && !hasMore ? (
        <p className="patient-table__empty">
          {emptyMessage ?? "登録されている診療情報がありません。"}
        </p>
      ) : (
        groups.map((group) => {
          const dayKey = group.day || "no-date";
          return (
            <section
              className={`karte-group${highlightKey === dayKey ? " karte-group--highlight" : ""}`}
              key={dayKey}
              {...{ [KARTE_TARGET_ATTR]: dayKey }}
            >
              <div className="karte-group__heading">
                <h3 className="karte-group__date">{karteDayHeadingLabel(group.day)}</h3>
                {importantDays?.get(group.day) && (
                  <KarteImportantDayNote entry={importantDays.get(group.day) as KarteImportantDay} />
                )}
                {/* 重要日は実際の日付にだけ付ける(日付未定・日付なしには付けない)。 */}
                {onSetImportantDay && isDateOnly(group.day) && (
                  <div className="karte-group__menu">
                    <RowMenu label={`${karteDayHeadingLabel(group.day)} の操作`}>
                      <button
                        type="button"
                        className="row-menu__item"
                        onClick={() => onSetImportantDay(group.day)}
                      >
                        重要日設定
                      </button>
                    </RowMenu>
                  </div>
                )}
              </div>
              {group.items.map((item) => {
                const key = karteItemKey(item);
                return (
                  <KarteCard
                    key={key}
                    item={item}
                    onEdit={onEdit}
                    onDo={onDo}
                    onOpenDetail={onOpenDetail}
                    onOpenRadiotherapyRecord={onOpenRadiotherapyRecord}
                    onDelete={remove}
                    onDeleted={onDeleted}
                    deleting={deletingKey === key}
                    deleteError={failure?.key === key ? failure.error : null}
                    problemsById={problemsById}
                    selectedProblemIds={selectedProblemIds}
                    highlighted={highlightKey === key}
                    menuEscapesClipping={menuEscapesClipping}
                  />
                );
              })}
            </section>
          );
        })
      )}

      <div className="karte-timeline__sentinel" ref={sentinelRef}>
        {isFetchingMore && <p>読み込み中...</p>}
      </div>
    </div>
  );
}

// 日付見出しの重要日。印の右に理由を添える。
function KarteImportantDayNote({ entry }: { entry: KarteImportantDay }) {
  return (
    <span className="karte-group__important">
      <KarteImportantDayMark entry={entry} />
      {entry.comment && <span className="karte-group__important-comment">{entry.comment}</span>}
    </span>
  );
}

/**
 * カードの削除。種別ごとの mutation を一覧で 1 組だけ持ち(カードごとに持つと
 * 表示枚数 × 17 本の購読になる)、どのカードを消している最中か・どのカードで失敗したかは
 * カードのキーで覚えてカードに配る。
 */
function useKarteItemDelete(onDeleted: (item: KarteTimelineItem) => void) {
  const mutations = {
    note: useDeleteClinicalNote(),
    prescription: useDeletePrescription(),
    ...useOrderKindDeletes(),
    qr: useDeleteQuestionnaireResponse(),
    vital: useDeleteVitalEntry(),
    "adverse-event": useDeleteAdverseEvent(),
    immunization: useDeleteImmunization(),
    "line-drain": useDeleteLineDrain(),
    implant: useDeleteImplant(),
  };
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);

  // remove の同一性を保つため(カードの memo が効くように)、最新の mutation と
  // コールバックは ref 経由で呼ぶ。
  const mutationsRef = useRef(mutations);
  mutationsRef.current = mutations;
  const onDeletedRef = useRef(onDeleted);
  onDeletedRef.current = onDeleted;

  const remove = useCallback((item: KarteTimelineItem) => {
    const key = karteItemKey(item);
    const m = mutationsRef.current;
    setDeletingKey(key);
    setFailure(null);
    const options = {
      onSuccess: () => onDeletedRef.current(item),
      onError: (error: unknown) => setFailure({ key, error }),
      onSettled: () => {
        clearDeleteReason();
        setDeletingKey((current) => (current === key ? null : current));
      },
    };
    if (isOrderItem(item)) {
      m[item.kind].mutate(item.id, options);
      return;
    }
    switch (item.kind) {
      case "note":
      case "prescription":
        m[item.kind].mutate(item.id, options);
        break;
      // テンプレート回答は、生成した Observation も一緒に消すのでリソースごと渡す。
      case "qr":
        m.qr.mutate(item.response, options);
        break;
      // バイタルは 1 回の測定が項目ごとの Observation に分かれるのでまとめて消す。
      case "vital":
        m.vital.mutate(item.entry.entryId, options);
        break;
      case "adverse-event":
      case "immunization":
        m[item.kind].mutate(item.id, options);
        break;
      // 留置物・植込み機器は、指している Device(と刺入部観察)も一緒に消すので記録ごと渡す。
      case "line-drain":
        m["line-drain"].mutate(item.record, options);
        break;
      case "implant":
        m.implant.mutate(item.record, options);
        break;
      // 注射は専用の確認モーダル(InjectionDeleteModal)が消す。
      case "injection":
        break;
    }
  }, []);

  return { remove, deletingKey, failure };
}

const KarteCard = memo(function KarteCard({
  item,
  onEdit,
  onDo,
  onOpenDetail,
  onOpenRadiotherapyRecord,
  onDelete,
  onDeleted,
  deleting,
  deleteError,
  problemsById,
  selectedProblemIds,
  highlighted,
  menuEscapesClipping,
}: {
  item: KarteTimelineItem;
  onEdit: (item: KarteTimelineItem) => void;
  onDo: (item: KarteTimelineItem) => void;
  onOpenDetail: (target: KarteDetailTarget) => void;
  onOpenRadiotherapyRecord: (kind: RadiotherapyRecordKind, srId: string) => void;
  /** 確認の後に呼ぶ削除。実行状態は deleting / deleteError で戻ってくる。 */
  onDelete: (item: KarteTimelineItem) => void;
  onDeleted: (item: KarteTimelineItem) => void;
  deleting: boolean;
  deleteError: unknown;
  problemsById: Map<string, fhir4.Condition>;
  selectedProblemIds: ReadonlySet<string> | null;
  highlighted: boolean;
  menuEscapesClipping?: boolean;
}) {
  const { proxy } = useProxyEntry();
  // 化学療法の日オーダー(レジメンの印が焼いてある注射・処方)。DO を出さず、削除には注意を添える。
  const regimenDay =
    (item.kind === "injection" || item.kind === "prescription") && item.serviceRequest
      ? regimenOrderOf(item.serviceRequest)
      : null;
  // 平文表示・FHIRリソース表示はモーダルで開く(カルテの読み位置を動かさない)。
  // 詳細表示は URL に載せるので親に任せる。
  const [plainTextOpen, setPlainTextOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const linkActions = useKarteLinkActions();
  const [injectionDeleteOpen, setInjectionDeleteOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // 注射の中止・中止取消。開いているときだけモーダルを出す。
  const [injectionCancel, setInjectionCancel] = useState<"cancel" | "restore" | null>(null);
  const [injectionPerformOpen, setInjectionPerformOpen] = useState(false);
  const [injectionInfusionOpen, setInjectionInfusionOpen] = useState(false);
  const [injectionRecordsOpen, setInjectionRecordsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chartOpen, setChartOpen] = useState(false);
  // 輸血の実施入力。投与するのは病棟なので、部門一覧だけでなくここからも開ける。
  const [performOpen, setPerformOpen] = useState(false);
  // 輸血の副作用の追記(実施後に分かった遅発性副作用)。
  const [reactionOpen, setReactionOpen] = useState(false);
  // 検査レポート(読影・生理検査・内視鏡の所見)の登録・編集。部門一覧と同じモーダルを開く。
  const [examReportOpen, setExamReportOpen] = useState(false);
  // 放射線検査の副作用(造影剤など)の記録。
  const [radAdverseOpen, setRadAdverseOpen] = useState(false);
  // 病理検査の採取の記録(検体個数・容器数の修正と採取日時)。部門が受け付けるまで開ける。
  const [pathoCollectionOpen, setPathoCollectionOpen] = useState(false);
  const [microCollectionOpen, setMicroCollectionOpen] = useState(false);
  const examReport =
    item.kind === "rad-order" || item.kind === "physio-order" || item.kind === "endoscopy-order"
      ? {
          config: EXAM_REPORT_CONFIGS[EXAM_REPORT_KIND_OF_ORDER[item.kind]],
          reportId: item.reportId,
          reportStatus: item.reportStatus,
          completed: item.status === "completed",
          order: item.serviceRequest,
        }
      : null;
  // 実施済の放射線検査は、実施記録・線量・読影レポートと食い違うので内容を変えさせない(直すときは
  // 放射線検査一覧で取消してから)。注射も、実施記録があるあいだは変えさせない(削除と同じ)。
  const editLockedReason =
    item.kind === "rad-order" && item.status === "completed"
      ? "実施済のため編集できません(放射線検査一覧で取消してから直します)"
      : item.kind === "injection" && item.performs.length > 0
        ? INJECTION_EDIT_LOCKED_MESSAGE
        : proxy && item.kind === "qr" && documentIdOfResponse(item.response)
          ? DOCUMENT_EDIT_LOCKED_MESSAGE
          : undefined;
  const hasAnesthesiaPreop = item.kind === "surgery-order" && Boolean(item.anesthesiaPreop);

  // 部門の進捗(依頼済・受付済・実施済・中止)。カードだけで分かるよう、メタ行の先頭に添える。
  const status = cardStatus(item);

  // テンプレートは帳票レイアウトが登録されているものだけ PDF 出力できる。
  // 他の種別では canonical を渡さないので照会自体が走らない。
  // 様式文書の回答は、作成時に保存した PDF(文書の本体)を開く。帳票レイアウトは照会しない。
  // 下書きの様式文書はまだ PDF が無いので、PDF のボタンを出さない。
  const formDocumentId = item.kind === "qr" ? documentIdOfResponse(item.response) : null;
  const isFormDocument = item.kind === "qr" && isDocumentFormResponse(item.response);
  const { data: layoutStatus } = useReportLayoutStatus(
    item.kind === "qr" && !isFormDocument ? item.response.questionnaire : undefined,
  );
  const pdfReady = Boolean(layoutStatus?.registered && item.id);
  const [documentPdfError, setDocumentPdfError] = useState<unknown>(null);

  async function openDocumentPdf(documentId: string) {
    setDocumentPdfError(null);
    // 読み込みを待ってから開くとポップアップとして止められるので、先に空のタブを開いておく。
    const tab = window.open("", "_blank");
    try {
      const { data: doc } = await readResource<fhir4.DocumentReference>("DocumentReference", documentId);
      const { binaryId, contentType } = parsePatientFile(doc);
      if (!binaryId) throw new Error("文書の本体が見つかりません。");
      const blob = await fetchBinaryBlob(binaryId);
      const url = URL.createObjectURL(new Blob([blob], { type: contentType }));
      if (tab) tab.location.href = url;
      else window.open(url, "_blank");
      // 開いたタブが読み込み終えるまで URL を生かしておく。
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      tab?.close();
      setDocumentPdfError(err);
    }
  }

  function handleDelete() {
    // 注射は連日オーダーの後続日も一緒に消すか選ばせるので、専用の確認モーダルにする。
    if (item.kind === "injection") {
      setInjectionDeleteOpen(true);
      return;
    }
    // 確定前の下書きは記録になる前のものなので、理由を求めない(削除の来歴は中継が付ける)。
    if (item.kind === "note" && item.note.status === "preliminary") {
      if (!window.confirm(`この${karteItemKindLabel(item)}を削除します。よろしいですか?`)) return;
      onDelete(item);
      return;
    }
    setDeleteOpen(true);
  }

  // 化学療法の日オーダーを消すとクールが歯抜けになり、化学療法室の予約も残る。
  // 投与を止めるだけなら化学療法タブの投与日パネルの「中止」を使う(§8.14 N-13)。
  const regimenDeleteWarning = regimenDay
    ? `${regimenDay.name} ${cycleDayLabel(regimenDay)} の投与日です。削除するとクールから抜けます。投与を止めるだけなら化学療法タブで中止、クールごと消すならレジメン詳細の「取消」を使ってください。`
    : undefined;

  // プロブレム選択中は、そのプロブレムを参照しない情報を控えめに表示する
  // (件数が減ると読み込み位置が動くので、隠さず減光にとどめる)。
  const dimmed = Boolean(selectedProblemIds?.size) && !referencesProblem(item, selectedProblemIds);
  const draft = isKarteDraft(item);

  return (
    <article
      className={`karte-card karte-card--${item.kind}${draft ? " karte-card--draft" : ""}${
        status?.code === "cancelled" ? " karte-card--cancelled" : ""
      }${
        dimmed ? " karte-card--dimmed" : ""
      }${highlighted ? " karte-card--highlight" : ""}`}
      {...{ [KARTE_TARGET_ATTR]: karteItemKey(item) }}
    >
      <header className="karte-card__header">
        {/* 見出し(バッジ・表題・メタ)だけが折り返す入れ物。DO とケバブは
            この外に置いて、幅が狭くても行が増えず右上に留まるようにする。 */}
        <div className="karte-card__header-main">
          <span className={`karte-card__badge karte-card__badge--${item.kind}`}>
            {karteItemKindLabel(item)}
          </span>
          {draft && <span className="karte-card__draft-badge">{karteDraftLabel(item)}</span>}
          <span className="karte-card__title">{cardTitle(item)}</span>
          <ProblemBadge problem={itemProblem(item)} problemsById={problemsById} />
          <PathwayBadge pathway={itemPathway(item)} />
          {/* 研修医・学生の記録は指導医のカウンターサインが済んだかをカードでも示す。 */}
          {item.kind === "note" && countersignBadgeOf(item.note) === "pending" && (
            <span className="micro-result__badge">承認待ち</span>
          )}
          {item.kind === "note" && countersignBadgeOf(item.note) === "approved" && (
            <span className="micro-result__badge micro-result__badge--muted">承認済</span>
          )}
          {/* 疑義照会に回答するまで薬剤部は調剤を止めているので、処方医がカードで気づけるようにする
              (注射は進捗をカードに出しているので、そこで出し分ける)。 */}
          {item.kind === "prescription" && item.inquiryBadge && (
            <span className="micro-result__badge">{item.inquiryBadge}</span>
          )}
          {/* 検体検査は中間報告と、確定後に直した訂正報告をカードで見分けられるようにする。 */}
          {item.kind === "lab-order" && item.reportStatus === "preliminary" && (
            <span className="micro-result__badge">結果:中間報告</span>
          )}
          {item.kind === "lab-order" && item.reportStatus === "corrected" && (
            <span className="micro-result__badge micro-result__badge--muted">
              結果:訂正報告
            </span>
          )}
          {/* 細菌検査の結果が中間報告のうちは、最終化がまだなことをカードでも示す。 */}
          {item.kind === "micro-order" && item.reportStatus === "preliminary" && (
            <span className="micro-result__badge">結果:中間報告</span>
          )}
          {/* 病理は重要度(悪性・悪性疑い)と、中間報告・確定後に直した訂正/追加報告をカードで見分けられるようにする。 */}
          {item.kind === "patho-order" && <PathoImportanceBadge importance={item.reportImportance} />}
          {item.kind === "patho-order" && item.reportStatus === "preliminary" && (
            <span className="micro-result__badge">結果:中間報告</span>
          )}
          {item.kind === "patho-order" && isRevisedReportStatus(item.reportStatus) && (
            <span className="micro-result__badge micro-result__badge--muted">
              {`結果:${reportStatusDisplay(item.reportStatus)}`}
            </span>
          )}
          {/* 検査レポートは暫定報告と、確定後に直した訂正報告をカードで見分けられるようにする。 */}
          {examReport?.reportStatus === "preliminary" && (
            <span className="micro-result__badge">{`${examReport.config.labels.action}:暫定報告`}</span>
          )}
          {examReport?.reportStatus === "amended" && (
            <span className="micro-result__badge micro-result__badge--muted">
              {`${examReport.config.labels.action}:訂正報告`}
            </span>
          )}
          <span className="karte-card__meta">
            {/* 検体検査・放射線検査・生理検査は部門の進捗(依頼済・受付済・実施済・中止)が
                カードだけで分かるよう、時刻・依頼元の先頭に添える。バッジにはせず、
                メタデータの 1 項目として同じ区切りで並べる(理由は .karte-card__status)。 */}
            {status && (
              <>
                <span className={`karte-card__status karte-card__status--${status.code}`}>
                  {status.label}
                </span>
                {cardMeta(item) && <span aria-hidden="true">|</span>}
              </>
            )}
            {cardMeta(item) && <span>{cardMeta(item)}</span>}
          </span>
        </div>
        <span className="karte-card__actions">
          {/* ［決定］化学療法の日オーダーには DO を出さない。複写しても印が付かないので、
              暦にも治療歴にも進捗にも乗らない「化学療法でない抗がん剤オーダー」ができるうえ、
              投与前チェック・アレルギー照合・体格からの再計算をすべて素通りする。
              同じ内容をもう一度出す操作は「次クールの登録」で、レジメン側が持っている
              (docs/chemo-regimen-design.md §8.14 N-13)。 */}
          {!regimenDay &&
            (item.kind === "prescription" ||
              item.kind === "injection" ||
              (isOrderItem(item) && orderKindDefOf(item).doable)) && (
            <button
              type="button"
              className="karte-card__icon-button karte-card__icon-button--labeled"
              title={`DO(この${karteItemKindLabel(item)}を複写して新規登録)`}
              aria-label={`DO(この${karteItemKindLabel(item)}を複写して新規登録)`}
              onClick={() => onDo(item)}
            >
              <CopyIcon />
              <span className="karte-card__icon-label">DO</span>
            </button>
          )}
          {formDocumentId ? (
            <button
              type="button"
              className="karte-card__icon-button karte-card__icon-button--labeled"
              title="PDF を開く"
              aria-label="PDF を開く"
              onClick={() => void openDocumentPdf(formDocumentId)}
            >
              <DocumentIcon />
              <span className="karte-card__icon-label">PDF</span>
            </button>
          ) : item.kind === "note" && isDischargeSummary(item.note) && item.note.status !== "preliminary" ? (
            <a
              className="button karte-card__icon-button karte-card__icon-button--labeled"
              href={dischargeSummaryPdfUrl(item.id)}
              target="_blank"
              rel="noopener"
              title="PDF を開く"
              aria-label="PDF を開く"
            >
              <DocumentIcon />
              <span className="karte-card__icon-label">PDF</span>
            </a>
          ) : item.kind === "qr" &&
            !isFormDocument &&
            (pdfReady ? (
              <a
                className="button karte-card__icon-button karte-card__icon-button--labeled"
                href={questionnaireResponsePdfUrl(item.id)}
                target="_blank"
                rel="noopener"
                title="PDF を開く"
                aria-label="PDF を開く"
              >
                <DocumentIcon />
                <span className="karte-card__icon-label">PDF</span>
              </a>
            ) : (
              <button
                type="button"
                className="karte-card__icon-button karte-card__icon-button--labeled"
                disabled
                title="このテンプレートの帳票レイアウトが未登録です"
                aria-label="PDF を開く(帳票レイアウトが未登録)"
              >
                <DocumentIcon />
                <span className="karte-card__icon-label">PDF</span>
              </button>
            ))}
          <RowMenu
            label={`${cardTitle(item) || karteItemKindLabel(item)} の操作`}
            escapesClipping={menuEscapesClipping}
          >
            {/* バイタル・パス評価・有害事象はカードに中身が全部出るので詳細モーダルを持たない。 */}
            {hasDetailModal(item) && (
              <button type="button" className="row-menu__item" onClick={() => onOpenDetail(item)}>
                詳細表示
              </button>
            )}
            {linkActions && hasDetailModal(item) && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => void copyKarteLink(karteLinkOfItem(item), linkActions.patientId)}
              >
                リンク取得
              </button>
            )}
            {/* 検体検査・細菌検査は、結果が登録済みのオーダーだけ結果内容を開ける。 */}
            {item.kind === "lab-order" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!item.reportId}
                title={item.reportId ? undefined : "この検体検査の結果はまだ登録されていません"}
                onClick={() => onOpenDetail({ kind: "lab-result", id: item.reportId })}
              >
                検査結果表示
              </button>
            )}
            {item.kind === "micro-order" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!item.reportId}
                title={item.reportId ? undefined : "この細菌検査の結果はまだ登録されていません"}
                onClick={() => onOpenDetail({ kind: "micro-result", id: item.reportId })}
              >
                検査結果表示
              </button>
            )}
            {item.kind === "patho-order" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!item.reportId}
                title={item.reportId ? undefined : "この病理検査のレポートはまだ登録されていません"}
                onClick={() => onOpenDetail({ kind: "patho-result", id: item.reportId })}
              >
                レポート表示
              </button>
            )}
            {item.kind === "patho-order" && canRecordPathoCollection(item.status) && (
              <button type="button" className="row-menu__item" onClick={() => setPathoCollectionOpen(true)}>
                {pathoCollectedDateTime(pathoOrderSpecimens(item.itemRequests)) ? "採取修正" : "採取"}
              </button>
            )}
            {/* 病理の検体ラベル(容器ごと)。採取で容器数を直すと、採取の画面からも刷り直す。 */}
            {item.kind === "patho-order" && item.status !== "cancelled" && (
              <a
                className="row-menu__item"
                href={pathoLabelPdfUrl(item.serviceRequest.id ?? "")}
                target="_blank"
                rel="noopener"
              >
                ラベル発行
              </a>
            )}
            {item.kind === "micro-order" && canRecordMicroCollection(item.status) && (
              <button type="button" className="row-menu__item" onClick={() => setMicroCollectionOpen(true)}>
                {microOrderContents(item.itemRequests).specimen.collectedDateTime ? "採取修正" : "採取"}
              </button>
            )}
            {/* 細菌検査の検体ラベル(容器ごと)。病棟が採取のときに刷り、検査室が到着確認で読む。 */}
            {item.kind === "micro-order" && item.status !== "cancelled" && (
              <a
                className="row-menu__item"
                href={microLabelPdfUrl(item.serviceRequest.id ?? "")}
                target="_blank"
                rel="noopener"
              >
                ラベル発行
              </a>
            )}
            {examReport && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!examReport.reportId}
                title={
                  examReport.reportId
                    ? undefined
                    : // 「内視鏡所見レポート」のように種別名で始まる名前には「この内視鏡の」を重ねない。
                      `${
                        examReport.config.labels.report.startsWith(examReport.config.labels.order)
                          ? "この"
                          : `この${examReport.config.labels.order}の`
                      }${examReport.config.labels.report}はまだ登録されていません`
                }
                onClick={() =>
                  onOpenDetail({ kind: examReport.config.detailKind, id: examReport.reportId })
                }
              >
                {`${examReport.config.labels.report}表示`}
              </button>
            )}
            {/* 所見は検査した後にしか書けないので、実施済のときだけ出す。 */}
            {examReport?.completed && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setExamReportOpen(true)}
              >
                {`${examReport.config.labels.report}${examReport.reportId ? "編集" : "登録"}`}
              </button>
            )}
            {/* 副作用は撮影の後に出るので、実施済のときだけ出す。 */}
            {item.kind === "rad-order" && item.status === "completed" && (
              <button type="button" className="row-menu__item" onClick={() => setRadAdverseOpen(true)}>
                副作用記録
              </button>
            )}
            {/* 他科依頼の回答は診療記録なので、専用の詳細ではなく診療記録として開く
                (docs/consult-order-design.md §5)。まだ回答が無い依頼では無効化する。 */}
            {item.kind === "consult-order" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!consultReplyId(item.serviceRequest)}
                title={
                  consultReplyId(item.serviceRequest)
                    ? undefined
                    : "この他科依頼にはまだ回答がありません"
                }
                onClick={() =>
                  onOpenDetail({ kind: "note", id: consultReplyId(item.serviceRequest) })
                }
              >
                回答表示
              </button>
            )}
            {/* チーム依頼の回診記録は診療記録なので、最後の記録を診療記録として開く。 */}
            {item.kind === "team-request" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!teamRequestLastRound(item.serviceRequest).roundId}
                title={teamRequestLastRound(item.serviceRequest).roundId ? undefined : "このチーム依頼にはまだ回診記録がありません"}
                onClick={() => onOpenDetail({ kind: "note", id: teamRequestLastRound(item.serviceRequest).roundId })}
              >
                回診記録表示
              </button>
            )}
            {/* 依頼と治療処方の行き来(docs/radiotherapy-order-design.md §2.5)。参照は治療処方の
                側だけが持つので、依頼側はタイムラインで逆引きしたものを開く。 */}
            {item.kind === "consult-order" &&
              item.radiotherapyOrderIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="row-menu__item"
                  onClick={() => onOpenDetail({ kind: "radiotherapy-order", id })}
                >
                  治療処方表示
                </button>
              ))}
            {item.kind === "radiotherapy-order" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!summarizeRadiotherapyOrder(item.serviceRequest).consultRequest}
                onClick={() => {
                  const consult = summarizeRadiotherapyOrder(item.serviceRequest).consultRequest;
                  if (consult) onOpenDetail({ kind: "consult-order", id: consult.id });
                }}
              >
                依頼表示
              </button>
            )}
            {/* 照射期間中の診察と、そこで見つかった有害事象(CTCAE)の記録(§6.3)。 */}
            {item.kind === "radiotherapy-order" && item.serviceRequest.id && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => onOpenRadiotherapyRecord("review", item.serviceRequest.id ?? "")}
              >
                週次レビュー
              </button>
            )}
            {item.kind === "radiotherapy-order" && item.serviceRequest.id && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => onOpenRadiotherapyRecord("adverse", item.serviceRequest.id ?? "")}
              >
                有害事象
              </button>
            )}
            {item.kind === "radiotherapy-order" && item.serviceRequest.id && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => onOpenRadiotherapyRecord("response", item.serviceRequest.id ?? "")}
              >
                治療効果
              </button>
            )}
            {/* 平文は元テンプレートの項目名と突き合わせて組み立てるので、
                テンプレートが引けたときだけ開ける。 */}
            {item.kind === "qr" && (
              <button
                type="button"
                className="row-menu__item"
                disabled={!item.questionnaire}
                title={item.questionnaire ? undefined : "元テンプレートが見つかりません"}
                onClick={() => setPlainTextOpen(true)}
              >
                平文表示
              </button>
            )}
            {/* 麻酔チャート(術中リアルタイム記録)。入室後に書き始め、実施済では
                振り返りに読むので、その 2 つの進捗でだけ開ける。
                docs/anesthesia-chart-design.md */}
            {item.kind === "surgery-order" &&
              (item.status === "in-progress" || item.status === "completed") && (
                <button
                  type="button"
                  className="row-menu__item"
                  onClick={() => setChartOpen(true)}
                >
                  麻酔チャート
                </button>
              )}
            {/* 輸血の実施入力。製剤を出すのは輸血部門だが投与するのは病棟なので、
                病棟がその場で書けるようカルテからも開ける
                (docs/transfusion-order-design.md §5.1)。出庫していない製剤は
                輸血できないので、出庫済のときだけ出す。 */}
            {item.kind === "transfusion-order" && item.status === "in-progress" && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setPerformOpen(true)}
              >
                実施入力
              </button>
            )}
            {/* 輸血後 24 時間以降に出る遅発性副作用は、実施記録を取り消さずに後から足す。 */}
            {item.kind === "transfusion-order" && item.status === "completed" && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setReactionOpen(true)}
              >
                副作用追記
              </button>
            )}
            {/* どのカードも修正のたびに版が残るので、いつ何が直されたかを辿れるようにする。 */}
            <button
              type="button"
              className="row-menu__item"
              onClick={() => setHistoryOpen(true)}
            >
              変更履歴
            </button>
            {/* 注射の中止。注射は薬剤部・病棟が動く前に「明日からやめる」形で止まる
                ことが多いので、部門画面(注射ワークリストは別タスク)を待たずカルテから
                押せるようにする。実施済(施用した)注射は中止できない。 */}
            {/* 注射の実施入力。施用するのは病棟なので、その場で書けるようカルテから
                開ける(注射ワークリストは別タスク)。中止した注射には出さない。
                1 日に複数回の施用があるので、実施済になっても押せる。 */}
            {item.kind === "injection" && item.status !== "cancelled" && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setInjectionPerformOpen(true)}
              >
                実施入力
              </button>
            )}
            {item.kind === "injection" && hasInfusionCourse(item.performs, item.medicationRequests) && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setInjectionInfusionOpen(true)}
              >
                投与経過
              </button>
            )}
            {item.kind === "injection" && item.performs.length > 0 && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setInjectionRecordsOpen(true)}
              >
                実施記録
              </button>
            )}
            {item.kind === "injection" && canCancelInjection(item.status) && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setInjectionCancel("cancel")}
              >
                中止
              </button>
            )}
            {item.kind === "injection" && canRestoreInjection(item.status) && (
              <button
                type="button"
                className="row-menu__item"
                onClick={() => setInjectionCancel("restore")}
              >
                中止取消
              </button>
            )}
            {item.kind === "immunization" && item.record.status === "completed" && !item.record.transcribed && (
              <ImmunizationScreeningLink
                className="row-menu__item"
                patientId={referenceIdOfType(item.record.immunization.patient?.reference, "Patient")}
                immunizationId={item.id}
              />
            )}
            <button type="button" className="row-menu__item" onClick={() => setJsonOpen(true)}>
              FHIRリソース表示
            </button>
            {/* パス評価の記載はパスタブの評価で書き直す(カードからはその病日の日めくりを開く)。
                評価はアウトカムの記録なので、カードからは消させない。 */}
            {item.kind === "pathway-evaluation" ? (
              <button type="button" className="row-menu__item" onClick={() => onEdit(item)}>
                パス表示
              </button>
            ) : item.kind === "tumor-response" ? (
              // 治療効果の編集・削除は、推移と一緒に見るタブ「治療効果」で行う。
              <button type="button" className="row-menu__item" onClick={() => onEdit(item)}>
                治療効果表示
              </button>
            ) : item.kind === "adverse-event" && !isAdverseEventCause(item.record.treatmentType) ? (
              // 治療の有害事象は治療の側の記録パネルで直す(削除もそこで行う)。
              <button type="button" className="row-menu__item" onClick={() => onEdit(item)}>
                編集
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="row-menu__item"
                  disabled={Boolean(editLockedReason)}
                  title={editLockedReason}
                  onClick={() => onEdit(item)}
                >
                  編集
                </button>
                <button
                  type="button"
                  className="row-menu__item row-menu__item--danger"
                  onClick={handleDelete}
                  // レポートや術前診察が付いたオーダーを消すと、その記録が指す先が無くなる。
                  disabled={deleting || Boolean(examReport?.reportId) || hasAnesthesiaPreop}
                  title={
                    examReport?.reportId
                      ? `${examReport.config.labels.report}があるため削除できません`
                      : hasAnesthesiaPreop
                        ? "術前診察があるため削除できません"
                        : undefined
                  }
                >
                  削除
                </button>
              </>
            )}
          </RowMenu>
        </span>
      </header>

      <ErrorBanner error={deleteError} />
      <ErrorBanner error={documentPdfError} />

      {/* 様式文書は PDF が本体なので、カードには見出しだけを出す(内容は PDF・詳細表示で見る)。 */}
      {!isFormDocument && (
        <CollapsibleBody>
          <KarteCardBody item={item} />
        </CollapsibleBody>
      )}

      {plainTextOpen && item.kind === "qr" && item.questionnaire && (
        <PlainTextModal
          title="平文表示"
          text={questionnaireResponseDocumentText(item.questionnaire, item.response)}
          onClose={() => setPlainTextOpen(false)}
        />
      )}
      {jsonOpen && <KarteCardJsonModal item={item} onClose={() => setJsonOpen(false)} />}
      {injectionPerformOpen && item.kind === "injection" && (
        <InjectionPerformModal
          order={item.serviceRequest}
          medicationRequests={item.medicationRequests}
          performs={item.performs}
          onClose={() => setInjectionPerformOpen(false)}
        />
      )}
      {injectionInfusionOpen && item.kind === "injection" && (
        <InjectionInfusionModal
          order={item.serviceRequest}
          medicationRequests={item.medicationRequests}
          performs={item.performs}
          onClose={() => setInjectionInfusionOpen(false)}
        />
      )}
      {injectionRecordsOpen && item.kind === "injection" && (
        <InjectionPerformListModal
          order={item.serviceRequest}
          medicationRequests={item.medicationRequests}
          performs={item.performs}
          onClose={() => setInjectionRecordsOpen(false)}
        />
      )}
      {injectionCancel && item.kind === "injection" && (
        <InjectionCancelModal
          serviceRequest={item.serviceRequest}
          medicationRequests={item.medicationRequests}
          task={item.task}
          mode={injectionCancel}
          onClose={() => setInjectionCancel(null)}
          onDone={() => setInjectionCancel(null)}
        />
      )}
      {deleteOpen && (
        <KarteDeleteModal
          title={`${karteItemKindLabel(item)}の削除`}
          warning={regimenDeleteWarning}
          onClose={() => setDeleteOpen(false)}
          onDelete={(reason) => {
            stageDeleteReason(karteItemMainReferences(item), reason);
            setDeleteOpen(false);
            onDelete(item);
          }}
        />
      )}
      {injectionDeleteOpen && item.kind === "injection" && (
        <InjectionDeleteModal
          serviceRequest={item.serviceRequest}
          onClose={() => setInjectionDeleteOpen(false)}
          onDeleted={() => {
            setInjectionDeleteOpen(false);
            onDeleted(item);
          }}
        />
      )}
      {historyOpen &&
        (item.kind === "note" ? (
          <ClinicalNoteHistoryModal noteId={item.id} onClose={() => setHistoryOpen(false)} />
        ) : (
          <KarteCardHistoryModal
            item={item}
            renderBody={(version) => <KarteCardVersionView item={version} problemsById={problemsById} />}
            onClose={() => setHistoryOpen(false)}
          />
        ))}
      {chartOpen && item.kind === "surgery-order" && (
        <AnesthesiaChartModal orderId={item.id} onClose={() => setChartOpen(false)} />
      )}
      {microCollectionOpen && item.kind === "micro-order" && (
        <MicroCollectionModal
          serviceRequest={item.serviceRequest}
          itemRequests={item.itemRequests}
          onClose={() => setMicroCollectionOpen(false)}
        />
      )}
      {pathoCollectionOpen && item.kind === "patho-order" && (
        <PathoCollectionModal
          serviceRequest={item.serviceRequest}
          itemRequests={item.itemRequests}
          onClose={() => setPathoCollectionOpen(false)}
        />
      )}
      {examReportOpen && examReport && (
        <ExamReportEntryModal
          config={examReport.config}
          orderId={examReport.order.id ?? ""}
          patientId={examReport.order.subject?.reference?.split("/").pop() ?? ""}
          onClose={() => setExamReportOpen(false)}
        />
      )}
      {radAdverseOpen && item.kind === "rad-order" && (
        <TreatmentRecordModal
          patientId={item.serviceRequest.subject?.reference?.split("/").pop() ?? ""}
          target={{ kind: "rad-adverse", srId: item.serviceRequest.id ?? "" }}
          onClose={() => setRadAdverseOpen(false)}
        />
      )}
      {performOpen && item.kind === "transfusion-order" && (
        <TransfusionPerformModal
          order={item.serviceRequest}
          itemRequests={item.itemRequests}
          task={item.task}
          onClose={() => setPerformOpen(false)}
        />
      )}
      {reactionOpen && item.kind === "transfusion-order" && (
        <TransfusionReactionModal
          orderId={item.serviceRequest.id ?? ""}
          onClose={() => setReactionOpen(false)}
        />
      )}
    </article>
  );
});

// DO・PDF は 1 行に並ぶので、アイコンに短いラベルを添えて幅を詰める。
// それ以外の操作(詳細表示・FHIRリソース表示・編集・削除)はケバブメニューに畳む。

// DO は「前回と同じ処方を起こす」操作なので、複写(2 枚重ね)のアイコンで表す。
function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        {/* 背面の 1 枚。前面に隠れる辺は描かず L 字にする。 */}
        <path d="M10 5.6V3.2a1 1 0 0 0-1-1H3.2a1 1 0 0 0-1 1V9a1 1 0 0 0 1 1h2.4" />
        <rect x="5.6" y="5.6" width="8.2" height="8.2" rx="1" />
      </g>
    </svg>
  );
}

// PDF 出力。角を折った文書のアイコン。
function DocumentIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9.4 2H4.6a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V5.1L9.4 2Z" />
        <path d="M9.3 2.2v3h3" />
      </g>
    </svg>
  );
}

/** 他科依頼の回答(診療記録)の id。まだ回答が無ければ空。 */
function consultReplyId(sr: fhir4.ServiceRequest): string {
  return consultReply(sr).replyId;
}

type KarteDetailItem = Exclude<
  KarteTimelineItem,
  | { kind: "vital" }
  | { kind: "pathway-evaluation" }
  | { kind: "adverse-event" }
  | { kind: "tumor-response" }
  | { kind: "line-drain" }
  | { kind: "implant" }
  | { kind: "immunization" }
>;

function hasDetailModal(item: KarteTimelineItem): item is KarteDetailItem {
  return (
    item.kind !== "vital" &&
    item.kind !== "pathway-evaluation" &&
    item.kind !== "adverse-event" &&
    item.kind !== "tumor-response" &&
    item.kind !== "line-drain" &&
    item.kind !== "implant" &&
    item.kind !== "immunization"
  );
}

// 「リンク取得」で貼るリンク。開き方はカードの詳細モーダルと同じ。
function karteLinkOfItem(item: KarteDetailItem): KarteLink {
  const resourceType =
    item.kind === "note" ? "Composition" : item.kind === "qr" ? "QuestionnaireResponse" : "ServiceRequest";
  return {
    kind: item.kind,
    resourceType,
    id: item.id,
    label: karteLinkLabel(
      item.kind === "qr" ? item.label : karteItemKindLabel(item),
      item.day && karteDayLabel(item.day),
      item.kind !== "qr" && cardTitle(item),
    ),
  };
}

export function KarteCardBody({ item }: { item: KarteTimelineItem }) {
  if (item.kind === "vital") {
    const rows = vitalDisplayRows(item.entry);
    if (rows.length === 0) return <p className="karte-card__empty">測定値がありません。</p>;
    return (
      <dl className="vital-card">
        {rows.map((row) => (
          <div className="vital-card__row" key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    );
  }

  if (item.kind === "note") {
    const sections = noteBodySections(item.note);
    if (sections.length === 0) return <p className="karte-card__empty">本文がありません。</p>;
    return (
      <>
        {sections.map((section, index) => {
          // テンプレート由来のセクションは、記入内容に描き込み済みシェーマ画像が
          // あれば本文の「あり」の印に代えて実物を続けて出す。
          const responseId = sectionResponseId(section);
          return (
            <div className="karte-card__section" key={index}>
              <span className="karte-card__section-title">
                {section.title || sectionTitle(section.code?.coding?.[0]?.code)}
              </span>
              <RichTextView
                html={
                  responseId
                    ? stripSchemaImageNotes(section.text?.div)
                    : (section.text?.div ?? "")
                }
              />
              {responseId && <ResponseSchemaImages responseId={responseId} />}
            </div>
          );
        })}
      </>
    );
  }

  if (item.kind === "prescription") {
    const rps = groupByRp(item.medicationRequests);
    const comment = prescriptionComment(item.serviceRequest);
    if (rps.length === 0) return <p className="karte-card__empty">処方内容がありません。</p>;
    return (
      <>
        {rps.map((rp) => (
          <div className="karte-rp" key={rp.rpNumber}>
            <div className="karte-rp__head">
              <span className="karte-rp__number">{`RP${rp.rpNumber}`}</span>
            </div>
            <ul className="karte-rp__medicines">
              {collapsePromised(rp.medicines).map((entry) => {
                if (entry.kind === "promised") {
                  return (
                    <Fragment key={`promised-${entry.index}`}>
                      <li>
                        <span className="karte-rp__medicine-name">
                          {entry.promised.name}
                          <span className="medicine-caution">約束</span>
                        </span>
                        <span className="karte-rp__medicine-dose">{promisedAmountText(entry.promised)}</span>
                      </li>
                      {entry.lines.map((line) => (
                        <li key={line.orderInRp} className="karte-rp__promised-item">
                          <span>{line.name}</span>
                          {line.dose != null && <span>{doseText(line.amounts ?? {}, line.unit)}</span>}
                        </li>
                      ))}
                    </Fragment>
                  );
                }
                const medicine = entry.line;
                return (
                    <li key={medicine.orderInRp}>
                      <span className="karte-rp__medicine-name">{medicine.name}</span>
                      {medicine.dose != null && (
                        <span className="karte-rp__medicine-dose">
                          {doseText(medicine.amounts ?? {}, medicine.unit)}
                          <PotencyMark potency={medicine.potency} />
                        </span>
                      )}
                      {medicine.substitutionBlock && (
                        <span className="karte-rp__comment">
                          {`（${substitutionBlockMark(medicine.substitutionBlock)}）`}
                        </span>
                      )}
                      {medicine.unevenLabel && (
                        <span className="karte-rp__comment">{`（${medicine.unevenLabel}）`}</span>
                      )}
                      {medicine.comment && (
                        <span className="karte-rp__comment">{`（${medicine.comment}）`}</span>
                      )}
                    </li>
                );
              })}
            </ul>
            {/* 紙の処方箋と同じく、用法は薬剤の後ろに置く。 */}
            <div className="karte-rp__detail">
              <span className="karte-rp__detail-label">用法:</span>
              <span className="karte-rp__usage">
                <span>{rp.usageName ?? "-"}</span>
                {rp.supplementLabel && <span>{rp.supplementLabel}</span>}
                {hasDoseDays(rp.usageCode, rp.basicCategory) && rp.doseDays != null && (
                  <span className="karte-rp__dose">{`${rp.doseDays}日分`}</span>
                )}
                {hasDoseCount(rp.usageCode, rp.basicCategory) && rp.doseCount != null && (
                  <span className="karte-rp__dose">{`${rp.doseCount}回分`}</span>
                )}
                {rp.usageComment && (
                  <span className="karte-rp__comment">{`（${rp.usageComment}）`}</span>
                )}
              </span>
            </div>
            {rp.dispenseInstructionLabel && (
              <div className="karte-rp__detail">
                <span className="karte-rp__detail-label">調剤指示:</span>
                <span className="karte-rp__usage">{rp.dispenseInstructionLabel}</span>
              </div>
            )}
          </div>
        ))}
        {comment && <p className="karte-card__note">{comment}</p>}
      </>
    );
  }

  if (item.kind === "injection") {
    const rps = groupInjectionByRp(item.medicationRequests);
    const comment = injectionComment(item.serviceRequest);
    const dispenseComments = injectionDispenseComments(item.task);
    if (rps.length === 0) return <p className="karte-card__empty">注射内容がありません。</p>;
    return (
      <>
        {rps.map((rp) => (
          <div className="karte-rp" key={rp.rpNumber}>
            <div className="karte-rp__head">
              <span className="karte-rp__number">{`RP${rp.rpNumber}`}</span>
            </div>
            <ul className="karte-rp__medicines">
              {rp.medicines.map((medicine) => (
                <li key={medicine.orderInRp}>
                  <span className="karte-rp__medicine-name">{medicine.name}</span>
                  {medicine.dose != null && (
                    <span className="karte-rp__medicine-dose">
                      {`${medicine.dose}${medicine.unit ?? ""}`}
                      <PotencyMark potency={medicine.potency} />
                    </span>
                  )}
                  {medicine.comment && (
                    <span className="karte-rp__comment">{`（${medicine.comment}）`}</span>
                  )}
                  {medicine.insulinScale && (
                    <span className="insulin-scale-summary">
                      {insulinScaleSummary(medicine.insulinScale, medicine.dose)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <div className="karte-rp__detail">
              <span className="karte-rp__detail-label">用法:</span>
              <span className="karte-rp__usage">
                <span>{injectionUsageSummary(rp) || "-"}</span>
                {rp.usageComment && (
                  <span className="karte-rp__comment">{`（${rp.usageComment}）`}</span>
                )}
              </span>
            </div>
            {rp.times.length > 0 && (
              <div className="karte-rp__detail">
                <span className="karte-rp__detail-label">時刻:</span>
                <span>{injectionTimesLabel(rp.times)}</span>
              </div>
            )}
            <InjectionDispenseNote comment={dispenseComments.get(rp.rpNumber)} />
          </div>
        ))}
        {comment && <p className="karte-card__note">{comment}</p>}
        {item.performs.map((perform) => (
          <InjectionPerformSection perform={perform} key={perform.id} />
        ))}
      </>
    );
  }

  if (isOrderItem(item)) {
    const { Body } = orderKindDefOf(item);
    return <Body item={item} />;
  }

  if (item.kind === "pathway-evaluation") {
    return <PathwayEvaluationCardBody evaluation={item.evaluation} />;
  }

  if (item.kind === "adverse-event") {
    return <AdverseEventCardBody record={item.record} />;
  }

  if (item.kind === "tumor-response") {
    return <TumorResponseCardBody assessment={item.assessment} />;
  }

  if (item.kind === "line-drain") {
    return <LineDrainCardBody record={item.record} />;
  }

  if (item.kind === "implant") {
    return <ImplantCardBody record={item.record} />;
  }

  if (item.kind === "immunization") {
    return <ImmunizationCardBody record={item.record} />;
  }

  if (!item.questionnaire) {
    return (
      <p className="karte-card__empty">
        元テンプレート({item.response.questionnaire})が見つからないため内容を表示できません。
      </p>
    );
  }
  // シェーマ画像は下に実物を出すので、平文の「あり」の印は落とす。
  const schemas = schemaImageRefs(item.response);
  const lines = schemaAnnotatedLines(
    questionnaireResponsePlainText(item.questionnaire, item.response),
  );
  if (lines.length === 0 && schemas.length === 0) {
    return <p className="karte-card__empty">回答がありません。</p>;
  }
  return (
    <>
      {lines.length > 0 && (
        <ul className="karte-qr__lines">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
      <SchemaImageGallery refs={schemas} />
    </>
  );
}

// 変更履歴で見せる 1 版ぶんのカード。カードの見出し(表題・診療日・依頼科・依頼医・プロブレム・
// パス)も版ごとに変わりうるので、本文の前に文字で並べる(差分でも行として比べられるように)。
// 進捗はオーダーの版ではない(部門の Task が持つ)ので出さない。
export function KarteCardVersionView({
  item,
  problemsById,
}: {
  item: KarteTimelineItem;
  problemsById: Map<string, fhir4.Condition>;
}) {
  const problem = itemProblem(item);
  const current = problem ? problemsById.get(problem.conditionId) : undefined;
  const pathway = itemPathway(item);
  return (
    <>
      <div className="karte-card-version__head">
        <div className="karte-card-version__title">
          {[karteDayLabel(item.day), cardTitle(item)].filter(Boolean).join(" ")}
        </div>
        {cardMeta(item) && <div>{cardMeta(item)}</div>}
        {problem && (
          <div>{`プロブレム: ${current ? problemLabel(current) : problem.display || "不明"}`}</div>
        )}
        {pathway && <div>{`パス: ${pathway.name || pathway.code}`}</div>}
      </div>
      <KarteCardBody item={item} />
    </>
  );
}

// 情報が対象とするプロブレムのバッジ。名称は現在のプロブレムから引き直すので、
// 病名を編集しても過去の記録に古い名前が残らない。削除済みのプロブレムは
// リソースに保存してある表示名でフォールバックする。
function ProblemBadge({
  problem,
  problemsById,
}: {
  problem: ProblemRef | null;
  problemsById: Map<string, fhir4.Condition>;
}) {
  if (!problem) return null;

  const current = problemsById.get(problem.conditionId);
  return (
    <span
      className={`karte-card__problem${current ? "" : " karte-card__problem--missing"}`}
      title={current ? "対象プロブレム" : "このプロブレムは削除されています"}
    >
      {current ? problemLabel(current) : `${problem.display || "不明"} (削除済み)`}
    </span>
  );
}

// クリニカルパスのオーダー雛形から出たオーダーに付ける印。パス名は長いので
// バッジは「パス」だけにして、名前はツールチップに回す(docs/clinical-pathway-design.md §5.1)。
function PathwayBadge({ pathway }: { pathway: { code: string; name: string } | null }) {
  if (!pathway) return null;
  return (
    <span
      className="karte-card__problem karte-card__pathway"
      title={`クリニカルパス: ${pathway.name || pathway.code}`}
    >
      パス
    </span>
  );
}

// 1 情報の高さが伸びすぎないよう折りたたむ。溢れているときだけ展開ボタンを出す。
function CollapsibleBody({ children }: { children: ReactNode }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const body = bodyRef.current;
    // 展開中は clientHeight == scrollHeight になるので判定しない
    // (折りたたみボタンが消えてしまう)。
    if (!body || expanded) return;
    const check = () => setOverflowing(body.scrollHeight > body.clientHeight + 1);
    check();
    // 画像の読み込みや折り返しで高さが後から変わる。
    const observer = new ResizeObserver(check);
    observer.observe(body);
    return () => observer.disconnect();
  }, [expanded]);

  return (
    <>
      <div className={`karte-card__body${expanded ? " karte-card__body--expanded" : ""}`} ref={bodyRef}>
        {children}
      </div>
      {overflowing && (
        <button
          type="button"
          className="karte-card__toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "折りたたむ" : "続き表示"}
        </button>
      )}
    </>
  );
}
