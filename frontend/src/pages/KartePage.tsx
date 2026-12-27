import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { documentDraftOfResponse, documentIdOfResponse } from "../fhir/documentFormQuestionnaire";
import {
  useKarteConditions,
  useKarteDayIndex,
  useKarteTemplatesInUse,
  usePatient,
  useOutpatientOrders,
  usePatientTodayOutpatient,
  useStartOutpatientExam,
  useUpdateOutpatientExam,
  type KarteProblemFilter,
  type KarteScope,
  type OutpatientExam,
} from "../api/queries";
import { useReceiptStatus } from "../api/receiptQueries";
import { useCurrentPractitioner } from "../api/authQueries";
import { useOrderContext } from "../hooks/useOrderContext";
import { useEscapeClose } from "../hooks/useEscapeClose";
import { displayJapaneseName } from "../fhir/humanName";
import { isDischargeSummary, isNursingSummary } from "../fhir/clinicalNoteHelpers";
import { BillingSendModal, type BillingSendTarget } from "../components/BillingSendModal";
import { ExamFinishChoiceModal } from "../components/ExamFinishChoiceModal";
import { ErrorBanner } from "../components/ErrorBanner";
import { TruncatedNotice } from "../components/TruncatedNotice";
import { KarteSidePane } from "../components/KarteSidePane";
import { KarteClinicalDashboardTab } from "../components/KarteClinicalDashboardTab";
import { KarteTabPanel, type KartePanelActions } from "../components/KarteTabPanel";
import { KarteProblemList } from "../components/KarteProblemList";
import { KarteProblemSummary } from "../components/KarteProblemSummary";
import { KarteDetailModal } from "../components/KarteCardModals";
import { KarteLinkContext, type KarteLinkActions } from "../components/KarteLinkContext";
import { KartePaneModal, KarteRightPane, type KartePaneState } from "../components/KarteRightPane";
import { switchKartePane } from "../components/kartePaneSwitch";
import { KarteSplitter } from "../components/KarteSplitter";
import { KarteTodayPane } from "../components/KarteTodayPane";
import { KarteImportantDayModal } from "../components/KarteImportantDayModal";
import {
  TreatmentRecordModal,
  type RadiotherapyRecordKind,
  type TreatmentRecordTarget,
} from "../components/TreatmentRecordModal";
import { useKarteImportantDays } from "../api/masterQueries";
import { KARTE_TARGET_ATTR, KarteTimeline } from "../components/KarteTimeline";
import { PatientHeader } from "../components/PatientHeader";
import {
  openKartePane,
  requestKarteForm,
  setKartePanePatient,
  subscribeKarteFormRequest,
} from "../kartePaneChannel";
import {
  problemLabel,
  problemWithDescendantIds,
  splitConditions,
} from "../fhir/conditionHelpers";
import {
  filterKarteGroupsByCard,
  filterKarteGroupsByScope,
  isOrderItem,
  mergeDayIndex,
  preloadedItemDays,
  type KarteCardFilter,
  type KarteScopeFilter,
  type KarteScopeTarget,
  type KarteTimelineItem,
} from "../fhir/karteTimeline";
import {
  KARTE_CARD_PARAM,
  KARTE_DAY_PARAM,
  KARTE_DETAIL_PARAM,
  KARTE_OTHER_TABS,
  KARTE_OPEN_PARAM,
  KARTE_PROBLEM_PARAM,
  KARTE_TAB_PARAM,
  parseKarteOpen,
  KARTE_TABS,
  KARTE_VIEW_PARAM,
  formatKarteCard,
  formatKarteDetail,
  parseKarteCard,
  parseKarteDetail,
  parseKarteTab,
  findKarteTabGroup,
  type KarteDetailTarget,
  type KarteOtherTabKey,
  type KarteTabKey,
} from "../karteUrl";
import { appointmentDepartmentCode, appointmentReceptionNumber } from "../fhir/appointmentHelpers";
import { ExamStartCallModal } from "../components/ExamStartCallModal";
import { useWaitingBoardInUse } from "../api/waitingBoardQueries";
import { receptionCoverageSetKey } from "../fhir/coverageHelpers";
import { encounterAttendingId } from "../fhir/encounterHelpers";
import {
  buildFinishedOutpatientEncounter,
  buildOutpatientEncounter,
  buildPausedOutpatientEncounter,
  buildResumedOutpatientEncounter,
  isExamInProgress,
  isExamPaused,
} from "../fhir/outpatientEncounterHelpers";
import { pendingExamOrderLabels } from "../fhir/outpatientOrderProgressHelpers";
import { displayName } from "../fhir/patientHelpers";
import { isDateOnly, localDay, nowFhirDateTime, today } from "../lib/dates";
import { isAdverseEventCause } from "../fhir/adverseEventHelpers";
import { questionnaireResponseFocusExtension } from "../fhir/questionnaireResponseHelpers";
import { useKarteTimelineFeed } from "../hooks/useKarteTimelineFeed";
import { useKarteReturnTo } from "../returnTo";
import { guardUnsaved } from "../unsavedGuard";
import {
  clampLeftWidthRatio,
  clampTodayMainRatio,
  clampTopRatio,
  readDayListVisible,
  readLeftPaneMode,
  readLeftWidthRatio,
  readProblemListVisible,
  readProblemMode,
  readResolvedProblemsVisible,
  readScopeFilter,
  readSidePaneMode,
  readTodayMainRatio,
  readTodayPaneVisible,
  readTopRatio,
  storeDayListVisible,
  storeLeftPaneMode,
  storeLeftWidthRatio,
  storeProblemListVisible,
  storeProblemMode,
  storeResolvedProblemsVisible,
  storeScopeFilter,
  storeSidePaneMode,
  storeTodayMainRatio,
  storeTodayPaneVisible,
  storeTopRatio,
  type KarteLeftPaneMode,
  type KarteProblemMode,
  type KarteSidePaneMode,
} from "../karteLayout";
import { useDocumentTitle } from "../hooks/useDocumentTitle";

// 患者 1 人のカルテ画面。左ペインで登録済みの情報を参照し、右ペインで登録・編集する。
// 「どのタブで何を開いているか」は URL に持たせる(karteUrl.ts 参照)。

const EMPTY_PANE: KartePaneState = { kind: "empty" };

// 診療日パネルから飛んだ先の枠を強調しておく時間。
const HIGHLIGHT_DURATION_MS = 2000;


interface KartePageProps {
  /**
   * カルテの左ペインだけを別タブに切り離して表示している(サブモニター常駐)。
   * 右ペイン(入力フォーム)と画面を離れるための操作を持たない。
   */
  detached?: boolean;
  /** 切り離した表示で追従している患者。URL より先にこちらが切り替わる。 */
  patientId?: string;
}

