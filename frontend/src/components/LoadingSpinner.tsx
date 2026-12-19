// 枠いっぱいの領域の中央に回転する輪を出す読み込み表示。
export function LoadingSpinner({ label = "読み込み中" }: { label?: string }) {
  return (
    <div className="loading-spinner" role="status" aria-label={label}>
      <span className="loading-spinner__ring" aria-hidden="true" />
    </div>
  );
}
