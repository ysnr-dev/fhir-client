import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMedicalProcedureImportFiles, importMaster, type MasterType } from "../masterClient";

/** 医科診療行為マスタの、取り込んだ全件ファイル。取込のあとは "master" の無効化で引き直される。 */
export function useMedicalProcedureImportFiles(enabled = true) {
  return useQuery({
    queryKey: ["master", "medical_procedures", "import_files"],
    queryFn: fetchMedicalProcedureImportFiles,
    enabled,
  });
}

export function useImportMaster() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ masterType, file, reset }: { masterType: MasterType; file: File; reset?: boolean }) =>
      importMaster(masterType, file, { reset }),
    // 取込は複数のマスタに波及しうる(頻用コードと部品コードなど)ので、選択肢の
    // キャッシュ(staleTime: Infinity)ごとマスタ全体を引き直させる。
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["master"] });
    },
  });
}
