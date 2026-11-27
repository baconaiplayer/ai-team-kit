#!/usr/bin/env bash
# 改動風險分級：自動推正式站前先問它。
#   low  ＝只動畫面、文案、文件、測試 → 測過可以自己推（專案的自動推版護欄開著、當天還有額度才推）
#   high ＝其他全部 → 送決定人／等老闆說推
#
# 用法：
#   scripts/change-risk.sh <git 範圍>          例：scripts/change-risk.sh origin/main..HEAD
#   git diff --name-only … | scripts/change-risk.sh --stdin
# 輸出：第一行 low 或 high，之後每個檔案一行「  - <路徑>：<理由>」（high 的排前面）。
# 回傳：0＝low、1＝high、2＝用法錯或 git 範圍不存在（呼叫端一律當 high）。
#
# 規則（路徑先轉小寫）：
#   ① 核心的高風險規則（下面 classify_core）：資料庫、部署設定、護欄本身、權限登入、金流、訂單、會員資料 → high，**專案規則改不掉**
#   ② 專案自己的規則檔（一行「level<TAB>glob<TAB>理由」，# 開頭是註解；第一條對到的算數）：可以把其他路徑標 low 或 high
#   ③ 核心的低風險規則：文件、測試、畫面 → low；都沒對到 → 判不出來 → high
# 規則檔從哪裡讀（AI 改得到工作目錄，所以**不讀工作目錄那份**）：
#   CHANGE_RISK_RULES＝指定檔案（呼叫端自己從可信的 commit 取出來）；
#   否則 git 範圍模式讀範圍起點那個 commit 的 change-risk.rules（例：origin/main..HEAD 讀 origin/main 的）；
#   --stdin 沒給 CHANGE_RISK_RULES＝不用專案規則（只看核心）。改到 change-risk.rules 本身一律 high。
# 只看路徑、不看改了什麼字；刪掉的檔案也算。
set -u

classify_core() { # 小寫路徑 → 「high|low|unknown<TAB>理由」
  case "$1" in
    */migrations/*|migrations/*|*.sql|supabase/*|*/supabase/*)
      echo "high	資料庫"; return ;;
    *vercel.json|*next.config.*|.env*|*/.env*|*package.json|*package-lock.json|*pnpm-lock.yaml|*yarn.lock|*/middleware.ts|middleware.ts|.github/*|worker/*|*/worker/*|\
    scripts/should-build.sh|scripts/change-risk.sh|change-risk.rules|*dockerfile*|*.plist|ai/*|aiteam.config.ts)
      echo "high	部署設定／護欄"; return ;;
    *permission*|*/auth/*|*auth.ts|*login*|*oauth*|*session*|*rbac*|*/admin/*|*apikey*|*/api/user*|*account*|*member*|*phone*|*crypto*|*secret*|*token*)
      echo "high	權限／登入／會員資料"; return ;;
    *payment*|*billing*|*invoice*|*refund*|*checkout*|*settlement*|*payout*|*withdraw*|*wallet*|*coupon*|*price*|*pricing*|*subscription*|*ledger*)
      echo "high	金流"; return ;;
    *order*|*delivery*|*logistics*|*shipping*|*inventory*|*stock*|*return*)
      echo "high	訂單／配送"; return ;;
    *.md|docs/*|*/docs/*)
      echo "low	文件"; return ;;
    */tests/*|tests/*|*.test.*|*.spec.*|*tsconfig.tsbuildinfo|*__snapshots__*)
      echo "low	測試"; return ;;
    */api/*)
      echo "unknown	API（不在低風險清單）"; return ;;
    */components/*|components/*|*/public/*|public/*|*.css|*.scss|*.png|*.jpg|*.jpeg|*.webp|*.svg|*.gif|*.ico|*.mp3|*.mp4|*.woff2|*/page.tsx|*/layout.tsx|*/loading.tsx|*/not-found.tsx|*/error.tsx)
      echo "low	畫面"; return ;;
  esac
  echo "unknown	判不出來"
}

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
RULES="${CHANGE_RISK_RULES:-}"
TMP_RULES=""
if [ -z "$RULES" ] && [ -n "${1:-}" ] && [ "$1" != "--stdin" ]; then
  BASE_REF="${1%%..*}"
  TMP_RULES="$(mktemp)"
  if git -C "$ROOT" show "${BASE_REF}:change-risk.rules" > "$TMP_RULES" 2>/dev/null; then RULES="$TMP_RULES"; fi
fi
trap '[ -n "$TMP_RULES" ] && rm -f "$TMP_RULES"' EXIT

classify() {
  local p lc lvl pat why
  p="$1"
  lc="$(printf '%s' "$p" | tr '[:upper:]' '[:lower:]')"
  local core
  core="$(classify_core "$lc")"
  # ① 核心說高風險就是高風險
  if [ "${core%%	*}" = high ]; then echo "$core"; return; fi
  if [ -n "$RULES" ] && [ -f "$RULES" ]; then
    while IFS=$'\t' read -r lvl pat why; do
      case "$lvl" in ''|'#'*) continue ;; esac
      # shellcheck disable=SC2053
      if [[ "$lc" == $pat ]]; then echo "${lvl}	${why:-專案規則}"; return; fi
    done < "$RULES"
  fi
  echo "$core"
}

FILES=""
if [ "${1:-}" = "--stdin" ]; then
  FILES="$(cat)"
elif [ -n "${1:-}" ]; then
  if ! FILES="$(git -C "$ROOT" -c core.quotepath=false diff --name-only "$1" 2>/dev/null)"; then
    echo "high"
    echo "  - （git 範圍 $1 不存在，當高風險）"
    exit 2
  fi
else
  echo "用法：$0 <git 範圍>｜$0 --stdin" >&2
  echo "high"
  exit 2
fi

HIGH_LINES=""
LOW_LINES=""
while IFS= read -r f; do
  [ -z "$f" ] && continue
  r="$(classify "$f")"
  lvl="${r%%	*}"
  why="${r#*	}"
  case "$lvl" in
    low) LOW_LINES="${LOW_LINES}  - ${f}：${why}
" ;;
    high) HIGH_LINES="${HIGH_LINES}  - ${f}：${why}
" ;;
    *) HIGH_LINES="${HIGH_LINES}  - ${f}：${why}（判不出來一律當高風險）
" ;;
  esac
done <<EOF2
$FILES
EOF2

if [ -n "$HIGH_LINES" ]; then
  echo "high"
  printf '%s' "$HIGH_LINES"
  printf '%s' "$LOW_LINES"
  exit 1
fi
echo "low"
if [ -n "$LOW_LINES" ]; then printf '%s' "$LOW_LINES"; else echo "  - （沒有改動）"; fi
exit 0
