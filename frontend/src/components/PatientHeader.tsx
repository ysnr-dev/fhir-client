import { Link } from "react-router-dom";
import { usePatientCautions } from "../api/masterQueries";
import {
  useActiveAllergies,
  useActiveFlags,
  useBloodType,
  useLabInfectionResults,
  useManualInfections,
  usePatient,
  usePathwayApplications,
  usePathwayLastDates,
  usePatientAdmission,
  usePatientEmergency,
  useRegimenApplications,
  useActiveDialysisOrders,
  useLatestDryWeight,
  usePatientLineDrains,
  usePatientImplants,
  useEarlyWarningSettings,
  useLatestEarlyWarning,
} from "../api/queries";
import { ReceiptUnregisteredMark } from "./PatientRegistration";
import { bloodTypeUnconfirmedLabel } from "../fhir/bloodTypeHelpers";
import { dateTimeLabel } from "../lib/dates";
import {
  bandAtLeast,
  earlyWarningText,
  news2ItemsText,
  news2MissingText,
} from "../fhir/earlyWarningHelpers";
import { bloodTypeLabel } from "../fhir/transfusionOrderHelpers";
import {
  emergencyBedName,
  emergencyStatusLabel,
  emergencyTriageLevel,
  isProvisionalPatient,
  jtasLabel,
} from "../fhir/emergencyEncounterHelpers";
import type { PatientCaution } from "../api/masterClient";
import { regimenStatusLabel } from "../fhir/regimenOrderHelpers";
import { summarizeDialysisOrder } from "../fhir/dialysisOrderHelpers";
import { daysInsertedLabel, isOverWarnDays, lineDrainLabel } from "../fhir/lineDrainHelpers";
import { useLineDrainTypes } from "../api/masterQueries";
import { shortDate, today } from "../lib/dates";
import { HAS_LAB_MAPPED_TYPES, summarizeInfections } from "../fhir/infectionHelpers";
import {
  ageWithMonthsLabel,
  displayKana,
  displayName,
  genderLabel,
} from "../fhir/patientHelpers";
import { CautionPictogram } from "./icons/cautionPictograms";
import { useIntakeResponses } from "../api/intakeQueries";
import { formatKarteOpen, KARTE_OPEN_PARAM } from "../karteUrl";
import {
  AllergyPictogramBadges,
  CautionPictogramBadges,
  HEADER_PICTOGRAM_SIZE,
  InfectionPictogramBadge,
} from "./PatientPictograms";
import { PathwayNameLinks } from "./PathwayNameLinks";
import { PictogramPopover, PopoverRows } from "./PictogramPopover";
import { AdvisoryRulePictogram } from "./AdvisoryRulePictogram";
import { CdsPictogram } from "./CdsPictogram";

interface PatientHeaderProps {
  patientId: string | undefined;
  /** 外部の判断支援(CDS Hooks)のカードを帯に出す(カルテだけ)。 */
  cds?: boolean;
}

