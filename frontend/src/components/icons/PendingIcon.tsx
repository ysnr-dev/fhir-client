// 照合でまだ読んでいない(選んでいない)ことを表す横線。マル・バツと同じ枠に収める。
export function PendingIcon() {
  return (
    <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
