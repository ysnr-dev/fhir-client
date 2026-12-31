import { useObjectUrl } from "../../hooks/useObjectUrl";
import { Modal } from "../Modal";

// 様式文書を作成する前の確認。保存していない PDF なので、紙やファイルにして渡されないように
// ビューアのツールバー(印刷・ダウンロード)は出さない。

export function DocumentFormPreviewModal({ pdf, onClose }: { pdf: Blob; onClose: () => void }) {
  const url = useObjectUrl(pdf);
  return (
    <Modal title="プレビュー" onClose={onClose} className="modal--document-preview">
      {url && (
        <object className="document-form-preview" data={`${url}#toolbar=0&view=FitH`} type="application/pdf">
          <p>このブラウザでは PDF を表示できません。</p>
        </object>
      )}
    </Modal>
  );
}