export function PatientHeader({ patientId, cds = false }: PatientHeaderProps) {
  const patient = usePatient(patientId);
  // 入院中なら居場所を添える(外来のときは項目ごと出さない)。
  const admission = usePatientAdmission(patientId);
  // 救急に滞在中なら JTAS・状態・ベッドを添える。
  const emergency = usePatientEmergency(patientId);
  const p = patient.data?.data;
  if (!p) return null;

  // 「東3階病棟 301号室」。どの床かまでは出さない。
  const admissionPlace = admission.data
    ? [admission.data.wardName, admission.data.roomName].filter(Boolean).join(" ")
    : "";

  const kana = displayKana(p);
  const age = p.birthDate ? ageWithMonthsLabel(p.birthDate) : undefined;
  const birth = p.birthDate ? `${p.birthDate}${age ? `（${age}）` : ""}` : "-";
  // 死亡は「その患者に今からオーダーを出してよいか」に直結するので帯に出す。
  const deceasedDate = p.deceasedDateTime?.slice(0, 10) ?? "";
  const deceased = deceasedDate || p.deceasedBoolean === true;
  // 使用言語・通訳の要否は帯に出さない。窓口で毎回見るものではなく、帯の横幅は
  // 患者番号・氏名・生年月日・在院場所と、注意のピクトグラムに使う。
  // プロファイルタブの「使用言語」で読む(通訳必要もそこに出る)。

  return (
    <div className="patient-header">
      <span className="patient-header__item">
        <span className="patient-header__label">患者番号</span>
        <span className="patient-header__value">
          {p.identifier?.[0]?.value ?? "-"} <ReceiptUnregisteredMark patient={p} />
        </span>
      </span>
      <span className="patient-header__item">
        <span className="patient-header__label">氏名</span>
        <span className="patient-header__value patient-header__value--name">
          {isProvisionalPatient(p) && <span className="emergency__provisional">仮</span>}{" "}
          {displayName(p)}
        </span>
      </span>
      {kana && (
        <span className="patient-header__item">
          <span className="patient-header__label">カナ</span>
          <span className="patient-header__value">{kana}</span>
        </span>
      )}
      <span className="patient-header__item">
        <span className="patient-header__label">生年月日</span>
        <span className="patient-header__value">{birth}</span>
      </span>
      <span className="patient-header__item">
        <span className="patient-header__label">性別</span>
        <span className="patient-header__value">{genderLabel(p.gender)}</span>
      </span>
      {deceased && (
        <span className="patient-header__item">
          <span className="patient-header__label">死亡</span>
          <span className="patient-header__value patient-header__value--deceased">
            {deceasedDate || "あり"}
          </span>
        </span>
      )}
      <BloodType patientId={patientId} />
      {admissionPlace && (
        <span className="patient-header__item">
          <span className="patient-header__label">入院</span>
          <span className="patient-header__value">{admissionPlace}</span>
        </span>
      )}
      {emergency.data && <EmergencyStay encounter={emergency.data} />}
      <Pathways patientId={patientId} />
      <PatientPictogramStrip patientId={patientId} cds={cds} />
    </div>
  );
}

interface PictogramProps {
  patientId: string | undefined;
  size?: number;
  /** true なら吹き出しを body 直下に出す(PictogramPopover を参照)。 */
  portal?: boolean;
  /**
   * 施設の規則と外部の判断支援(CDS Hooks)のカードも出す。カルテだけ true にする。一覧の患者ドロワーの帯で
   * 規則の評価や外部のサービスの呼び出しを患者ごとに走らせないため、既定は出さない。
   */
  cds?: boolean;
}

/**
 * 1 人ぶんのピクトグラム(注意・アレルギー・感染症・化学療法・早期警告)を取得して並べる。
 * 患者帯と一覧の患者ドロワーで使う。
 */
export function PatientPictogramStrip(props: PictogramProps) {
  return (
    <>
      <CautionPictograms {...props} />
      <AllergyPictograms {...props} />
      <InfectionPictogram {...props} />
      <ChemotherapyPictogram {...props} />
      <DialysisPictogram {...props} />
      <LineDrainPictogram {...props} />
      <EarlyWarningPictogram {...props} />
      <IntakePictogram {...props} />
      {props.cds && <AdvisoryRulePictogram {...props} />}
      {props.cds && <CdsPictogram {...props} />}
    </>
  );
}

/**
 * 有効な注意のピクトグラム。取得だけここで行い、描画は PatientPictograms に任せる
 * (病棟マップと同じ見た目にするため)。体内にある植込み機器は「体内金属」の図柄にまとめる。
 */
