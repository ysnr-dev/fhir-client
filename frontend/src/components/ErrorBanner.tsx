import { useEffect, useRef } from "react";
import { errorMessages } from "../fhir/outcome";
import { scrollIntoViewVisibly } from "../lib/scroll";

export function ErrorBanner({
  error,
  reveal = false,
}: {
  error: unknown;
  /**
   * 登録を弾いたエラーに付ける。バナーはフォームの先頭に出るので、下の方で登録を押すと画面外にあって
   * 気づけない。エラーが出るたびにバナーを画面内へスクロールする(入力検証の useValidationError と同じ)。
   */
  reveal?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (reveal && error) scrollIntoViewVisibly(ref.current, "center");
  }, [reveal, error]);

  if (!error) return null;
  const messages = errorMessages(error);
  if (!messages.length) return null;

  return (
    <div className="error-banner" role="alert" ref={ref}>
      {messages.map((m, i) => (
        <p key={i} className={`error-banner__line error-banner__line--${m.severity}`}>
          {m.text}
        </p>
      ))}
    </div>
  );
}
