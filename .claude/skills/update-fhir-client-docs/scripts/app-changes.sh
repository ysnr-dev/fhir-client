#!/usr/bin/env bash
# fhir-client-docs の最終コミット以降に fhir-client で変わった、利用者向けの資料に関わりうる箇所を一覧する。
# 使い方: app-changes.sh [<基準のコミットまたは日時>]
#   引数なし … fhir-client-docs の最終コミット日時より前の、fhir-client の最後のコミットを基準にする
set -euo pipefail

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
DOCS="${FHIR_CLIENT_DOCS_DIR:-$ROOT/../fhir-client-docs}"
FLOWS=docs/order-flows
FEATURES=docs/features
# 画面(見た目と文言)。撮影用のデータは別に出す
SCREEN=(frontend/src ':!frontend/src/demo-seed' ':!frontend/src/api' ':!frontend/src/fhir')
SEED=frontend/src/demo-seed/manualShots.ts

if [ ! -d "$DOCS/.git" ]; then
  echo "fhir-client-docs が見つからない: $DOCS(FHIR_CLIENT_DOCS_DIR で指定する)" >&2
  exit 1
fi

echo "== fhir-client-docs =="
git -C "$DOCS" log -1 --format='最終コミット: %h %cd %s' --date=format:'%Y-%m-%d %H:%M'
DOCS_DIRTY="$(git -C "$DOCS" status --short)"
if [ -n "$DOCS_DIRTY" ]; then
  echo "未コミットの変更あり(前回の更新が途中の可能性。基準は目安として扱う):"
  echo "$DOCS_DIRTY" | sed 's/^/  /'
else
  echo "作業ツリー: clean"
fi

if [ $# -ge 1 ] && git -C "$ROOT" rev-parse --verify --quiet "$1^{commit}" >/dev/null; then
  BASE="$(git -C "$ROOT" rev-parse --short "$1")"
else
  SINCE="${1:-$(git -C "$DOCS" log -1 --format=%cI)}"
  BASE="$(git -C "$ROOT" rev-list -1 --abbrev-commit --before="$SINCE" HEAD)"
fi

cd "$ROOT"
echo
echo "== fhir-client(基準 $BASE: $(git log -1 --format='%cd %s' --date=format:'%Y-%m-%d %H:%M' "$BASE"))=="

echo "-- コミット(refactor / chore も含む。画面が変わったかは中身で判断する)--"
git log --format='%h %cd %s' --date=format:'%m-%d %H:%M' "$BASE"..HEAD
if [ -n "$(git status --short)" ]; then
  echo "(未コミットの変更あり。下の一覧には含む)"
fi

echo
echo "-- 業務フロー(${FLOWS}。変わっていれば sync-flows で写し直す)--"
git diff --stat=160 "$BASE" -- "$FLOWS"
git ls-files --others --exclude-standard -- "$FLOWS" | sed 's/^/  未追跡: /'

echo
echo "-- 機能の説明(${FEATURES}。画面の仕様の正典。変わった節に当たるページを見直す)--"
git diff --stat=160 "$BASE" -- "$FEATURES"
git ls-files --others --exclude-standard -- "$FEATURES" | sed 's/^/  未追跡: /'

echo
echo "-- 画面のコード(pages / components / hooks / CSS)--"
git diff --stat=160 "$BASE" -- "${SCREEN[@]}"
git ls-files --others --exclude-standard -- "${SCREEN[@]}" | sed 's/^/  未追跡: /'

echo
echo "-- 画面の文言の増減(日本語を含む行。削除された文言がマニュアルに残っていないかを見る)--"
git diff -U0 "$BASE" -- "${SCREEN[@]}" ':!*.css' \
  | awk '/^\+\+\+ /{file=substr($2,3); next} /^--- /{next}
         /^[+-]/ && /[ぁ-んァ-ヶ一-龠]/ && !/^[+-][[:space:]]*(\/\/|\/?\*|\{\/\*)/ {
           line=$0; gsub(/[[:space:]]+/," ",line); print "  " file ": " substr(line,1,160)}' \
  | head -200 || true

echo
echo "-- 撮影用のデータ(${SEED}。変わっていれば流し直す)--"
git diff --stat=160 "$BASE" -- "$SEED"

echo
echo "差分の中身: git -C $ROOT diff $BASE -- <path>"
