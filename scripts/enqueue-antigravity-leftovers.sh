#!/usr/bin/env bash
# Enqueue review leftovers for Antigravity as ovurrsl.
# Requires: GITHUB_PAT or GH_TOKEN for user ovurrsl with issues:write on ovurrsl/Dynamic-Lighting.
set -euo pipefail

REPO="${REPO:-ovurrsl/Dynamic-Lighting}"
TOKEN="${GITHUB_PAT:-${GH_TOKEN:-}}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
QUEUE_DIR="$ROOT/docs/antigravity-queue"

if [[ -z "$TOKEN" ]]; then
  echo "GITHUB_PAT veya GH_TOKEN gerekli (ovurrsl hesabı)." >&2
  exit 1
fi

api_repo() {
  local method="$1" path="$2"
  shift 2
  curl -sS -X "$method" \
    -H "Authorization: Bearer $TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "https://api.github.com/repos/$REPO$path" \
    "$@"
}

login="$(curl -sS \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  https://api.github.com/user \
  | python3 -c 'import sys,json; print(json.load(sys.stdin).get("login",""))')"

if [[ "$login" != "ovurrsl" ]]; then
  echo "Token sahibi '$login'; Antigravity yalnız ovurrsl yazarını kabul eder." >&2
  exit 1
fi
echo "Kimlik: $login"

echo "→ #17 antigravity etiketi"
api_repo POST "/issues/17/labels" \
  -H "Content-Type: application/json" \
  -d '{"labels":["antigravity"]}' \
  | python3 -c 'import sys,json; d=json.load(sys.stdin); print([x["name"] for x in d] if isinstance(d,list) else d)'

for junk in 18 19 20; do
  echo "→ #$junk kapat (cursor bot denemesi)"
  api_repo PATCH "/issues/$junk" \
    -H "Content-Type: application/json" \
    -d '{"state":"closed","state_reason":"not_planned"}' \
    | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("number"), d.get("state"), d.get("message",""))'
done

existing_titles="$(api_repo GET '/issues?state=open&per_page=100' \
  | python3 -c 'import sys,json; print("\n".join(i["title"] for i in json.load(sys.stdin)))')"

shopt -s nullglob
for md in "$QUEUE_DIR"/[0-9]*.md; do
  title="$(python3 - "$md" <<'PY'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r'^title:\s*"(.*)"\s*$', text, re.M)
if not m:
    m = re.search(r"^title:\s*'(.*)'\s*$", text, re.M)
print(m.group(1) if m else "")
PY
)"
  body="$(python3 - "$md" <<'PY'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
text = re.sub(r"^---\n.*?\n---\n", "", text, count=1, flags=re.S)
print(text.strip() + "\n")
PY
)"
  if [[ -z "$title" ]]; then
    echo "Atlandı (title yok): $md" >&2
    continue
  fi
  if printf '%s\n' "$existing_titles" | grep -Fxq "$title"; then
    echo "Atlandı (açık aynı başlık): $title"
    continue
  fi
  echo "→ issue: $title"
  payload="$(TITLE="$title" BODY="$body" python3 - <<'PY'
import json, os
print(json.dumps({
    "title": os.environ["TITLE"],
    "body": os.environ["BODY"],
    "labels": ["antigravity"],
}))
PY
)"
  api_repo POST "/issues" \
    -H "Content-Type: application/json" \
    -d "$payload" \
    | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("html_url") or d.get("message") or d)'
done

echo "Kuyruk:"
api_repo GET "/issues?state=open&labels=antigravity&per_page=50" \
  | python3 -c 'import sys,json
for i in json.load(sys.stdin):
    print("#%s %s (%s)" % (i["number"], i["title"], i["user"]["login"]))'

echo "Tamam."