function CautionPictograms({ patientId, size, portal }: PictogramProps) {
  const { flags } = useActiveFlags(patientId);
  const cautions = usePatientCautions();
  const implants = usePatientImplants(patientId);
  const currentImplants = (implants.data ?? []).filter((r) => r.status === "in-progress");

  if (!patientId || (flags.length === 0 && currentImplants.length === 0)) return null;

  const cautionsByCode = new Map<string, PatientCaution>(
    (cautions.data?.items ?? []).map((c) => [c.code, c]),
  );
  return (
    <CautionPictogramBadges
      flags={flags}
      cautionsByCode={cautionsByCode}
      patientId={patientId}
      size={size}
      portal={portal}
      implants={currentImplants}
    />
  );
}

/**
 * 進行中のクリニカルパスの名前。［決定］帯が横に長くなるので名前だけを出す(病日・評価はパスタブで読む)。
 * 名前からカルテのパスタブをその適用の日めくりで開く。終了・中止した適用は出さない。
 */
function Pathways({ patientId }: { patientId: string | undefined }) {
  const applications = usePathwayApplications(patientId);
  const running = (applications.data?.applications ?? []).filter((a) => a.status === "active");
  const lastDates = usePathwayLastDates(running.map((a) => a.id));
  if (!patientId || running.length === 0) return null;

  return (
    <span className="patient-header__item">
      <span className="patient-header__label">パス</span>
      <span className="patient-header__value patient-header__pathways">
        <PathwayNameLinks patientId={patientId} applications={running} lastDates={lastDates.data} />
      </span>
    </span>
  );
}

/** 陽性の感染症のピクトグラム(手入力 + 検査由来)。 */
function InfectionPictogram({ patientId, size, portal }: PictogramProps) {
  const manual = useManualInfections(patientId);
  const lab = useLabInfectionResults(patientId, HAS_LAB_MAPPED_TYPES);

  if (!patientId) return null;

  return (
    <InfectionPictogramBadge
      rows={summarizeInfections(manual.observations, lab.observations)}
      patientId={patientId}
      size={size}
      portal={portal}
    />
  );
}

/**
 * 化学療法中のピクトグラム(§7.6 E-8)。適用中・休止中のレジメンがあるときだけ出す。
 *
 * 抗がん剤の曝露対策・血管外漏出の観察・易感染への配慮は、化学療法タブを開かなくても
 * 分かっている必要があるので帯に置く。中身(レジメン名・クール・状態)は吹き出しで読む。
 * 完了・中止した適用は出さない(いまの状態ではないため。治療歴は化学療法タブで読む)。
 */
/** 留置中の留置物(docs/line-drain-design.md §4.4)。警告日数を超えたものがあれば警告色。 */
function LineDrainPictogram({ patientId, size = HEADER_PICTOGRAM_SIZE, portal }: PictogramProps) {
  const lineDrains = usePatientLineDrains(patientId);
  const types = useLineDrainTypes();

  if (!patientId) return null;

  const current = (lineDrains.data ?? []).filter((r) => r.status === "in-progress");
  if (current.length === 0) return null;

  const todayValue = today();
  const over = current.some((r) => isOverWarnDays(r, types, todayValue));
  const label = current.map((r) => `${lineDrainLabel(r)} ${daysInsertedLabel(r, todayValue)}`).join(" / ");

  return (
    <span className="patient-header__item patient-header__cautions">
      <PictogramPopover
        label={label}
        className={over ? "patient-header__caution--line-drain-over" : "patient-header__caution--line-drain"}
        icon={<CautionPictogram pictogram="line-drain" size={size} />}
        count={current.length}
        portal={portal}
      >
        <PopoverRows
          rows={current.map((record) => ({
            key: record.id,
            name: lineDrainLabel(record),
            tags: [
              {
                label: daysInsertedLabel(record, todayValue),
                tone: isOverWarnDays(record, types, todayValue) ? ("danger" as const) : undefined,
              },
            ],
            details: [record.deviceLabel],
          }))}
        />
        <Link className="patient-header__popover-link" to={`/patients/${patientId}/karte?tab=line-drain`}>
          留置物を開く
        </Link>
      </PictogramPopover>
    </span>
  );
}

