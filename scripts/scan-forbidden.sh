#!/usr/bin/env bash
# 掃描 repo 裡的檔案：① 金鑰樣式 ② 專屬字（不該出現在這個模組裡的字）。有命中就 exit 1（CI 紅燈）。
#
#   bash scripts/scan-forbidden.sh             掃 git 追蹤＋未追蹤（不含 .gitignore 的）檔案
#   bash scripts/scan-forbidden.sh <資料夾>     掃指定資料夾的全部檔案（自我測試用）
#   bash scripts/scan-forbidden.sh --self-test 在暫存資料夾放假的金鑰與專屬字，確認一定會紅燈、乾淨的會綠燈
#
# 例外：
#   - 帳號名 baconaiplayer（套件 scope 與 GitHub 網址，拿不掉）先從內容移除再比對
#   - 專屬字清單不放 repo（base64 誰都解得開）：要掃就用 KIT_FORBIDDEN_WORDS 指到自己電腦上的清單檔；沒有就只掃金鑰（自我測試用假的字照樣測）
#   - 只有 README.md 帶 `scan:allow-source` 記號的那一行（交代來源的一句話）不掃專屬字；金鑰照掃
#   - package-lock.json（產生的檔、雜湊字串會誤判）、本腳本、專屬字清單本身不掃
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
WORDS_B64="${KIT_FORBIDDEN_WORDS:-$HERE/forbidden-words.b64}"
HAS_WORDS=0; [ -f "$WORDS_B64" ] && HAS_WORDS=1

# 金鑰樣式（擴充式正規表示式）
SECRET_PATTERNS=(
  'sk-ant-[A-Za-z0-9_-]{10,}'
  'sk-(proj-)?[A-Za-z0-9]{20,}'
  'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
  'postgres(ql)?://[^:/[:space:]]+:[^@/[:space:]]+@'
  '-----BEGIN ([A-Z]+ )*PRIVATE KEY-----'
  'gh[pousr]_[A-Za-z0-9]{30,}'
  'AKIA[0-9A-Z]{16}'
  'xox[baprs]-[A-Za-z0-9-]{10,}'
  'AIza[0-9A-Za-z_-]{30,}'
)

decode_words() {
  [ "$HAS_WORDS" = 1 ] || return 0
  grep -v '^#' "$WORDS_B64" | grep -v '^[[:space:]]*$' | while IFS= read -r line; do
    printf '%s' "$line" | base64 --decode
    printf '\n'
  done
}

list_files() {
  local target="$1"
  if [ "$target" = "$ROOT" ] && git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git -C "$ROOT" ls-files --cached --others --exclude-standard | while IFS= read -r f; do [ -f "$ROOT/$f" ] && printf '%s\n' "$ROOT/$f"; done
  else
    find "$target" -type f -not -path '*/node_modules/*' -not -path '*/.git/*'
  fi
}

scan() {
  local target="$1" words hits=0
  words="$(mktemp)"
  decode_words > "$words"
  while IFS= read -r file; do
    case "$file" in
      */package-lock.json|*/scripts/scan-forbidden.sh|*/scripts/forbidden-words.b64) continue ;;
    esac
    # 二進位檔跳過
    if ! grep -Iq . "$file" 2>/dev/null; then continue; fi
    rel="${file#"$ROOT"/}"
    for p in "${SECRET_PATTERNS[@]}"; do
      if grep -nE -- "$p" "$file" >/dev/null 2>&1; then
        echo "金鑰樣式：${rel}（$(grep -nE -- "$p" "$file" | head -1 | cut -d: -f1) 行）"
        hits=$((hits + 1))
      fi
    done
    [ "$HAS_WORDS" = 1 ] || continue
    content="$(sed 's/baconaiplayer//g' "$file")"
    if [ "$(basename "$file")" = "README.md" ]; then
      content="$(printf '%s\n' "$content" | grep -v 'scan:allow-source' || true)"
    fi
    m="$(printf '%s\n' "$content" | grep -n -i -F -f "$words" || true)"
    if [ -n "$m" ]; then
      echo "專屬字：${rel}（$(printf '%s\n' "$m" | head -3 | cut -d: -f1 | paste -sd, -) 行）"
      hits=$((hits + 1))
    fi
  done < <(list_files "$target")
  rm -f "$words"
  return $(( hits > 0 ? 1 : 0 ))
}

self_test() {
  local tmp ok=0
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  mkdir -p "$tmp/clean" "$tmp/word" "$tmp/allow" "$tmp/s1" "$tmp/s2" "$tmp/s3" "$tmp/s4"
  # 沒有專屬字清單（公開版）：用一個假的字測「專屬字」這套機制本身
  if [ "$HAS_WORDS" != 1 ]; then
    printf '%s\n' "$(printf '%s' 'kit-selftest-forbidden-word' | base64)" > "$tmp/words.b64"
    WORDS_B64="$tmp/words.b64"; HAS_WORDS=1
  fi
  printf '一般的程式碼\nconst x = 1\n' > "$tmp/clean/a.ts"
  # 專屬字：從清單第一個字解出來寫進去（不在腳本裡寫死）
  decode_words | sed -n 1p > "$tmp/word/a.ts"
  # 假金鑰：拆開組字，腳本本身才不會長得像金鑰
  printf '%s%s\n' 'sk-ant-' 'FAKEFAKEFAKEFAKE1234' > "$tmp/s1/a.txt"
  printf '%s%s%s\n' 'postgres' 'ql://user:pw' '@db.example.test:5432/x' > "$tmp/s2/a.txt"
  printf '%s%s\n' '-----BEGIN PRIVATE' ' KEY-----' > "$tmp/s3/a.pem"
  printf '%s%s%s\n' 'eyJ' 'hbGciOiJIUzI1NiJ9' '.eyJzdWIiOiJmYWtlZmFrZSJ9' > "$tmp/s4/a.txt"
  # 例外：README 帶記號的那一行可以寫來源；組織名不算
  { printf '<!-- scan:allow-source --> '; decode_words | sed -n 1p; printf 'npm i @baconaiplayer/x\n'; } > "$tmp/allow/README.md"

  ROOT="$tmp"
  if scan "$tmp/clean" >/dev/null; then echo "自我測試：乾淨的檔案 → 綠燈 ✓"; else echo "自我測試失敗：乾淨的檔案被判紅燈"; ok=1; fi
  if scan "$tmp/word" >/dev/null; then echo "自我測試失敗：專屬字沒被抓到"; ok=1; else echo "自我測試：專屬字 → 紅燈 ✓"; fi
  for d in s1 s2 s3 s4; do
    if scan "$tmp/$d" >/dev/null; then echo "自我測試失敗：假金鑰 $d 沒被抓到"; ok=1; else echo "自我測試：假金鑰 $d → 紅燈 ✓"; fi
  done
  if scan "$tmp/allow" >/dev/null; then echo "自我測試：README 來源句與組織名 → 綠燈 ✓"; else echo "自我測試失敗：例外沒放行"; ok=1; fi
  return $ok
}

if [ "${1:-}" = "--self-test" ]; then
  self_test
  exit $?
fi

TARGET="${1:-$ROOT}"
if scan "$TARGET"; then
  if [ "$HAS_WORDS" = 1 ]; then echo "掃描通過：沒有金鑰樣式、沒有專屬字"; else echo "掃描通過：沒有金鑰樣式（沒有專屬字清單，專屬字沒掃）"; fi
else
  echo "掃描失敗：上面列的檔案要改掉（金鑰一律放專案自己的密鑰檔，不進 repo）"
  exit 1
fi
