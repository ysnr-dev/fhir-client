import { hasTaskCode, taskInputOf } from "./notificationHelpers";

// 承認待ちの通知(orderApprovalTaskHelpers)のうち、カルテのタイムラインが読むぶん。
// タイムラインの組み立てから使うので、タイムラインに依存しないここに置く。

export const ORDER_APPROVAL_TASK_CODE = { code: "order-approval", display: "オーダー承認" };

// Task.input のキー名。
export const ACTIVITY_INPUT = "活動";
export const TRAINEE_INPUT = "研修医";

/** 研修医・学生の活動の承認待ちか(代行入力の承認待ちと対応の文言を分ける)。 */
export function isTraineeApprovalTask(task: fhir4.Task): boolean {
  return Boolean(taskInputOf(task, TRAINEE_INPUT)?.valueString);
}

/**
 * 代行入力した人の氏名を、オーダー(ヘッダ)の id ごとに引けるようにする。カルテのカードは
 * 来歴を読まないので、代行の活動にだけ作られるこの通知(`_revinclude=Task:based-on` で届く)の
 * 依頼者から読む。登録・編集のうち最後の代行の活動の入力者で、承認済みの通知も対象にする。
 */
export function proxyEntererNamesByOrderId(tasks: fhir4.Task[]): Map<string, string> {
  const result = new Map<string, string>();
  const approvals = tasks
    .filter((task) => hasTaskCode(task, ORDER_APPROVAL_TASK_CODE.code) && !isTraineeApprovalTask(task))
    .filter((task) => ["CREATE", "UPDATE"].includes(taskInputOf(task, ACTIVITY_INPUT)?.valueCode ?? "CREATE"))
    .sort((a, b) => (a.authoredOn ?? "").localeCompare(b.authoredOn ?? ""));
  for (const task of approvals) {
    const name = task.requester?.display;
    if (!name) continue;
    for (const basedOn of task.basedOn ?? []) {
      const orderId = basedOn.reference?.match(/^ServiceRequest\/(.+)$/)?.[1];
      if (orderId) result.set(orderId, name);
    }
  }
  return result;
}