export function KartePage({ detached = false, patientId: followedPatientId }: KartePageProps = {}) {
  const params = useParams<{ patientId: string }>();
  const patientId = followedPatientId ?? params.patientId;
  const [searchParams, setSearchParams] = useSearchParams();
  // 「戻る」はカルテを開いた元の一覧へ。遷移元が分からなければ患者検索へ戻す。
  const returnTo = useKarteReturnTo();
  const navigate = useNavigate();

  // 今日の外来で診察中なら、ヘッダから診察を終えられるようにする(一時終了なら再開できる)。
  // 診察前の受付済の予約があれば診察を始められるようにする。どちらも無ければ
  // (入院患者や、外来受付を経ずに開いたカルテ)ボタンは出ない。
  const todayOutpatient = usePatientTodayOutpatient(patientId);
  const outpatientExam = todayOutpatient.data?.exam ?? null;
  const checkedInAppointment = todayOutpatient.data?.checkedInAppointment ?? null;
  const examEncounter = outpatientExam?.encounter;
  const examInProgress = isExamInProgress(examEncounter);
  const updateExam = useUpdateOutpatientExam();
  // 診察日の当日オーダー。未実施の検査があれば診察終了のときに一時終了かどうかを選ばせる。
  const examOrders = useOutpatientOrders(
    examInProgress ? localDay(examEncounter?.period?.start) : "",
    patientId ? [patientId] : [],
  );
  /** 一時終了かどうかの選択に出す未実施の検査オーダー。null なら選択を出していない。 */
  const [pendingExamOrders, setPendingExamOrders] = useState<string[] | null>(null);
  // 重要日設定のモーダルを開いている診療日(YYYY-MM-DD)。
  const [importantDayTarget, setImportantDayTarget] = useState<string | null>(null);
  // 重要日はタイムラインの日付見出しと診療日ペインの両方に出す(本日のカルテのペインには出さない)。
  const importantDays = useKarteImportantDays(patientId);
  const startExam = useStartOutpatientExam();
  const boardInUse = useWaitingBoardInUse();
  const [callPromptOpen, setCallPromptOpen] = useState(false);
  const patient = usePatient(patientId);
  useDocumentTitle(patient.data?.data ? `${displayName(patient.data.data)} カルテ` : undefined);
  // 会計送信はレセコン連携が有効なときだけ。無効なら診察終了でそのまま一覧へ戻る。
  const receiptStatus = useReceiptStatus();
  const [billingTarget, setBillingTarget] = useState<BillingSendTarget | null>(null);

  // 診察が終わったら次に見るのは外来患者一覧なので、どの入口から開いていても
  // そこへ戻す(useKarteReturnTo の戻り先とは別)。
  function leaveKarte() {
    navigate("/outpatients");
  }

  // 会計はレセコン側で 診療日 + 患者 + 診療科 の単位で持つ。診療日は診察を始めた日。
  function billingTargetOf(exam: OutpatientExam): BillingSendTarget {
    return {
      patientId: patientId as string,
      patientName: patient.data?.data
        ? displayName(patient.data.data)
        : (exam.encounter.subject?.display ?? ""),
      performDate: exam.encounter.period?.start?.slice(0, 10) ?? today(),
      departmentCode: exam.appointment
        ? appointmentDepartmentCode(exam.appointment) || undefined
        : undefined,
      practitionerId: encounterAttendingId(exam.encounter),
      coverageSetKey: receptionCoverageSetKey(exam.appointment) || undefined,
    };
  }

  // 外来一覧の診察開始と同じく 1 クリックで現在時刻を記録する。待合表示板を使っていて
  // 受付番号のある受付は、番号を呼び出すかどうかを確認してから書く。
  function handleStartExam() {
    if (!checkedInAppointment) return;
    if (boardInUse && appointmentReceptionNumber(checkedInAppointment)) {
      setCallPromptOpen(true);
      return;
    }
    startExamWith(true);
  }

  function startExamWith(boardCall: boolean) {
    if (!checkedInAppointment) return;
    startExam.mutate(
      buildOutpatientEncounter(checkedInAppointment, patient.data?.data, nowFhirDateTime(), { boardCall }),
      { onSuccess: () => setCallPromptOpen(false) },
    );
  }

  async function handleFinishExam() {
    // 診察中に出したオーダーはこのキャッシュを無効化しないので、押した時点で読み直す。
    const { data } = await examOrders.refetch();
    const pending = pendingExamOrderLabels((patientId && data?.get(patientId)) || []);
    if (pending.length > 0) {
      setPendingExamOrders(pending);
      return;
    }
    if (!window.confirm("診察を終了します。よろしいですか?")) return;
    finishExamNow();
  }

  function finishExamNow() {
    const exam = outpatientExam;
    if (!exam) return;
    updateExam.mutate(
      {
        encounter: buildFinishedOutpatientEncounter(exam.encounter, nowFhirDateTime()),
        appointment: exam.appointment,
        appointmentStatus: exam.appointment ? "fulfilled" : undefined,
      },
      {
        // 診察を終えたその場で会計を送れるようにする。送らずに閉じても外来患者
        // 一覧に戻るだけで、一覧の行からいつでも送り直せる。
        onSuccess: () => {
          if (receiptStatus.data?.enabled) {
            setBillingTarget(billingTargetOf(exam));
            return;
          }
          leaveKarte();
        },
      },
    );
  }

  // 検査を受けに診察室を離れる。次の患者を診るので外来患者一覧へ戻る。
  function pauseExam() {
    if (!examEncounter) return;
    updateExam.mutate(
      { encounter: buildPausedOutpatientEncounter(examEncounter, nowFhirDateTime()) },
      { onSuccess: leaveKarte },
    );
  }

  function handleResumeExam() {
    if (!examEncounter) return;
    updateExam.mutate({ encounter: buildResumedOutpatientEncounter(examEncounter, nowFhirDateTime()) });
  }

  const tab = parseKarteTab(searchParams.get(KARTE_TAB_PARAM));
  const view = searchParams.get(KARTE_VIEW_PARAM) ?? "";
  const detailTarget = parseKarteDetail(searchParams.get(KARTE_DETAIL_PARAM));

  // 分割モードでカルテタブが選ばれているときの下ペインの既定。URL のタブが
  // カルテ以外ならそれをそのまま使うので、モードを往復しても選択は保たれる。
  const [lastOtherTab, setLastOtherTab] = useState<KarteOtherTabKey>("condition");
  const otherTab: KarteOtherTabKey = tab === "karte" ? lastOtherTab : tab;

  // 何かを開く操作だけ履歴に積む(戻るで一覧に戻れる)。タブ切替や閉じる操作で
  // 積むと、戻るを何度も押さないと画面を離れられなくなる。
  const updateParams = useCallback(
    (mutate: (params: URLSearchParams) => void, push = false) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutate(next);
          return next;
        },
        { replace: !push },
      );
    },
    [setSearchParams],
  );

  const selectTab = useCallback(
    (next: KarteTabKey) => {
      // タブが変われば「開いているもの」も意味を失うので一緒に落とす。
      updateParams((params) => {
        params.set(KARTE_TAB_PARAM, next);
        params.delete(KARTE_VIEW_PARAM);
      });
    },
    [updateParams],
  );

  const selectOtherTab = useCallback(
    (next: KarteOtherTabKey) => {
      setLastOtherTab(next);
      selectTab(next);
    },
    [selectTab],
  );

  const selectView = useCallback(
    (next: string | null) => {
      updateParams((params) => {
        if (next) params.set(KARTE_VIEW_PARAM, next);
        else params.delete(KARTE_VIEW_PARAM);
      }, Boolean(next));
    },
    [updateParams],
  );

  const openDetail = useCallback(
    (target: KarteDetailTarget) => {
      updateParams((params) => {
        params.set(KARTE_DETAIL_PARAM, formatKarteDetail(target));
      }, true);
    },
    [updateParams],
  );

  const closeDetail = useCallback(() => {
    updateParams((params) => params.delete(KARTE_DETAIL_PARAM));
  }, [updateParams]);

  // 診療記録の本文に貼ったリンク。オーダー・レポートは詳細モーダルで、詳細モーダルを
  // 持たないファイル・DICOM はそのタブで開く。
  const linkActions = useMemo<KarteLinkActions>(
    () => ({
      patientId: patientId ?? "",
      openLink: (link) => {
        const { kind } = link;
        if (kind === "file" || kind === "imaging") {
          updateParams((params) => {
            params.set(KARTE_TAB_PARAM, kind);
            params.set(KARTE_VIEW_PARAM, link.id);
            params.delete(KARTE_DETAIL_PARAM);
          }, true);
          return;
        }
        openDetail({ kind, id: link.id });
      },
    }),
    [patientId, updateParams, openDetail],
  );

  const [pane, setPane] = useState<KartePaneState>({ kind: "empty" });
  // 別のフォームに替えるときは、書きかけがあれば確かめてから替える。
  const paneRef = useRef(pane);
  useEffect(() => {
    paneRef.current = pane;
  }, [pane]);
  const switchPane = useCallback((next: KartePaneState) => switchKartePane(paneRef.current, next, setPane), []);
  // 右ペインを覆う全画面のタブを開いている間は、フォームをモーダルで出す。
  const [formInModal, setFormInModal] = useState(false);
  // 治療の記録(有害事象・放射線治療の週次レビュー)のモーダル。カードのメニュー・通知のリンクから開く。
  const [treatmentRecord, setTreatmentRecord] = useState<TreatmentRecordTarget | null>(null);

  // 右ペインでフォームを開く。別タブには右ペインが無いので、メインタブに頼んで
  // そちらで開いてもらう(同じ患者を 2 画面で同時に編集させない)。
  const openForm = useCallback(
    (next: KartePaneState) => {
      if (!detached) {
        switchPane(next);
        return;
      }
      if (patientId) requestKarteForm(patientId, next);
    },
    [detached, patientId, switchPane],
  );

  // 別タブに、いまカルテで開いている患者を知らせる。カルテを離れたら患者未指定に戻す。
  useEffect(() => {
    if (detached || !patientId) return;
    setKartePanePatient(patientId);
    return () => setKartePanePatient(null);
  }, [detached, patientId]);

  // 別タブで押された「編集」「DO」をこちらの右ペインで開く。
  useEffect(() => {
    if (detached || !patientId) return;
    return subscribeKarteFormRequest(patientId, (state) => {
      switchPane(state);
      window.focus();
    });
  }, [detached, patientId, switchPane]);

  // 一覧・通知のリンクから右ペインのフォームを開く(退院時サマリー、DPC 様式1、
  // 入退院文書の作成状況からの看護サマリー・入院診療計画書)。放射線治療の週次レビューはモーダルで開く。
  // 一回限りの引数なので、読んだら URL から消す(フォームを URL に載せない方針)。
  const openValue = searchParams.get(KARTE_OPEN_PARAM);
  const openTarget = parseKarteOpen(openValue);
  useEffect(() => {
    if (!openTarget) return;
    if (openTarget.kind === "radiotherapy-review") setTreatmentRecord({ kind: "radiotherapy-review", srId: openTarget.srId });
    else openForm(
      openTarget.kind === "discharge-summary"
        ? { kind: "summary-create", encounterId: openTarget.encounterId }
        : openTarget.kind === "dpc-form1"
          ? { kind: "dpc-form1-create", encounterId: openTarget.encounterId }
          : openTarget.kind === "dpc-coding"
            ? { kind: "dpc-form1-create", encounterId: openTarget.encounterId, tab: "coding" }
          : openTarget.kind === "nursing-summary"
            ? { kind: "nursing-summary-edit", noteId: openTarget.compositionId }
          : openTarget.kind === "nursing-summary-create"
            ? { kind: "nursing-summary-create", encounterId: openTarget.encounterId }
          : openTarget.kind === "admission-plan"
            ? { kind: "admission-plan-create", encounterId: openTarget.encounterId }
          : openTarget.kind === "team-request"
            ? { kind: "team-request-create", teamId: openTarget.teamId }
          : openTarget.kind === "document-template"
            ? { kind: "document-create", templateCode: openTarget.templateCode }
          : openTarget.kind === "questionnaire"
            ? { kind: "qr-create", templateCanonical: openTarget.url }
          : openTarget.kind === "condition-template"
            ? {
                kind: "qr-create",
                templateCanonical: openTarget.url,
                // 表示名はテンプレート登録の側で病名から埋める。
                problem: { conditionId: openTarget.conditionId, display: "" },
              }
          : openTarget.kind === "procedure-template"
            ? {
                kind: "qr-create",
                templateCanonical: openTarget.url,
                partOf: [{ reference: `Procedure/${openTarget.procedureId}` }],
              }
          : openTarget.kind === "observation-template"
            ? {
                kind: "qr-create",
                templateCanonical: openTarget.url,
                partOf: [{ reference: `Observation/${openTarget.observationId}` }],
              }
          : openTarget.kind === "allergy-template"
            ? {
                kind: "qr-create",
                templateCanonical: openTarget.url,
                extension: [questionnaireResponseFocusExtension(`AllergyIntolerance/${openTarget.allergyId}`)],
              }
          : openTarget.kind === "immunization-template"
            ? {
                kind: "qr-create",
                templateCanonical: openTarget.url,
                extension: [questionnaireResponseFocusExtension(`Immunization/${openTarget.immunizationId}`)],
              }
          : openTarget.kind === "order-template"
            ? {
                kind: "qr-create",
                templateCanonical: openTarget.url,
                basedOn: [{ reference: `ServiceRequest/${openTarget.orderId}` }],
              }
          : openTarget.kind === "encounter-template"
            ? { kind: "qr-create", templateCanonical: openTarget.url, encounterId: openTarget.encounterId }
          : openTarget.kind === "questionnaire-response"
            ? { kind: "qr-edit", qrId: openTarget.responseId }
          : openTarget.kind === "document-draft"
            ? { kind: "document-edit", draftResponseId: openTarget.responseId }
          : { kind: "intake-review", responseId: openTarget.responseId },
    );
    updateParams((params) => params.delete(KARTE_OPEN_PARAM));
    // URL から消した時点で openValue は null になる(同じ対象で再発火しない)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openValue]);
  const [mode, setMode] = useState<KarteLeftPaneMode>(() => readLeftPaneMode(detached));
  const [topRatio, setTopRatio] = useState(() => readTopRatio(detached));
  const [leftWidthRatio, setLeftWidthRatio] = useState(readLeftWidthRatio);
  // 左ペインの縦分割(右側に本日のカルテ)。手前側(既存のカルテ・他タブ)の幅の比率。
  // 本日のカルテは記載しながら見るものなので、右ペインの無い別タブには出さない。
  const [todayVisible, setTodayVisible] = useState(() => !detached && readTodayPaneVisible());
  const [todayMainRatio, setTodayMainRatio] = useState(readTodayMainRatio);
  const [dayListVisible, setDayListVisible] = useState(readDayListVisible);
  const [problemListVisible, setProblemListVisible] = useState(readProblemListVisible);
  const [resolvedProblemsVisible, setResolvedProblemsVisible] = useState(
    readResolvedProblemsVisible,
  );
  // 選択中のプロブレム。減光(強調表示)だけの選択は一時的な状態なので URL に載せず、
  // ここに持つ。絞り込み表示は共有できたほうがよいので URL 側(filterProblemId)。
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(null);
  const [problemMode, setProblemMode] = useState<KarteProblemMode>(readProblemMode);
  const [sidePaneMode, setSidePaneMode] = useState<KarteSidePaneMode>(readSidePaneMode);
  // 情報の種別での絞り込み。共有できるよう URL に載せる(プロブレムと同じ扱い)。
  // 値は URL の文字列から作るオブジェクトなので、文字列が変わったときだけ作り直す(描画のたびに
  // 新しくなると、これに依存する絞り込み結果と、それを見る effect が毎回動く)。
  const cardParam = searchParams.get(KARTE_CARD_PARAM);
  const cardFilter = useMemo(() => parseKarteCard(cardParam), [cardParam]);
  // 診療科・記録者での絞り込み。見る人ごとの好みなので URL には載せず端末に覚える。
  const [scopeFilter, setScopeFilter] = useState<KarteScopeFilter>(readScopeFilter);
  // 自科はヘッダーで選択中の診療科、個人はログイン中の医療従事者と突き合わせる。
  const orderContext = useOrderContext();
  const {
    practitionerId: loginPractitionerId,
    practitioner: loginPractitioner,
    practitionerLoading,
  } = useCurrentPractitioner();
  const scopeTarget = useMemo<KarteScopeTarget>(
    () => ({
      departmentId: orderContext.departmentId,
      practitionerId: loginPractitionerId ?? "",
      practitionerName: loginPractitioner ? displayJapaneseName(loginPractitioner.name) : "",
    }),
    [orderContext.departmentId, loginPractitionerId, loginPractitioner],
  );
  // 自科・個人はサーバー検索で絞る(ページングと診療日ペインが絞り込み後の件数で進む)。
  // 診療科を選んでいない自科は絞らずに読み、下の filterKarteGroupsByScope が空にする。
  // 個人は、ログイン中の医療従事者を読み終えるまで取得を始めない(氏名でも突き合わせるため)。
  const timelineScope = useMemo<KarteScope>(() => {
    if (scopeFilter === "department") {
      return orderContext.departmentId
        ? { kind: "department", departmentId: orderContext.departmentId }
        : null;
    }
    if (scopeFilter !== "self") return null;
    if (practitionerLoading) return undefined;
    return {
      kind: "practitioner",
      practitionerId: scopeTarget.practitionerId,
      practitionerName: scopeTarget.practitionerName,
    };
  }, [scopeFilter, orderContext.departmentId, practitionerLoading, scopeTarget]);
  // 絞り込み中のプロブレム。これがあれば「関連する記録のみ表示」の状態。
  const filterProblemId = searchParams.get(KARTE_PROBLEM_PARAM);
  // 減光と絞り込みのどちらであれ、いま選ばれているプロブレム。
  const activeProblemId = filterProblemId ?? selectedProblemId;
  const splitRef = useRef<HTMLDivElement>(null);
  const vsplitRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);

  // カルテは 2 ペインで横幅を使うため、この画面だけ #root の幅制限を外す。
  useEffect(() => {
    document.body.classList.add("karte-wide");
    return () => document.body.classList.remove("karte-wide");
  }, []);

  const {
    conditions,
    error: conditionsError,
    isPending: conditionsPending,
  } = useKarteConditions(patientId);

  // プロブレムは一覧表示と、タイムラインのバッジを最新の名称に解決するのに使う。
  const problems = useMemo(() => splitConditions(conditions).problems, [conditions]);
  const problemsById = useMemo(
    () => new Map(problems.map((problem) => [problem.id ?? "", problem])),
    [problems],
  );

  // 選択中のプロブレムと、その下位プロブレム。親を選んだら子に紐付く情報も
  // 同じ扱いにする(合併症を含めた経過を 1 つの軸で追えるようにするため)。
  const activeProblemIds = useMemo(
    () => (activeProblemId ? problemWithDescendantIds(problems, activeProblemId) : null),
    [problems, activeProblemId],
  );

  // タイムラインに渡す絞り込み。下位プロブレムまで含めるので、プロブレムの取得が
  // 終わるまでは undefined(取得を始めない)にして、絞り込み前の並びが一瞬見えたり
  // 直後に読み直しになったりしないようにする。
  const timelineProblemIds = useMemo<KarteProblemFilter>(() => {
    if (!filterProblemId) return null;
    if (conditionsPending) return undefined;
    return [...(activeProblemIds ?? [filterProblemId])].sort();
  }, [filterProblemId, conditionsPending, activeProblemIds]);

  const feed = useKarteTimelineFeed(patientId, timelineProblemIds, timelineScope);
  const { timeline, loadMore, loadToken, isLoading, isFetchingMore } = feed;
  // 診療日ペイン用の全診療日。タイムラインのページングとは別に日付だけを読み切る
  // ので、スクロール(読み込み状況)に関係なく過去の日付まで最初から並ぶ。
  const dayIndex = useKarteDayIndex(patientId, timelineProblemIds, timelineScope);

  // 選択中のプロブレムは、診療記録を新規登録するときの対象の初期値にする。
  const selectedProblem = useMemo(() => {
    const condition = activeProblemId ? problemsById.get(activeProblemId) : undefined;
    return condition
      ? { conditionId: condition.id ?? "", display: problemLabel(condition) }
      : undefined;
  }, [activeProblemId, problemsById]);

  // 種別の絞り込み。開くときだけ履歴に積む(切替・解除で積むと戻るのたびに絞り込みが
  // 戻ってしまう)。
  const selectCardFilter = useCallback(
    (next: KarteCardFilter | null) => {
      updateParams((params) => {
        if (next) params.set(KARTE_CARD_PARAM, formatKarteCard(next));
        else params.delete(KARTE_CARD_PARAM);
      }, Boolean(next) && !cardFilter);
    },
    [updateParams, cardFilter],
  );

  const selectScopeFilter = useCallback((scope: KarteScopeFilter) => {
    setScopeFilter(scope);
    storeScopeFilter(scope);
  }, []);

  const selectSidePaneMode = useCallback(
    (mode: KarteSidePaneMode) => {
      setSidePaneMode(mode);
      storeSidePaneMode(mode);
      // 診療日に切り替えたら絞り込みは解除する(絞り込みの操作は種別ペインでしか
      // できないので、見えないところで効いたままにしない)。
      if (mode === "days") selectCardFilter(null);
    },
    [selectCardFilter],
  );

  // 絞り込み中は必ず種別を表示する。URL(?card=...)で開いたときも、なぜ絞り込まれて
  // いるのかがペインを見れば分かる。
  const effectiveSidePaneMode: KarteSidePaneMode = cardFilter ? "categories" : sidePaneMode;
  // 左ペインの種別に並べるテンプレート。タイムラインと同じ絞り込みで、種別を出しているときだけ読む。
  const templatesInUse = useKarteTemplatesInUse(
    patientId,
    timelineProblemIds,
    timelineScope,
    dayListVisible && effectiveSidePaneMode === "categories",
  );

  // 絞り込みの解除。選択そのものも落とす(帯のチップだけ選ばれたまま残ると、
  // 何も起きていないのに選択中に見える)。
  const clearProblemFilter = useCallback(() => {
    updateParams((params) => params.delete(KARTE_PROBLEM_PARAM));
    setSelectedProblemId(null);
  }, [updateParams]);

  // プロブレムのチップ。絞り込み中は表示対象の切り替え、そうでなければモードに従う。
  const handleSelectProblem = useCallback(
    (conditionId: string | null) => {
      if (!conditionId) {
        if (filterProblemId) clearProblemFilter();
        else setSelectedProblemId(null);
        return;
      }
      if (problemMode === "filter" || filterProblemId) {
        // 絞り込みを開くのは「何かを開く」操作なので履歴に積む(戻ると減光に戻る)。
        // 対象の差し替えでは積まない(チップを次々押すたびに履歴が伸びるため)。
        updateParams(
          (params) => params.set(KARTE_PROBLEM_PARAM, conditionId),
          !filterProblemId,
        );
      } else {
        setSelectedProblemId(conditionId);
      }
    },
    [filterProblemId, problemMode, updateParams, clearProblemFilter],
  );

  // ケバブメニューでの見せ方の切り替え。選択中のプロブレムがあれば、その場で
  // 減光 ⇔ 絞り込みを移し替える。
  const handleChangeProblemMode = useCallback(
    (next: KarteProblemMode) => {
      setProblemMode(next);
      storeProblemMode(next);
      if (next === "filter" && !filterProblemId && selectedProblemId) {
        updateParams((params) => params.set(KARTE_PROBLEM_PARAM, selectedProblemId), true);
      } else if (next === "dim" && filterProblemId) {
        updateParams((params) => params.delete(KARTE_PROBLEM_PARAM));
        setSelectedProblemId(filterProblemId);
      }
    },
    [filterProblemId, selectedProblemId, updateParams],
  );

  // プロブレムと自科・個人の絞り込みはサーバー検索で済んでいる。ここで残るのは種別と、
  // 全件読んであるパス評価の自科・個人。ページングの判定(カットオフ・pending)より後に行う。判定は
  // 読み込み済みの全データで決まるので、ここで件数が減っても読み進みには影響しない。
  const filteredGroups = useMemo(() => {
    const byCard = cardFilter ? filterKarteGroupsByCard(timeline.groups, cardFilter) : timeline.groups;
    return filterKarteGroupsByScope(byCard, scopeFilter, scopeTarget);
  }, [timeline.groups, cardFilter, scopeFilter, scopeTarget]);

  // 診療日ペインに出す全日付。読み込み済みの日はタイムラインの項目付き。
  const dayEntries = useMemo(
    () =>
      mergeDayIndex(
        filteredGroups,
        // パス評価・有害事象は全部読んであるので、その日付も診療日ペインに最初から並べる。
        [
          ...dayIndex.days,
          ...preloadedItemDays(
            {
              pathwayEvaluations: feed.pathwayEvaluations,
              adverseEvents: feed.adverseEvents,
              tumorResponses: feed.tumorResponses,
              lineDrains: feed.lineDrains,
              implants: feed.implants,
              immunizations: feed.immunizations,
            },
            cardFilter,
            scopeFilter,
            scopeTarget,
          ),
        ],
        timeline.cutoff,
      ),
    [
      filteredGroups,
      dayIndex.days,
      timeline.cutoff,
      cardFilter,
      feed.pathwayEvaluations,
      feed.adverseEvents,
      feed.tumorResponses,
      feed.lineDrains,
      feed.implants,
      feed.immunizations,
      scopeFilter,
      scopeTarget,
    ],
  );

  // 本日のカルテのペインに出す 1 日分。オーダーの本流は開始日が今日以前のものを新しい順に
  // 読むので、本日の分は常に最初のページに入っている(追加読み込みを待つ必要が無い)。
  // 種別の絞り込み(左端のペイン)は左のタイムラインを絞るためのものなので、ここには
  // 効かせない。サーバー検索で絞るプロブレムと自科・個人は、ここにも効く。
  const todayDay = today();
  const todayGroup = useMemo(
    () => timeline.groups.find((group) => group.day === todayDay),
    [timeline.groups, todayDay],
  );

  // 診療日パネルからタイムラインの該当位置へ飛ぶ。scrollIntoView はページ側も
  // スクロールさせてしまうため、タイムラインのスクロール位置だけを動かす。
  // behavior: "smooth" はアニメーションが抑制された環境で無視され、移動そのものが
  // 起きないことがあるため使わない。
  // 飛んだ先がどれか分かるよう、移動先の枠を一定時間だけ強調する。
  const timelineRef = useRef<HTMLDivElement>(null);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  const alignTargetToTop = useCallback((key: string) => {
    const container = timelineRef.current;
    const target = container?.querySelector(`[${KARTE_TARGET_ATTR}="${key}"]`);
    if (!container || !target) return false;
    container.scrollTop +=
      target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    return true;
  }, []);
  const scrollToTarget = useCallback(
    (key: string) => {
      if (!alignTargetToTop(key)) return;
      setHighlightKey(key);
      window.clearTimeout(highlightTimer.current);
      highlightTimer.current = window.setTimeout(() => setHighlightKey(null), HIGHLIGHT_DURATION_MS);
    },
    [alignTargetToTop],
  );
  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);

  // 読み込み済みの末尾に近い日は、下の内容が足りず枠の上端まで動かせない。強調している間に
  // 続きが読み足されたら揃え直す。自分でスクロールを始めたら強調ごとやめる。
  useEffect(() => {
    const container = timelineRef.current;
    if (!container || !highlightKey) return;
    alignTargetToTop(highlightKey);
    const release = () => setHighlightKey(null);
    container.addEventListener("wheel", release, { passive: true });
    container.addEventListener("touchmove", release, { passive: true });
    return () => {
      container.removeEventListener("wheel", release);
      container.removeEventListener("touchmove", release);
    };
  }, [highlightKey, filteredGroups, alignTargetToTop]);

  // タイムラインの先頭に見えている日。診療日ペインのその行に色を付ける。スクロールのたびに
  // 日の見出し(section)を上から見て、下端がまだ枠の上端より下にある最初の日を取る。
  // requestAnimationFrame は使わない(隠れたタブで止まり、更新が来なくなる)。
  const [currentDayKey, setCurrentDayKey] = useState<string | null>(null);
  useEffect(() => {
    const container = timelineRef.current;
    if (!container) return;
    function update() {
      if (!container) return;
      const top = container.getBoundingClientRect().top;
      const sections = container.querySelectorAll<HTMLElement>(`section[${KARTE_TARGET_ATTR}]`);
      let key: string | null = null;
      for (const section of sections) {
        if (section.getBoundingClientRect().bottom > top + 1) {
          key = section.getAttribute(KARTE_TARGET_ATTR);
          break;
        }
      }
      setCurrentDayKey(key);
    }
    update();
    container.addEventListener("scroll", update, { passive: true });
    return () => container.removeEventListener("scroll", update);
  }, [filteredGroups, tab, mode, todayVisible]);

  // 本日のカルテのペインを出していないときは、カルテを本日の位置で開く。タイムラインは
  // 新しい日が上(日付未定・先の予定・本日・過去の順)なので、先の予定があると本日が下に
  // 隠れる。本日の項目が無ければ、本日より前で最も新しい日にする。患者ごと、および
  // タブ表示で他のタブからカルテタブに切り替えるたびに 1 回だけで、先読み(日付未定・
  // 先の予定)と最初のページが揃ってから合わせる(後から上に日が足されてずれないように)。
  // 開いた位置なので、飛んだときの強調はしない。
  const initialScrollPatient = useRef<string | null>(null);
  const timelineReady = feed.ready;
  useLayoutEffect(() => {
    if (mode === "tabs" && tab !== "karte") {
      initialScrollPatient.current = null;
      return;
    }
    if (!patientId || initialScrollPatient.current === patientId || !timelineReady) return;
    const container = timelineRef.current;
    if (!container) return;
    initialScrollPatient.current = patientId;
    if (todayVisible) return;
    const target = filteredGroups.find((group) => isDateOnly(group.day) && group.day <= todayDay);
    const element = target && container.querySelector(`[${KARTE_TARGET_ATTR}="${target.day}"]`);
    if (!element) return;
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top;
  }, [mode, tab, patientId, timelineReady, todayVisible, filteredGroups, todayDay]);

  // 診療日ペインは全日付を出すので、まだ読み込んでいない日も選べる。その場合は
  // 該当の日が表示範囲に入るまで自動で読み進めてから飛ぶ。scroll はクリック
  // (飛ぶ)か展開だけ(項目を出す)かの区別。nearest は、その日に項目が無ければ
  // それより前で最も新しい日へ飛ぶ(受診歴のように項目の有無を知らずに日を指すとき)。
  const [pendingDay, setPendingDay] = useState<{ key: string; scroll: boolean; nearest?: boolean } | null>(null);

  // 読み込みの進行(loadToken の変化)のたびに最新の loadMore を呼ぶための ref
  // (KarteTimeline と同じ理由。effect の依存を安定させる)。
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;

  useEffect(() => {
    if (!pendingDay) return;
    // 他のタブから飛ぶときはカルテが描かれ、最初のページが揃うのを待つ。
    if (!timelineReady || (mode === "tabs" && tab !== "karte")) return;
    const day = pendingDay.key === "no-date" ? "" : pendingDay.key;
    const target = pendingDay.nearest
      ? filteredGroups.find((group) => isDateOnly(group.day) && group.day <= day)?.day
      : pendingDay.key;
    // カットオフより新しければ、その日は既に表示範囲(項目が無ければ無いことも確定)。
    const loaded = timeline.cutoff === undefined || day > timeline.cutoff;
    if (loaded && (target || !timeline.hasMore)) {
      // インデックスと実データが食い違って項目の無い日は、スクロール先が無いので
      // 何もせず終わる(scrollToTarget が対象なしを無視する)。
      if (pendingDay.scroll) scrollToTarget(target ?? pendingDay.key);
      setPendingDay(null);
    } else if (timeline.hasMore) {
      loadMoreRef.current();
    } else {
      setPendingDay(null);
    }
  }, [
    pendingDay,
    loadToken,
    timeline.cutoff,
    timeline.hasMore,
    scrollToTarget,
    timelineReady,
    mode,
    tab,
    filteredGroups,
  ]);

  // タブの中(受診歴)からタイムラインのその日へ飛ぶ。上下分割ならカルテは見えているので
  // 下ペインのタブは替えない。
  const openDay = useCallback(
    (day: string) => {
      if (mode === "tabs") selectTab("karte");
      setPendingDay({ key: day, scroll: true, nearest: true });
    },
    [mode, selectTab],
  );

  // カルテの外から日を指定して開いたときの一回限りの引数。読んだら URL から消す。
  const dayParam = searchParams.get(KARTE_DAY_PARAM);
  useEffect(() => {
    if (!dayParam) return;
    setPendingDay({ key: dayParam, scroll: true, nearest: true });
    updateParams((params) => params.delete(KARTE_DAY_PARAM));
  }, [dayParam, updateParams]);

  // 診療日ペインからの移動。項目キー(kind:id)は読み込み済みの日にしか並ばないので
  // そのまま飛ぶ。日付は未読のことがあるので、読み込みを待ち合わせる上の effect に
  // 委ねる(読み込み済みでも即座に同じ結果になる)。
  const handleSideSelect = useCallback(
    (key: string) => {
      if (key.includes(":")) scrollToTarget(key);
      else setPendingDay({ key, scroll: true });
    },
    [scrollToTarget],
  );

  // 未読の日が展開されたときの読み込み。スクロールはしない。
  const handleLoadDay = useCallback((key: string) => {
    // クリック(飛ぶ)の待ち合わせ中に同じ日を展開しても、飛ぶ方を取り消さない。
    setPendingDay((prev) => (prev?.key === key ? prev : { key, scroll: false }));
  }, []);

  // パスタブの日めくりでその病日を開く。handleEdit の同一性を保つため ref で最新を呼ぶ。
  const openPathwayDay = useCallback(
    (applyId: string, eventId: string) => {
      setLastOtherTab("pathway");
      updateParams((params) => {
        params.set(KARTE_TAB_PARAM, "pathway");
        params.set(KARTE_VIEW_PARAM, `${applyId}~day@${eventId}`);
      }, true);
    },
    [updateParams],
  );
  const openPathwayDayRef = useRef(openPathwayDay);
  openPathwayDayRef.current = openPathwayDay;

  // 3 つのハンドラはカード(memo)に渡すので同一性を保つ。openForm は患者が変わるまで同一。
  const handleEdit = useCallback((item: KarteTimelineItem) => {
    if (item.kind === "note") {
      openForm(
        isDischargeSummary(item.note)
          ? { kind: "summary-edit", noteId: item.id }
          : isNursingSummary(item.note)
            ? { kind: "nursing-summary-edit", noteId: item.id }
            : { kind: "note-edit", noteId: item.id },
      );
    }
    else if (item.kind === "prescription") openForm({ kind: "prescription-edit", srId: item.id });
    else if (item.kind === "injection") openForm({ kind: "injection-edit", srId: item.id });
    else if (isOrderItem(item)) openForm({ kind: `${item.kind}-edit`, srId: item.id });
    // バイタルの id は 1 回の測定を束ねる identifier。
    else if (item.kind === "vital") openForm({ kind: "vital-edit", entryId: item.id });
    // パス評価はパスタブの日めくりでその病日を開く(記載はそこから評価で書き直す)。
    else if (item.kind === "pathway-evaluation") openPathwayDayRef.current(item.evaluation.applyId, item.evaluation.eventId);
    // 治療効果は推移と一緒に見るので、カードからはタブ「治療効果」を開く(編集もそこで行う)。
    else if (item.kind === "tumor-response") selectTab("tumor-response");
    // 有害事象は治療の側の記録のモーダル(そのクール・その治療処方の一覧と編集)で直す。
    // 右ペインで登録した有害事象(原因が薬剤・オーダー・その他)は、登録と同じ右ペインで直す。
    else if (item.kind === "adverse-event") {
      const { record } = item;
      if (isAdverseEventCause(record.treatmentType)) openForm({ kind: "adverse-event-edit", observationId: record.id });
      else {
        setTreatmentRecord(
          record.treatmentType === "radiotherapy"
            ? { kind: "radiotherapy-adverse", srId: record.treatmentSrId }
            : record.treatmentType === "rad"
              ? { kind: "rad-adverse", srId: record.treatmentSrId }
              : { kind: "regimen-adverse", regimenSrId: record.treatmentSrId, cycle: record.cycle ?? 1 },
        );
      }
    }
    else if (item.kind === "line-drain") openForm({ kind: "line-drain-edit", procedureId: item.id });
    else if (item.kind === "implant") openForm({ kind: "implant-edit", procedureId: item.id });
    else if (item.kind === "immunization") openForm({ kind: "immunization-edit", immunizationId: item.id });
    else if (item.kind === "qr" && documentIdOfResponse(item.response)) {
      // 様式文書は文書の側(右ペインの文書編集)で直す。回答だけを直すと PDF と食い違うため。
      openForm({ kind: "document-edit", documentId: documentIdOfResponse(item.response) as string });
    }
    // 様式文書の下書きは、同じ文書編集で開き直す(「作成」で PDF を作って文書にする)。
    else if (item.kind === "qr" && documentDraftOfResponse(item.response)) {
      openForm({ kind: "document-edit", draftResponseId: item.id });
    }
    else openForm({ kind: "qr-edit", qrId: item.id });
  }, [openForm, selectTab]);

  // DO(複写して新規登録)。種別ごとの登録フォームを、複写元を指して開く。
  const handleDo = useCallback((item: KarteTimelineItem) => {
    if (item.kind === "prescription") openForm({ kind: "prescription-create", sourceSrId: item.id });
    else if (item.kind === "injection") openForm({ kind: "injection-create", sourceSrId: item.id });
    else if (isOrderItem(item)) openForm({ kind: `${item.kind}-create`, sourceSrId: item.id });
  }, [openForm]);

  // 開いている情報が消えたら、それを見ている UI も閉じる。
  const handleDeleted = useCallback(
    (item: KarteTimelineItem) => {
      setPane((current) => {
        const openId =
          current.kind === "note-edit" || current.kind === "summary-edit" || current.kind === "nursing-summary-edit"
            ? current.noteId
            : current.kind === "prescription-edit" ||
                current.kind === "injection-edit" ||
                current.kind === "lab-order-edit" ||
                current.kind === "micro-order-edit" ||
                current.kind === "patho-order-edit" ||
                current.kind === "rad-order-edit" ||
                current.kind === "physio-order-edit" ||
                current.kind === "endoscopy-order-edit" ||
                current.kind === "treatment-order-edit" ||
                current.kind === "surgery-order-edit" ||
                current.kind === "meal-order-edit" ||
                current.kind === "transfusion-order-edit" ||
                current.kind === "rehab-order-edit" ||
                current.kind === "dialysis-order-edit" ||
                current.kind === "radiotherapy-order-edit" ||
                current.kind === "nutrition-guidance-order-edit" ||
                current.kind === "medication-guidance-order-edit" ||
                current.kind === "medical-management-order-edit" ||
                current.kind === "consult-order-edit" ||
                current.kind === "team-request-edit" ||
                current.kind === "nursing-order-edit"
              ? current.srId
              : current.kind === "qr-edit"
                ? current.qrId
                : current.kind === "adverse-event-edit"
                  ? current.observationId
                  : current.kind === "document-edit" && item.kind === "qr"
                    ? current.draftResponseId === item.id ||
                      (current.documentId !== undefined && documentIdOfResponse(item.response) === current.documentId)
                      ? item.id
                      : undefined
                    : undefined;
        return openId === item.id ? { kind: "empty" } : current;
      });
      if (detailTarget?.kind === item.kind && detailTarget.id === item.id) closeDetail();
    },
    [detailTarget, closeDetail],
  );

  // 放射線治療の有害事象・週次レビュー・治療効果はモーダルで開く(治療の評価なので右ペインは使わない)。
  const openRadiotherapyRecord = useCallback(
    (kind: RadiotherapyRecordKind, srId: string) =>
      setTreatmentRecord(
        kind === "review"
          ? { kind: "radiotherapy-review", srId }
          : kind === "response"
            ? { kind: "tumor-response", treatment: { type: "radiotherapy", srId } }
            : { kind: "radiotherapy-adverse", srId },
      ),
    [],
  );

  // タブの中から右ペイン・詳細モーダルを開くための操作の束(KarteTabPanel)。
  const examEncounterId = examEncounter?.id;
  const panelActions = useMemo<KartePanelActions>(
    () => ({
      openForm,
      setFormInModal,
      openDetail,
      openDay,
      selectedProblem,
      examEncounterId,
      timeline: { onEdit: handleEdit, onDo: handleDo, onDeleted: handleDeleted, onOpenRadiotherapyRecord: openRadiotherapyRecord },
    }),
    [openForm, openDetail, openDay, selectedProblem, examEncounterId, handleEdit, handleDo, handleDeleted, openRadiotherapyRecord],
  );

  function toggleDayList() {
    const next = !dayListVisible;
    setDayListVisible(next);
    storeDayListVisible(next);
  }

  function toggleProblemList() {
    const next = !problemListVisible;
    setProblemListVisible(next);
    storeProblemListVisible(next);
  }

  function toggleResolvedProblems() {
    const next = !resolvedProblemsVisible;
    setResolvedProblemsVisible(next);
    storeResolvedProblemsVisible(next);
  }

  function toggleTodayPane() {
    const next = !todayVisible;
    setTodayVisible(next);
    storeTodayPaneVisible(next);
  }

  function toggleMode() {
    const next = mode === "split" ? "tabs" : "split";
    setMode(next);
    storeLeftPaneMode(next, detached);
  }

  if (!patientId) return null;

  const paneInModal = formInModal && !detached && pane.kind !== "empty";

  const karteBody = (
    <div className="karte-left__karte">
      {/* プロブレムリストはタブを切り替えても隠れないよう、カルテ本体の上に常時置く。 */}
      <KarteProblemList
        problems={problems}
        selectedId={activeProblemId}
        onSelect={handleSelectProblem}
        visible={problemListVisible}
        onToggleVisible={toggleProblemList}
        resolvedVisible={resolvedProblemsVisible}
        onToggleResolved={toggleResolvedProblems}
        mode={problemMode}
        onChangeMode={handleChangeProblemMode}
        filterActive={Boolean(filterProblemId)}
      />
      <div
        className={`karte-left__body${dayListVisible ? "" : " karte-left__body--daylist-hidden"}`}
      >
      <KarteSidePane
        entries={dayEntries}
        onSelect={handleSideSelect}
        onLoadDay={handleLoadDay}
        loadingKey={pendingDay?.key ?? null}
        currentKey={currentDayKey}
        importantDays={importantDays.data}
        mode={effectiveSidePaneMode}
        onModeChange={selectSidePaneMode}
        filter={cardFilter}
        onFilterChange={selectCardFilter}
        templates={{
          questionnaires: templatesInUse.data ?? [],
          isPending: templatesInUse.isPending,
          isError: templatesInUse.isError,
        }}
        scope={scopeFilter}
        onScopeChange={selectScopeFilter}
        visible={dayListVisible}
        onToggleVisible={toggleDayList}
      />
      <div className="karte-left__timeline">
        {/* 絞り込みの見出しはスクロール領域の外に置き、遡っても見えるようにする。
            種別の絞り込みは左端のペインで状態が見えて解除もできるので、ここには出さない。 */}
        {filterProblemId && (
          <KarteProblemSummary
            condition={problemsById.get(filterProblemId)}
            problems={problems}
            loading={conditionsPending}
            groups={filteredGroups}
            hasMore={timeline.hasMore}
            onClear={clearProblemFilter}
          />
        )}
        <ErrorBanner error={feed.errors.notes} />
        <ErrorBanner error={feed.errors.prescriptions} />
        <ErrorBanner error={feed.errors.pendingOrders} />
        <TruncatedNotice show={feed.pendingOrdersTruncated}>
          予定のオーダーが多いため、日付未定と今日より後の一部を表示できていません。
        </TruncatedNotice>
        <ErrorBanner error={feed.errors.responses} />
        <ErrorBanner error={feed.errors.pathwayEvaluations} />
        <ErrorBanner error={feed.errors.adverseEvents} />
        <ErrorBanner error={feed.errors.tumorResponses} />
        <ErrorBanner error={feed.errors.lineDrains} />
        <ErrorBanner error={feed.errors.implants} />
        <ErrorBanner error={feed.errors.immunizations} />
        <ErrorBanner error={conditionsError} />
        <KarteTimeline
          groups={filteredGroups}
          // 3 ソースのうち一部だけ届いた段階でも、出せるものは出す。
          isLoading={isLoading && timeline.groups.length === 0}
          hasMore={timeline.hasMore}
          isFetchingMore={isFetchingMore}
          loadToken={loadToken}
          onLoadMore={loadMore}
          onEdit={handleEdit}
          onDo={handleDo}
          onOpenDetail={openDetail}
          onOpenRadiotherapyRecord={openRadiotherapyRecord}
          onDeleted={handleDeleted}
          containerRef={timelineRef}
          problemsById={problemsById}
          selectedProblemIds={activeProblemIds}
          highlightKey={highlightKey}
          emptyMessage={
            filterProblemId
              ? "このプロブレムに紐付く診療情報がありません。"
              : cardFilter
                ? "この種別の診療情報がありません。"
                : scopeFilter === "department"
                  ? "自科の診療情報がありません。"
                  : scopeFilter === "self"
                    ? "自分が記録した診療情報がありません。"
                    : undefined
          }
          importantDays={importantDays.data}
          onSetImportantDay={setImportantDayTarget}
        />
      </div>
      </div>
    </div>
  );

  // view は選択中のタブに属する値なので、そのタブを描くときだけ渡す。
  function renderTabPanel(key: KarteOtherTabKey) {
    if (!patientId) return null;
    // 診療ダッシュボードはカードの中に他のタブ(KarteTabPanel)を置くので、ここで直接描く。
    if (key === "clinical-dashboard") {
      return (
        <KarteClinicalDashboardTab
          patientId={patientId}
          view={tab === key ? view : ""}
          onViewChange={selectView}
          actions={panelActions}
        />
      );
    }
    return (
      <KarteTabPanel
        tab={key}
        patientId={patientId}
        view={tab === key ? view : ""}
        onViewChange={selectView}
        actions={panelActions}
      />
    );
  }

  // タブ行の右端に置く分割の切り替え。左右の分割(本日のカルテ)と上下の分割。
  const tabActions = (
    <div className="karte-tabs__actions">
      {!detached && patientId && <KarteOpenPaneButton patientId={patientId} />}
      {!detached && <KarteTodayToggleButton visible={todayVisible} onToggle={toggleTodayPane} />}
      <KarteModeToggleButton mode={mode} onToggle={toggleMode} />
    </div>
  );

  // 左ペインの中身(縦分割していないときはこれだけ)。上下分割のときはカルテと
  // 他タブをこの中でまとめて持つので、縦分割を足しても組み方は変わらない。
  const leftMain =
    mode === "tabs" ? (
      <>
        <KarteTabs tabs={KARTE_TABS} active={tab} onSelect={selectTab} trailing={tabActions} />
        {tab === "karte" ? karteBody : renderTabPanel(tab)}
      </>
    ) : (
      // 上: カルテ / 下: それ以外のタブ。タブ行は操作対象の下ペイン側に置く。
      <div className="karte-left__split" ref={splitRef}>
        <div className="karte-left__split-top" style={{ flexBasis: `${topRatio * 100}%` }}>
          {karteBody}
        </div>
        <KarteSplitter
          containerRef={splitRef}
          orientation="horizontal"
          ratio={topRatio}
          label="カルテと他タブの高さ"
          onChange={(ratio) => setTopRatio(clampTopRatio(ratio))}
          onChangeEnd={(ratio) => storeTopRatio(ratio, detached)}
        />
        <div className="karte-left__split-bottom">
          <KarteTabs
            tabs={KARTE_OTHER_TABS}
            active={otherTab}
            onSelect={selectOtherTab}
            trailing={tabActions}
          />
          {renderTabPanel(otherTab)}
        </div>
      </div>
    );

  const todayPane = (
    <KarteTodayPane
      group={todayGroup}
      day={todayDay}
      isLoading={isLoading && timeline.groups.length === 0}
      onEdit={handleEdit}
      onDo={handleDo}
      onOpenDetail={openDetail}
      onOpenRadiotherapyRecord={openRadiotherapyRecord}
      onDeleted={handleDeleted}
      problemsById={problemsById}
      selectedProblemIds={activeProblemIds}
    />
  );

  return (
    <KarteLinkContext.Provider value={linkActions}>
      <div className="page karte-page">
        {/* 見出しは置かず、患者情報と戻るボタンを 1 行にまとめて縦幅を左右のペインに回す。 */}
        <div className="karte-page__header">
          <PatientHeader patientId={patientId} cds />
          {!detached && examInProgress && (
            <button
              type="button"
              disabled={updateExam.isPending || examOrders.isFetching}
              onClick={() => guardUnsaved(() => void handleFinishExam())}
            >
              診察終了
            </button>
          )}
          {!detached && isExamPaused(examEncounter) && (
            <button type="button" disabled={updateExam.isPending} onClick={handleResumeExam}>
              診察再開
            </button>
          )}
          {!detached && checkedInAppointment && (
            <button type="button" disabled={startExam.isPending} onClick={handleStartExam}>
              診察開始
            </button>
          )}
          {!detached && (
            <Link to={returnTo} className="button">
              ← 戻る
            </Link>
          )}
        </div>
        <ErrorBanner error={updateExam.error ?? (callPromptOpen ? null : startExam.error)} />
        {callPromptOpen && checkedInAppointment && (
          <ExamStartCallModal
            receptionNumber={appointmentReceptionNumber(checkedInAppointment)}
            patientName={patient.data?.data ? displayName(patient.data.data) : ""}
            pending={startExam.isPending}
            error={startExam.error}
            onStart={startExamWith}
            onClose={() => setCallPromptOpen(false)}
          />
        )}

        {/* 左右の幅はカスタムプロパティで渡す。狭い画面では CSS 側で縦積みに切り替える
            ため、grid-template-columns 自体はインラインで上書きしない。 */}
        <div
          className={`karte-layout${detached ? " karte-layout--pane" : ""}`}
          ref={layoutRef}
          style={{ "--karte-left-ratio": leftWidthRatio } as CSSProperties}
        >
          <section
            className={`karte-left${mode === "split" ? " karte-left--split" : ""}${
              todayVisible ? " karte-left--today" : ""
            }`}
          >
            {todayVisible ? (
              // 左ペインの縦分割。手前に既存のカルテ(上下分割ならその一式)、
              // 奥に本日のカルテを単独のペインとして並べる。
              <div
                className="karte-left__vsplit"
                ref={vsplitRef}
                style={{ "--karte-today-main-ratio": todayMainRatio } as CSSProperties}
              >
                <div className="karte-left__vsplit-main">{leftMain}</div>
                <KarteSplitter
                  containerRef={vsplitRef}
                  orientation="vertical"
                  ratio={todayMainRatio}
                  label="カルテと本日のカルテの幅"
                  onChange={(ratio) => setTodayMainRatio(clampTodayMainRatio(ratio))}
                  onChangeEnd={storeTodayMainRatio}
                />
                {todayPane}
              </div>
            ) : (
              leftMain
            )}
          </section>

          {!detached && (
            <>
              <KarteSplitter
                containerRef={layoutRef}
                orientation="vertical"
                ratio={leftWidthRatio}
                label="左ペインと右ペインの幅"
                onChange={(ratio) => setLeftWidthRatio(clampLeftWidthRatio(ratio))}
                onChangeEnd={storeLeftWidthRatio}
              />

              <KarteRightPane
                patientId={patientId}
                state={paneInModal ? EMPTY_PANE : pane}
                selectedProblem={selectedProblem}
                onStateChange={setPane}
              />
            </>
          )}
        </div>

        {paneInModal && <KartePaneModal patientId={patientId} state={pane} onStateChange={setPane} />}

        {/* 詳細モーダルはタイムラインの読み込み位置に依存しないよう、対象を ID で
            受け取って自分で取得する(古い記録の URL を直接開いても表示できる)。 */}
        {detailTarget && (
          <KarteDetailModal
            patientId={patientId}
            target={detailTarget}
            problemsById={problemsById}
            onEditOrder={(kind, srId) => {
              closeDetail();
              switchPane({ kind: kind === "injection" ? "injection-edit" : "prescription-edit", srId });
            }}
            onClose={closeDetail}
          />
        )}
        {treatmentRecord && (
          <TreatmentRecordModal
            patientId={patientId}
            target={treatmentRecord}
            onClose={() => setTreatmentRecord(null)}
          />
        )}
        {pendingExamOrders && (
          <ExamFinishChoiceModal
            pendingOrders={pendingExamOrders}
            onPause={() => {
              setPendingExamOrders(null);
              pauseExam();
            }}
            onFinish={() => {
              setPendingExamOrders(null);
              finishExamNow();
            }}
            onCancel={() => setPendingExamOrders(null)}
          />
        )}
        {importantDayTarget && (
          <KarteImportantDayModal
            patientId={patientId}
            day={importantDayTarget}
            current={importantDays.data?.get(importantDayTarget)}
            setByName={scopeTarget.practitionerName || null}
            onClose={() => setImportantDayTarget(null)}
          />
        )}
        {/* 診察終了の直後だけ出す。閉じたら(送っても送らなくても)外来患者一覧へ。 */}
        {billingTarget && (
          <BillingSendModal
            target={billingTarget}
            onClose={() => {
              setBillingTarget(null);
              leaveKarte();
            }}
          />
        )}
      </div>
    </KarteLinkContext.Provider>
  );
}

