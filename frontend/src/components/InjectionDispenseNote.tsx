/** 払出コメント(払出登録で薬剤部が RP に書いた申し送り)。無ければ何も出さない。 */
export function InjectionDispenseNote({ comment }: { comment: string | undefined }) {
  if (!comment) return null;
  return (
    <div className="karte-rp__detail karte-rp__detail--note">
      <span className="karte-rp__detail-label">払出コメント:</span>
      <span className="injection-dispense-note">{comment}</span>
    </div>
  );
}
