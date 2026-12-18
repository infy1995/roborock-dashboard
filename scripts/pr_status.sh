#!/usr/bin/env bash
# Short, read-only status of a pull request after a push: head, merge state,
# checks, the CodeRabbit review clock, unresolved threads and the items that sit
# only in the body of the latest CodeRabbit review.
# Usage: bash scripts/pr_status.sh [--wait] <pr-number>
# Needs `gh` (its built-in --jq; Git Bash or bash started from PowerShell, WSL has no gh) and GNU date. Never posts, merges or resolves.
# Env: REPO (default infy1995/roborock-dashboard), CR_GAP_MIN (default 60).
set -u

REPO=${REPO:-infy1995/roborock-dashboard}
GAP=$(( ${CR_GAP_MIN:-60} * 60 ))
BOT='coderabbitai[bot]'
WAIT=0
if [ "${1:-}" = "--wait" ]; then WAIT=1; shift; fi
PR=${1:-}
case $PR in '' | *[!0-9]*) echo "usage: $0 [--wait] <pr-number>" >&2; exit 64 ;; esac
OWNER=${REPO%/*}
NAME=${REPO#*/}

fmt() { date -d "@$1" '+%Y-%m-%d %H:%M %z'; }

# Sets: HEAD STATE MERGE PASS FAIL PEND FAILING PENDING LAST_AT LAST_SHA ASKED VERDICT NEXT
load() {
  local line
  line=$(gh pr view "$PR" -R "$REPO" --json headRefOid,mergeStateStatus,state \
    --jq '[.headRefOid,.mergeStateStatus,.state]|@tsv') || return 1
  IFS=$'\t' read -r HEAD MERGE STATE <<<"$line"
  # one line per check: bucket<TAB>name
  CHECKS=$(gh pr view "$PR" -R "$REPO" --json statusCheckRollup --jq '
    .statusCheckRollup[] |
    if .__typename == "StatusContext" then
      [(if .state == "SUCCESS" then "pass" elif (.state == "PENDING" or .state == "EXPECTED") then "pend" else "fail" end), .context]
    else
      [(if .status != "COMPLETED" then "pend"
        elif .conclusion == "SUCCESS" then "pass"
        elif (.conclusion == "NEUTRAL" or .conclusion == "SKIPPED") then "skip"
        else "fail" end), .name]
    end | @tsv') || return 1
  PASS=$(printf '%s\n' "$CHECKS" | grep -c '^pass') || true
  FAIL=$(printf '%s\n' "$CHECKS" | grep -c '^fail') || true
  PEND=$(printf '%s\n' "$CHECKS" | grep -c '^pend') || true
  FAILING=$(printf '%s\n' "$CHECKS" | awk -F'\t' '$1=="fail"{printf "%s%s", s, $2; s=", "}')
  PENDING=$(printf '%s\n' "$CHECKS" | awk -F'\t' '$1=="pend"{printf "%s%s", s, $2; s=", "}')
  local rv
  rv=$(gh api "repos/$REPO/pulls/$PR/reviews" --paginate \
    --jq ".[] | select(.user.login==\"$BOT\") | [.submitted_at,.commit_id]|@tsv" | sort | tail -1) || return 1
  LAST_AT=${rv%%$'\t'*}
  LAST_SHA=${rv#*$'\t'}
  [ -z "$rv" ] && { LAST_AT=""; LAST_SHA=""; }
  # a human comment asking for a review after the last review (or any, if none)
  ASKED=$(gh api "repos/$REPO/issues/$PR/comments" --paginate --jq \
    ".[] | select(.user.type!=\"Bot\" and (.body|test(\"@coderabbitai review\"))) | .created_at" \
    | sort | tail -1) || return 1
  local now last_s
  now=$(date +%s)
  NEXT=0
  if [ -n "$LAST_AT" ]; then last_s=$(date -d "$LAST_AT" +%s); NEXT=$((last_s + GAP)); fi
  if [ "$STATE" != "OPEN" ]; then
    VERDICT=""
  elif [ "$LAST_SHA" = "$HEAD" ]; then
    VERDICT="CODERABBIT: review present for head ${HEAD:0:7}"
  elif [ -n "$ASKED" ] && { [ -z "$LAST_AT" ] || [[ "$ASKED" > "$LAST_AT" ]]; }; then
    VERDICT="CODERABBIT: asked at $ASKED, no review for head yet"
  elif [ "$now" -ge "$NEXT" ]; then
    VERDICT="CODERABBIT: ready to ask at $(fmt "$now") (now)"
  else
    VERDICT="CODERABBIT: waiting until $(fmt "$NEXT")"
  fi
}

snapshot() {
  echo "head ${HEAD:0:7} | $MERGE | checks pass:$PASS fail:$FAIL pending:$PEND"
  [ -n "$FAILING" ] && echo "  failing: $FAILING"
  [ -n "$PENDING" ] && echo "  pending: $PENDING"
}

if [ "$WAIT" -eq 1 ]; then
  start=$(date +%s); prev=""
  while :; do
    if ! load; then
      if [ $(( $(date +%s) - start )) -ge 540 ]; then echo "TIMEOUT after 9 min (gh kept failing), run again"; exit 2; fi
      echo "gh failed, retrying"; sleep 30; continue
    fi
    cur="${HEAD:0:7} $MERGE p$PASS f$FAIL w$PEND ${VERDICT:+| ${VERDICT#CODERABBIT: }}"
    [ "$cur" != "$prev" ] && { echo "$(date +%H:%M:%S) $cur"; prev=$cur; }
    if [ "$STATE" != "OPEN" ]; then echo "PR is $STATE"; exit 0; fi
    if [ "$PEND" -eq 0 ] && [[ "$VERDICT" != *"asked at"* ]]; then
      echo "DONE: checks finished (fail:$FAIL${FAILING:+: $FAILING})${VERDICT:+; $VERDICT}"
      exit 0
    fi
    if [ $(( $(date +%s) - start )) -ge 540 ]; then echo "TIMEOUT after 9 min, run again"; exit 2; fi
    sleep 30
  done
fi

load || { echo "gh failed" >&2; exit 1; }
echo "PR $PR $STATE"
snapshot
if [ -n "$LAST_AT" ]; then
  echo "last CodeRabbit review: $(fmt "$(date -d "$LAST_AT" +%s)") on ${LAST_SHA:0:7}; next allowed: $(fmt "$NEXT")"
else
  echo "no CodeRabbit review yet"
fi
[ -n "$VERDICT" ] && echo "$VERDICT"

# drop CodeRabbit's HTML: markers, tags (an image keeps its alt text), entities
clean() {
  sed -E -e 's/<!--[^>]*-->//g' -e 's/<img[^>]*alt="([^"]*)"[^>]*>/[\1]/g' \
    -e 's/<[^>]*>//g' -e 's/&nbsp;/ /g' -e 's/&amp;/\&/g' -e 's/^[[:space:]]+//' \
    -e 's/[[:space:]]+$//' -e 's/\*\*//g' -e 's/\[\]//g'
}

# unresolved review threads
THREADS=$(gh api graphql -F owner="$OWNER" -F name="$NAME" -F number="$PR" -f query='
query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
 reviewThreads(first:100){nodes{isResolved isOutdated path line originalLine comments(first:1){nodes{author{login} body}}}}}}}' \
  --jq '.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved|not) |
   "\(.path):\(.line // .originalLine)\(if .isOutdated then " (outdated)" else "" end) [\(.comments.nodes[0].author.login)] \(.comments.nodes[0].body | gsub("[\\r\\n]+";" "))"' \
  | clean | cut -c1-200 | sed 's/^/  /') || THREADS="  (graphql failed)"
N=$(printf '%s' "$THREADS" | grep -c .) || N=0
echo "unresolved threads: $N"
[ "$N" -gt 0 ] && printf '%s\n' "$THREADS"

# the latest CodeRabbit review body: sections such as "Additional comments",
# "Nitpick comments", "Outside diff range" have no thread of their own
BODY=$(gh api "repos/$REPO/pulls/$PR/reviews" --paginate \
  --jq "[.[] | select(.user.login==\"$BOT\")] | sort_by(.submitted_at) | last | .body // \"\"" | clean | grep -v '^[·[:space:]0-9]*$' | sed '/Prompt to fix/,$d')
if printf '%s\n' "$BODY" | grep -qiE 'nitpick|outside diff|additional comments|duplicate'; then
  echo "latest review body (items without a thread; first 30 lines):"
  printf '%s\n' "$BODY" | cut -c1-160 | head -30 | sed 's/^/  /'
else
  echo "latest review body: no extra sections"
fi
