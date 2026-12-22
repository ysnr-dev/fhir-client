import type { ReactNode } from "react";
import type { KarteLink } from "../fhir/karteLinkHelpers";
import { copyKarteLink } from "../lib/copyKarteLink";
import { RowMenu } from "./RowMenu";

// レポート・ファイル・DICOM のボタン群の右端に置くケバブ。link が null(未選択)なら無効。
// children には、その場所だけの項目(row-menu__item)を足す。
export function KarteLinkMenu({
  label,
  link,
  patientId,
  children,
}: {
  label: string;
  link: KarteLink | null;
  patientId: string;
  children?: ReactNode;
}) {
  return (
    <RowMenu label={label}>
      {children}
      <button
        type="button"
        className="row-menu__item"
        disabled={!link}
        onClick={() => link && void copyKarteLink(link, patientId)}
      >
        リンク取得
      </button>
    </RowMenu>
  );
}
