import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createPatientWithNumber, createProvisionalPatient } from "../api/queries";
import {
  adoptReceiptPatient,
  createReceiptPatient,
  ReceiptApiError,
  receiptErrorCode,
  registerReceiptPatient,
} from "../api/receiptClient";
import { useReceiptStatus } from "../api/receiptQueries";
import { ReceiptPatientPrompt, type ReceiptPatientPromptState } from "../components/PatientRegistration";

// カルテで患者を登録する流れ。医事会計(レセコン)との連携が有効なら、医事会計に登録して
// 医事会計の番号で作る(採番の正本は医事会計。docs/receipt-computer-integration.md)。
//
//   - 医事会計に同じ氏名・生年月日の患者がいれば、登録せずに候補を出す。候補を選べばその患者を取り込み、
//     「別の患者として登録」なら重複のまま登録する。
//   - 医事会計に繋がらなければ「仮番号で登録」でカルテ側の仮番号(K + 連番)で作る。あとでカルテの
//     「保険・公費」の「医事へ登録」で医事会計に登録し、番号を付け替える。
//   - 身元不明の救急患者は医事会計に登録できる情報が無いので、はじめから仮番号で作る。
//
// 連携が無効ならカルテで採番して作る。

/** 確認のあとに選べる続け方。 */
interface Flow {
  adopt: (number: string) => Promise<fhir4.Patient>;
  force: () => Promise<fhir4.Patient>;
  provisional?: () => Promise<fhir4.Patient>;
}

type PendingPrompt = ReceiptPatientPromptState & { flow: Flow; onDone: (p: fhir4.Patient) => void };

export function usePatientRegistration() {
  const status = useReceiptStatus();
  const receiptEnabled = status.data?.enabled === true;
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState<PendingPrompt | null>(null);
  const mutation = useMutation({
    mutationFn: (run: () => Promise<fhir4.Patient>) => run(),
    retry: false,
    onSuccess: (patient) => {
      queryClient.invalidateQueries({ queryKey: ["Patient", "search"] });
      if (patient.id) {
        queryClient.invalidateQueries({ queryKey: ["Patient", patient.id] });
        queryClient.invalidateQueries({ queryKey: ["coverages", patient.id] });
      }
    },
  });

  function run(task: () => Promise<fhir4.Patient>, onDone: (p: fhir4.Patient) => void, flow?: Flow) {
    mutation.mutate(task, {
      onSuccess: (patient) => {
        setPrompt(null);
        onDone(patient);
      },
      onError: (error) => {
        const code = receiptErrorCode(error);
        const message = error instanceof Error ? error.message : String(error);
        if (flow && code === "duplicates" && error instanceof ReceiptApiError) {
          setPrompt({ kind: "duplicates", message, candidates: error.candidates, flow, onDone });
        } else if (flow?.provisional && code === "unreachable") {
          setPrompt({ kind: "unreachable", message, candidates: [], flow, onDone });
        } else {
          setPrompt(null);
        }
      },
    });
  }

  /** 新しい患者(フォームで組んだ Patient)を登録する。unidentified は身元不明の救急患者。 */
  function submitNew(
    patient: fhir4.Patient,
    onDone: (p: fhir4.Patient) => void,
    options: { unidentified?: boolean } = {},
  ) {
    if (!receiptEnabled) {
      run(() => createPatientWithNumber(patient).then((r) => r.data), onDone);
      return;
    }
    if (options.unidentified) {
      run(() => createProvisionalPatient(patient), onDone);
      return;
    }
    run(() => createReceiptPatient(patient, false), onDone, {
      adopt: (number) => adoptReceiptPatient(number),
      force: () => createReceiptPatient(patient, true),
      provisional: () => createProvisionalPatient(patient),
    });
  }

  /** 仮番号の患者を医事会計に登録し、医事会計の番号に付け替える。 */
  function registerProvisional(patientId: string, onDone: (p: fhir4.Patient) => void) {
    run(() => registerReceiptPatient(patientId, false), onDone, {
      adopt: (number) => adoptReceiptPatient(number, patientId),
      force: () => registerReceiptPatient(patientId, true),
    });
  }

  const promptElement = prompt && (
    <ReceiptPatientPrompt
      prompt={prompt}
      submitting={mutation.isPending}
      onAdopt={(number) => run(() => prompt.flow.adopt(number), prompt.onDone, prompt.flow)}
      onForce={() => run(prompt.flow.force, prompt.onDone, prompt.flow)}
      onProvisional={
        prompt.flow.provisional ? () => run(prompt.flow.provisional!, prompt.onDone, prompt.flow) : undefined
      }
      onCancel={() => {
        setPrompt(null);
        mutation.reset();
      }}
    />
  );

  return {
    receiptEnabled,
    submitNew,
    registerProvisional,
    isPending: mutation.isPending,
    // 確認のモーダルに出している失敗は、フォームのエラーには出さない。
    error: prompt ? null : mutation.error,
    prompt: promptElement,
  };
}