function ChemotherapyPictogram({ patientId, size = HEADER_PICTOGRAM_SIZE, portal }: PictogramProps) {
  const applications = useRegimenApplications(patientId);

  if (!patientId) return null;

  const running = (applications.data?.applications ?? []).filter(
    (a) => a.status === "active" || a.status === "on-hold",
  );
  if (running.length === 0) return null;

  const label = running.map((a) => `化学療法: ${a.name}（${regimenStatusLabel(a.status)}）`).join(" / ");

  return (
    <span className="patient-header__item patient-header__cautions">
      <PictogramPopover
        label={label}
        className="patient-header__caution--chemo"
        icon={<CautionPictogram pictogram="chemotherapy" size={size} />}
        count={running.length}
        portal={portal}
      >
        <PopoverRows
          rows={running.map((application) => ({
            key: application.id,
            name: application.name,
            tags: [
              {
                label: regimenStatusLabel(application.status),
                tone: application.status === "on-hold" ? ("warning" as const) : undefined,
              },
            ],
            details: [
              [
                `開始 ${application.startDate}`,
                application.plannedCycles !== null ? `予定 ${application.plannedCycles} クール` : "継続",
              ].join(" ・ "),
            ],
          }))}
        />
        <Link className="patient-header__popover-link" to={`/patients/${patientId}/karte?tab=chemo`}>
          化学療法タブを開く
        </Link>
      </PictogramPopover>
    </span>
  );
}

/** 透析中(今日に効いている透析オーダーがある)。穿刺する腕や曜日は吹き出しで読む。 */
function DialysisPictogram({ patientId, size = HEADER_PICTOGRAM_SIZE, portal }: PictogramProps) {
  const orders = useActiveDialysisOrders(patientId);
  const dryWeight = useLatestDryWeight(orders.data?.length ? patientId : undefined);

  if (!patientId) return null;
  const running = (orders.data ?? []).map((order) => ({ id: order.id, summary: summarizeDialysisOrder(order) }));
  if (running.length === 0) return null;

  const label = running.map(({ summary }) => `透析: ${summary.modalityShort}`).join(" / ");

  return (
    <span className="patient-header__item patient-header__cautions">
      <PictogramPopover
        label={label}
        className="patient-header__caution--dialysis"
        icon={<CautionPictogram pictogram="dialysis" size={size} />}
        count={running.length}
        portal={portal}
      >
        <PopoverRows
          rows={running.map(({ id, summary }, index) => ({
            key: id ?? String(index),
            name: summary.modalityDisplay,
            details: [
              [summary.scheduleLabel, summary.periodLabel].filter(Boolean).join(" ・ "),
              summary.accessLabel,
              dryWeight.data ? `DW ${dryWeight.data.value}kg(${shortDate(dryWeight.data.date)})` : "",
            ],
          }))}
        />
      </PictogramPopover>
    </span>
  );
}

/**
 * 早期警告(直近 3 日の最新の NEWS2 が中以上)。悪化の兆しは経過表を開かなくても分かっている必要があるので
 * 帯に置く。中身(点数・項目別の点・測定日時)は吹き出しで読む。
 */
function EarlyWarningPictogram({ patientId, size = HEADER_PICTOGRAM_SIZE, portal }: PictogramProps) {
  const settings = useEarlyWarningSettings();
  const latest = useLatestEarlyWarning(patientId, settings.enabled);
  const score = latest.data;
  if (!patientId || !settings.enabled || !score || !bandAtLeast(score.band, "medium")) return null;

  const items = news2ItemsText(score.items);
  const missing = news2MissingText(score.missing);
  return (
    <span className="patient-header__item patient-header__cautions">
      <PictogramPopover
        label={`早期警告: ${earlyWarningText(score)}`}
        className={`patient-header__caution--ews-${score.band}`}
        icon={<CautionPictogram pictogram="early-warning" size={size} />}
        portal={portal}
      >
        <PopoverRows
          rows={[
            {
              key: "news2",
              name: earlyWarningText(score),
              details: [dateTimeLabel(score.at), items, missing ? `欠測: ${missing}` : ""],
            },
          ]}
        />
        <Link className="patient-header__popover-link" to={`/patients/${patientId}/karte?tab=flowsheet`}>
          経過表タブを開く
        </Link>
      </PictogramPopover>
    </span>
  );
}

