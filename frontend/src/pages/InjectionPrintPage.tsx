import { useParams, useSearchParams } from "react-router-dom";
import { injectionLabelPdfUrl, injectionPdfUrl } from "../api/reportsClient";

// 注射箋の発行で開く別タブ。注射箋(A5)と注射ラベル(80×60mm)は用紙もプリンタも違うので
// PDF は分けたまま、1 つのタブに並べてそれぞれのビューアから印刷する
// (ブラウザは 1 回のクリックで新規タブを 1 つしか開かせない)。

export function InjectionPrintPage() {
  const { orderId = "" } = useParams<{ orderId: string }>();
  return <PrintPanels orderPdf={injectionPdfUrl(orderId)} labelPdf={injectionLabelPdfUrl(orderId)} />;
}

/** 一括発行の表示。PDF は注射一覧が作って URL で渡す(読み終えると消えるので、再読み込みでは出ない)。 */
export function InjectionBatchPrintPage() {
  const [params] = useSearchParams();
  const orderPdf = ownBlobUrl(params.get("order"));
  const labelPdf = ownBlobUrl(params.get("label"));
  if (!orderPdf || !labelPdf) return <p>注射一覧から発行してください。</p>;
  return <PrintPanels orderPdf={orderPdf} labelPdf={labelPdf} />;
}

/** この画面自身が作った blob: の URL だけを通す(アドレスに書かれた外の URL を枠に出さない)。 */
function ownBlobUrl(url: string | null): string | null {
  return url?.startsWith(`blob:${window.location.origin}/`) ? url : null;
}

function PrintPanels({ orderPdf, labelPdf }: { orderPdf: string; labelPdf: string }) {
  return (
    <div className="injection-print">
      <section className="injection-print__panel injection-print__panel--order">
        <h2>注射箋</h2>
        <iframe title="注射箋" src={orderPdf} />
      </section>
      <section className="injection-print__panel injection-print__panel--label">
        <h2>注射ラベル</h2>
        <iframe title="注射ラベル" src={labelPdf} />
      </section>
    </div>
  );
}
