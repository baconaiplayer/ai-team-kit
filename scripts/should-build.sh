#!/usr/bin/env bash
# 要不要打包（部署平台的 ignoreCommand、或工作主機偵測新版都問它）：省打包費用。
#
# 用法：should-build.sh <專案資料夾> <上一次成功部署的 sha> <這次的 sha> <分支>
# 回 0＝這次不打包、回 1＝打包（跟 Vercel ignoreCommand 的慣例一樣）。
#
# 規則：
#   ① 上一次成功部署跟這次是同一個 commit（手動重新部署）：一定打包
#   ② preview（推 dev）預設不打包，commit 訊息帶 ${SB_TAG}（預設 [stg]）才打包
#   ③ 那個專案資料夾沒變不打包；$SB_IGNORE 列的路徑（預設 db/migrations scripts *.md）不算有變；
#      $SB_FORCE 列的路徑（預設 scripts/vercel-ignore.sh vercel.json，加上這支）改了一定打包
#
# 可選的環境變數：
#   SB_ENV      preview｜production。有設（空字串也算）就照它；沒設照分支：${SB_MAIN}（預設 main）→ production，其他 → preview
#   SB_MESSAGE  commit 訊息。沒設讀 git log -1 --format=%B <這次的 sha>
#   SB_REF      比對檔案用的版本。沒設用 <這次的 sha>
#   SB_ROOT     repo 根目錄。沒設＝這支檔案的上一層
#   SB_TAG、SB_IGNORE、SB_FORCE、SB_MAIN：見上

PROJ="$1"
P="$2"
SHA="$3"
BRANCH="$4"

ROOT="${SB_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT/$PROJ" || exit 1
MAIN="${SB_MAIN:-main}"
TAG="${SB_TAG:-[stg]}"
IGNORE="${SB_IGNORE:-db/migrations scripts *.md}"
FORCE="${SB_FORCE:-scripts/vercel-ignore.sh vercel.json}"

if [ "${SB_ENV+set}" = set ]; then
  ENV_="$SB_ENV"
elif [ "$BRANCH" = "$MAIN" ]; then
  ENV_=production
else
  ENV_=preview
fi
if [ "${SB_MESSAGE+set}" = set ]; then
  MSG="$SB_MESSAGE"
else
  MSG="$(git log -1 --format=%B "$SHA" 2>/dev/null)"
fi
REF="${SB_REF:-$SHA}"

# ① 同一個 commit 手動重新部署：一定打包
[ "$P" = "$SHA" ] && exit 1
# ② preview 預設不打包，訊息帶標記才打包
if [ "$ENV_" = "preview" ] && ! printf '%s' "$MSG" | grep -qF "$TAG"; then
  echo "dev 推版預設不打包（訊息帶 ${TAG} 才打包）"
  exit 0
fi
# ③ 資料夾沒變不打包
git cat-file -e "$P" 2>/dev/null || git fetch -q --depth=1 origin "$P" 2>/dev/null
EXCL=()
for x in $IGNORE; do EXCL+=(":(exclude)$x"); done
git diff --quiet "$P" "$REF" -- . "${EXCL[@]}" || exit 1
# shellcheck disable=SC2086
git diff --quiet "$P" "$REF" -- $FORCE ':(top)scripts/should-build.sh' 2>/dev/null || exit 1
echo "這個專案的資料夾沒變，不打包"
exit 0