// タブ行。右端に左ペインの表示モード切替ボタンを置く。
// 患者情報・診療情報・検査結果のタブはタブ行に並べず、それぞれ 1 つの
// ドロップダウンにまとめる(タブ行の幅と行数を増やさない)。
function KarteTabs<K extends string>({
  tabs,
  active,
  onSelect,
  trailing,
}: {
  tabs: ReadonlyArray<{ key: K; label: string }>;
  active: K;
  onSelect: (key: K) => void;
  trailing: ReactNode;
}) {
  return (
    <div className="karte-tabs">
      <div className="karte-tabs__list" role="tablist">
        {tabs.map((item) => {
          const group = findKarteTabGroup(item.key);
          if (group) {
            // グループはまとめて 1 つ。先頭のタブの位置にだけ描く。
            const groupTabs = group.keys
              .map((key) => tabs.find((tab) => tab.key === (key as string)))
              .filter((tab): tab is { key: K; label: string } => tab != null);
            if (item.key !== groupTabs[0]?.key) return null;
            return (
              <KarteTabGroup
                key={item.key}
                label={group.label}
                tabs={groupTabs}
                active={active}
                onSelect={onSelect}
              />
            );
          }
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active === item.key}
              className={`karte-tabs__tab${active === item.key ? " karte-tabs__tab--active" : ""}`}
              onClick={() => onSelect(item.key)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {trailing}
    </div>
  );
}

// まとめたタブのドロップダウン。ヘッダーメニュー(HoverMenu)と同様にマウスオーバーで
// 開き、メニューで配下のタブを選ぶ。タブ名はグループ名固定で、キーボード操作向けに
// クリックでも開閉する。
function KarteTabGroup<K extends string>({
  label,
  tabs,
  active,
  onSelect,
}: {
  label: string;
  tabs: ReadonlyArray<{ key: K; label: string }>;
  active: K;
  onSelect: (key: K) => void;
}) {
  const [open, setOpen] = useState(false);
  // タブ行(.karte-tabs__list)は overflow-x: auto なので、中に absolute で開くと
  // クリップされる。トリガーの位置から fixed で開いてはみ出せるようにする。
  // 位置計算前の初期値も fixed + 不可視にする: 一瞬でも absolute で描くと
  // タブ行に横スクロールバーが出て行の高さが押し上がったままになる。
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({
    position: "fixed",
    visibility: "hidden",
  });
  const ref = useRef<HTMLDivElement>(null);
  const activeTab = tabs.find((item) => item.key === active);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = ref.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    // トリガーとの間に隙間があるとマウス移動中に mouseleave で閉じてしまうため接して開く。
    setMenuStyle({ position: "fixed", top: rect.bottom, left: rect.left, right: "auto" });
  }, [open]);

  useEscapeClose(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    // fixed で置くのでスクロールに追従できない。開いたまま動かす使い方はしないので閉じる。
    function close() {
      setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <div
      className="karte-tabs__group"
      ref={ref}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeTab != null}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`karte-tabs__tab${activeTab ? " karte-tabs__tab--active" : ""}`}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
        <span className="karte-tabs__caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div
          className="row-menu__items karte-tabs__menu"
          role="menu"
          style={menuStyle}
          onClick={() => setOpen(false)}
        >
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitemradio"
              aria-checked={item.key === active}
              className="row-menu__item"
              onClick={() => onSelect(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// 左ペインを別タブで開く。サブモニターに出しっぱなしにして参照するための表示で、
// 開いたあとはメインタブのカルテに追従する。
function KarteOpenPaneButton({ patientId }: { patientId: string }) {
  const label = "左ペインを別タブで開く";
  return (
    <button
      type="button"
      className="karte-tabs__mode"
      title={label}
      aria-label={label}
      onClick={() => openKartePane(patientId)}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        {/* 枠の外へ出ていく矢印で「別のタブに出す」を表す。 */}
        <path
          d="M8.5 2.5h-6v11h11v-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M10.5 2.5h3v3M13.5 2.5 8 8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

// 左ペインの縦分割(本日のカルテ)の切り替え。上下分割のボタンと並べて置く。
function KarteTodayToggleButton({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  const label = visible ? "本日のカルテのペインを閉じる" : "本日のカルテを右に並べる";
  return (
    <button
      type="button"
      className={`karte-tabs__mode${visible ? " karte-tabs__mode--active" : ""}`}
      aria-pressed={visible}
      title={label}
      aria-label={label}
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <rect
          x="1.5"
          y="2.5"
          width="13"
          height="11"
          rx="1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        {/* 分割中は 1 枚に戻すアイコン、通常時は左右に割るアイコンを出す。 */}
        {!visible && <path d="M10 2.5v11" stroke="currentColor" strokeWidth="1.2" />}
      </svg>
    </button>
  );
}

function KarteModeToggleButton({
  mode,
  onToggle,
}: {
  mode: KarteLeftPaneMode;
  onToggle: () => void;
}) {
  const isSplit = mode === "split";
  return (
    <button
      type="button"
      className={`karte-tabs__mode${isSplit ? " karte-tabs__mode--active" : ""}`}
      aria-pressed={isSplit}
      title={isSplit ? "カルテと他タブを切り替え表示にする" : "カルテと他タブを上下に並べる"}
      aria-label={isSplit ? "カルテと他タブを切り替え表示にする" : "カルテと他タブを上下に並べる"}
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <rect
          x="1.5"
          y="2.5"
          width="13"
          height="11"
          rx="1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        {/* 分割中は 1 枚に戻すアイコン、通常時は上下に割るアイコンを出す。 */}
        {!isSplit && <path d="M1.5 8h13" stroke="currentColor" strokeWidth="1.2" />}
      </svg>
    </button>
  );
}
