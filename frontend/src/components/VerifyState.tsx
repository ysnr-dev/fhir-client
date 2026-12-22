import { MatchIcon } from "./icons/MatchIcon";
import { MismatchIcon } from "./icons/MismatchIcon";
import { PendingIcon } from "./icons/PendingIcon";

/**
 * 照合の表の状態の列。一致はマル、不一致はバツ、未読取・未選択は横線。どれも同じ位置に印を置き、
 * 添える文字(不一致の読んだ値・「未読取」など)は children で渡す。
 */
export function VerifyState({ kind, children }: { kind: "ok" | "error" | "none"; children?: string }) {
  const label = kind === "ok" ? "一致" : kind === "error" ? "不一致" : undefined;
  return (
    <span
      className={`injection-verify__state injection-verify__state--${kind}`}
      role={label ? "img" : undefined}
      aria-label={label && children ? `${label} ${children}` : label}
      title={label}
    >
      {kind === "ok" && <MatchIcon />}
      {kind === "error" && <MismatchIcon />}
      {kind === "none" && <PendingIcon />}
      {children}
    </span>
  );
}