/**
 * 取込待ちの Web 問診。患者が答えた回答は職員が取り込むまでカルテに無いので、診察の前に気付けるよう帯に置く。
 * 吹き出しの回答を押すと右ペインの取込が開く。
 */
function IntakePictogram({ patientId, size = HEADER_PICTOGRAM_SIZE, portal }: PictogramProps) {
  const responses = useIntakeResponses(patientId);
  const pending = responses.data ?? [];
  if (!patientId || pending.length === 0) return null;
  return (
    <span className="patient-header__item patient-header__cautions">
      <PictogramPopover
        label={`取込待ちの問診 ${pending.length} 件`}
        className="patient-header__caution--intake"
        icon={<CautionPictogram pictogram="intake" size={size} />}
        count={pending.length}
        portal={portal}
      >
        <ul className="patient-header__popover-list">
          {pending.map((item) => (
            <li key={item.id}>
              <Link
                className="patient-header__popover-link"
                to={`/patients/${patientId}/karte?${KARTE_OPEN_PARAM}=${encodeURIComponent(formatKarteOpen({ kind: "intake", responseId: item.id }))}`}
              >
                問診を取り込む({dateTimeLabel(item.submitted_at)})
              </Link>
            </li>
          ))}
        </ul>
      </PictogramPopover>
    </span>
  );
}

/** 活動中のアレルギーのピクトグラム。 */
function AllergyPictograms({ patientId, size, portal }: PictogramProps) {
  const { allergies } = useActiveAllergies(patientId);

  if (!patientId || allergies.length === 0) return null;

  return (
    <AllergyPictogramBadges allergies={allergies} patientId={patientId} size={size} portal={portal} />
  );
}

/**
 * 血液型。輸血・手術の場面で真っ先に確かめるので帯に出す。
 *
 * **検査で確定していない型には印を付ける**。申告のままの型で製剤は出せないので、
 * 値だけを見て確定と思われないようにする(プロファイルタブの身体区画と同じ扱い)。
 * 確認日は帯には出さない(行を増やさないため)。詳細はプロファイルタブで読む。
 */
function BloodType({ patientId }: { patientId: string | undefined }) {
  const { summary } = useBloodType(patientId);

  const label = summary ? bloodTypeLabel(summary.abo, summary.rhd) : "";
  if (!label) return null;

  const unconfirmed = bloodTypeUnconfirmedLabel(summary);

  return (
    <span className="patient-header__item">
      <span className="patient-header__label">血液型</span>
      <span className="patient-header__value patient-header__value--blood-type">
        {label}
        {unconfirmed && (
          <span
            className={`blood-type__unconfirmed${
              summary?.labStatus === "conflict" ? " blood-type__unconfirmed--conflict" : ""
            }`}
          >
            {unconfirmed}
          </span>
        )}
      </span>
    </span>
  );
}

function EmergencyStay({ encounter }: { encounter: fhir4.Encounter }) {
  const level = emergencyTriageLevel(encounter);
  const bed = emergencyBedName(encounter);
  return (
    <span className="patient-header__item">
      <span className="patient-header__label">救急</span>
      <span className="patient-header__value">
        {level && (
          <span className={`jtas-badge jtas--${level}`} title={`JTAS ${level} ${jtasLabel(level)}`}>
            {level}
          </span>
        )}{" "}
        {[emergencyStatusLabel(encounter.status), bed].filter(Boolean).join(" ")}
      </span>
    </span>
  );
}
