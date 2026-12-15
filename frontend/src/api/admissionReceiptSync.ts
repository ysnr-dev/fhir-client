// 入院の書き込みのあとに、入院情報を医事会計へ送る(docs/receipt-admission-design.md §4-5)。
//
// 送る中身はカルテの操作そのもので、確かめる余地が無いので自動で送る。送れなくてもカルテの操作は
// 取り消さず、理由を画面の隅に出す。入院患者一覧の「医事」の印に残るので、あとから流し直せる。
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { fetchReceiptStatus, syncAdmission } from "./receiptClient";
import { ADMISSION_RECEIPT_KEY, RECEIPT_STATUS_KEY } from "./receiptQueries";

/** 送れなかった入院 1 件ぶんの知らせ。 */
export interface AdmissionSyncNotice {
  id: number;
  /** 患者の表示名(分かるとき)。 */
  patient: string;
  messages: string[];
}

let notices: AdmissionSyncNotice[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function publish(next: AdmissionSyncNotice[]) {
  notices = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAdmissionSyncNotices(): AdmissionSyncNotice[] {
  return useSyncExternalStore(subscribe, () => notices);
}

export function dismissAdmissionSyncNotice(id: number) {
  publish(notices.filter((notice) => notice.id !== id));
}

async function receiptEnabled(queryClient: QueryClient): Promise<boolean> {
  try {
    const status = await queryClient.fetchQuery({
      queryKey: RECEIPT_STATUS_KEY,
      queryFn: fetchReceiptStatus,
      staleTime: Infinity,
    });
    return status.enabled;
  } catch {
    return false;
  }
}

/**
 * 書き込んだ入院を医事会計と揃える。入院予定など対象外の書き込みは backend が「送るものなし」を返すので、
 * ここでは種類を見分けない。書き込みの完了は待たせない(呼び側は await しない)。
 */
export async function syncAdmissionsToReceipt(
  queryClient: QueryClient,
  encounters: (Pick<fhir4.Encounter, "id" | "subject"> | undefined)[],
) {
  const targets = encounters.filter((e): e is Pick<fhir4.Encounter, "id" | "subject"> & { id: string } =>
    Boolean(e?.id),
  );
  if (targets.length === 0 || !(await receiptEnabled(queryClient))) return;

  for (const encounter of targets) {
    const messages = await syncAdmission({ encounter_id: encounter.id }).then(
      (result) => {
        if (result.outcome === "failed") return [result.message ?? "医事会計へ送れませんでした", ...result.problems];
        // 揃っていて送ったものも無いときの注意(主治医の対応付けなど)は、行の「医事送信」で見られる。
        const quiet = result.state === "synced" && result.sent.length === 0;
        return quiet ? [] : result.problems;
      },
      (error: unknown) => [error instanceof Error ? error.message : "医事会計へ送れませんでした"],
    );
    if (messages.length > 0) {
      publish([...notices, { id: nextId++, patient: encounter.subject?.display ?? "", messages }].slice(-4));
    }
  }
  queryClient.invalidateQueries({ queryKey: ADMISSION_RECEIPT_KEY });
}
