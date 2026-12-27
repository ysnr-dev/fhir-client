import { useRouteError } from "react-router-dom";

/** 描画中の例外で画面を出せなくなったとき。原因は開発者ツールのコンソールに出る。 */
export function AppErrorPage() {
  const error = useRouteError();
  return (
    <div className="page">
      <div className="error-banner" role="alert">
        <p className="error-banner__line error-banner__line--error">
          画面を表示できませんでした。{error instanceof Error ? `(${error.message})` : ""}
        </p>
      </div>
      <button type="button" onClick={() => window.location.reload()}>
        再読込
      </button>
    </div>
  );
}
