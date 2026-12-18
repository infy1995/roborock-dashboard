#!/usr/bin/env bash
# Short, read-only status of a pull request after a push: head, merge state,
# checks (the latest run of each check of each workflow), the CodeRabbit review clock, unresolved
# threads and the findings that sit only in the body of the latest CodeRabbit
# review. A failed `gh` read is reported as "unavailable", never as an empty result.
# CodeRabbit is only for pull requests into `develop`: with base `main` (a release)
# no CodeRabbit verdict is printed and --wait ends when the checks are done.
# Usage: bash scripts/pr_status.sh [--wait] <pr-number>
# Needs `gh` and GNU `date` (Git Bash or bash started from PowerShell; WSL has no
# gh). Never posts, merges or resolves.
# Env: REPO (default infy1995/roborock-dashboard), CR_GAP_MIN (default 60).
set -u

REPO=${REPO:-infy1995/roborock-dashboard}
GAP=$(( ${CR_GAP_MIN:-60} * 60 ))
BOT='coderabbitai[bot]'
BUDGET=540 # --wait stops after 9 minutes
WAIT=0
if [ "${1:-}" = "--wait" ]; then WAIT=1; shift; fi
PR=${1:-}
case $PR in '' | *[!0-9]*) echo "usage: $0 [--wait] <pr-number>" >&2; exit 64 ;; esac
OWNER=${REPO%/*}
NAME=${REPO#*/}

fmt() { date -d "@$1" '+%Y-%m-%d %H:%M %z'; }

# CodeRabbit reviews of pull request $1, one line each: submitted_at, commit, base64 body.
# The exit status is gh's. (`gh api --slurp` cannot be combined with --jq and there
# is no jq here, so pages are flattened by --jq and the latest is picked once, by sort.)
cr_reviews() {
  gh api "repos/$REPO/pulls/$1/reviews" --paginate --jq \
    ".[] | select(.user.login==\"$BOT\") | [.submitted_at,.commit_id,(.body // \"\"|@base64)]|@tsv"
}

# The CodeRabbit limit is global for the repo: the latest review on any of the most
# recently updated pull requests. Once per run. Sets G_AT G_PR G_OK.
G_DONE=0; G_AT=""; G_PR=""; G_OK=1
global_latest() {
  [ "$G_DONE" -eq 1 ] && return
  G_DONE=1
  local nums n rv at
  nums=$(gh api "repos/$REPO/pulls?state=all&sort=updated&direction=desc&per_page=15" --jq '.[].number') \
    || { G_OK=0; return; }
  for n in $nums; do
    [ "$n" = "$PR" ] && continue
    rv=$(cr_reviews "$n") || { G_OK=0; continue; }
    at=$(printf '%s\n' "$rv" | cut -f1 | sort | tail -1)
    if [ -n "$at" ] && [[ "$at" > "$G_AT" ]]; then G_AT=$at; G_PR=$n; fi
  done
}

# Sets: HEAD STATE MERGE BASE PASS FAIL PEND FAILING PENDING MOVED REV_OK ASKED_OK LAST_AT
# LAST_SHA LAST_BODY ASKED VERDICT NEXT NEXT_PR. Returns 1 when a main read failed.
load() {
  local v rv now lat h2
  # head, merge state, state and checks from ONE response; of the runs of a check
  # name of a workflow only the latest counts (a cancelled or superseded run is not a failure)
  v=$(gh pr view "$PR" -R "$REPO" --json headRefOid,mergeStateStatus,state,baseRefName,statusCheckRollup --jq '
    (["H",.headRefOid,.mergeStateStatus,.state,.baseRefName]|@tsv),
    ([.statusCheckRollup[] |
      if .__typename == "StatusContext" then
        {n:.context, t:(.startedAt // ""),
         b:(if .state == "SUCCESS" then "pass" elif (.state == "PENDING" or .state == "EXPECTED") then "pend" else "fail" end)}
      else
        {n:((.workflowName // "") + " / " + .name), t:(if .status != "COMPLETED" then "9" else (.startedAt // "") end),
         b:(if .status != "COMPLETED" then "pend"
            elif .conclusion == "SUCCESS" then "pass"
            elif (.conclusion == "NEUTRAL" or .conclusion == "SKIPPED") then "skip"
            else "fail" end)}
      end] | group_by(.n) | .[] | sort_by(.t) | .[-1] | [.b, .n] | @tsv)') || return 1
  IFS=$'\t' read -r _ HEAD MERGE STATE BASE <<<"$(printf '%s\n' "$v" | sed -n 1p)"
  local checks
  checks=$(printf '%s\n' "$v" | sed 1d)
  PASS=$(printf '%s\n' "$checks" | grep -c '^pass') || true
  FAIL=$(printf '%s\n' "$checks" | grep -c '^fail') || true
  PEND=$(printf '%s\n' "$checks" | grep -c '^pend') || true
  FAILING=$(printf '%s\n' "$checks" | awk -F'\t' '$1=="fail"{printf "%s%s", s, $2; s=", "}')
  PENDING=$(printf '%s\n' "$checks" | awk -F'\t' '$1=="pend"{printf "%s%s", s, $2; s=", "}')

  REV_OK=1; ASKED_OK=1; LAST_AT=""; LAST_SHA=""; LAST_BODY=""; ASKED=""; VERDICT=""
  NEXT=0; NEXT_PR=""
  if [ "$BASE" != "main" ]; then
    if rv=$(cr_reviews "$PR"); then
      lat=$(printf '%s\n' "$rv" | sort | tail -1)
      [ -n "$lat" ] && IFS=$'\t' read -r LAST_AT LAST_SHA LAST_BODY <<<"$lat"
    else
      REV_OK=0
    fi
    # a human comment asking for a review after the last review (or any, if none)
    if v=$(gh api "repos/$REPO/issues/$PR/comments" --paginate --jq \
      ".[] | select(.user.type!=\"Bot\" and (.body|test(\"@coderabbitai review\"))) | .created_at"); then
      ASKED=$(printf '%s\n' "$v" | sort | tail -1)
    else
      ASKED_OK=0
    fi
    global_latest
    # next allowed review: after the latest CodeRabbit review on any recent PR
    local best=$G_AT
    [ -n "$G_AT" ] && NEXT_PR=$G_PR
    if [ -n "$LAST_AT" ] && [[ "$LAST_AT" > "$best" ]]; then best=$LAST_AT; NEXT_PR=$PR; fi
    [ -n "$best" ] && NEXT=$(( $(date -d "$best" +%s) + GAP ))
    now=$(date +%s)
    if [ "$STATE" != "OPEN" ]; then
      VERDICT=""
    elif [ "$REV_OK" -eq 0 ] || [ "$ASKED_OK" -eq 0 ]; then
      VERDICT="CODERABBIT: unavailable (a gh read failed), run again"
    elif [ "$LAST_SHA" = "$HEAD" ]; then
      VERDICT="CODERABBIT: review present for head ${HEAD:0:7}"
    elif [ -n "$ASKED" ] && { [ -z "$LAST_AT" ] || [[ "$ASKED" > "$LAST_AT" ]]; }; then
      VERDICT="CODERABBIT: asked at $ASKED, no review for head yet"
    elif [ "$now" -ge "$NEXT" ]; then
      VERDICT="CODERABBIT: ready to ask at $(fmt "$now") (now)"
    else
      VERDICT="CODERABBIT: waiting until $(fmt "$NEXT")"
    fi
  fi
  # the head must be the same after all the reads
  MOVED=0
  h2=$(gh pr view "$PR" -R "$REPO" --json headRefOid --jq .headRefOid) || return 1
  [ "$h2" = "$HEAD" ] || MOVED=1
  return 0
}

snapshot() {
  echo "head ${HEAD:0:7} | base $BASE | $MERGE | checks pass:$PASS fail:$FAIL pending:$PEND"
  [ -n "$FAILING" ] && echo "  failing: $FAILING"
  [ -n "$PENDING" ] && echo "  pending: $PENDING"
}

if [ "$WAIT" -eq 1 ]; then
  start=$(date +%s); prev=""
  left() { echo $(( start + BUDGET - $(date +%s) )); }
  nap() { local s=30 l; l=$(left); [ "$l" -lt "$s" ] && s=$l; [ "$s" -gt 0 ] && sleep "$s"; }
  while :; do
    [ "$(left)" -le 0 ] && { echo "TIMEOUT after 9 min, run again"; exit 2; }
    if ! load; then echo "gh failed, retrying"; nap; continue; fi
    if [ "$MOVED" -eq 1 ]; then echo "head moved, reading again"; nap; continue; fi
    cur="${HEAD:0:7} $MERGE p$PASS f$FAIL w$PEND ${VERDICT:+| ${VERDICT#CODERABBIT: }}"
    [ "$cur" != "$prev" ] && { echo "$(date +%H:%M:%S) $cur"; prev=$cur; }
    if [ "$STATE" != "OPEN" ]; then echo "PR is $STATE"; exit 0; fi
    if [ "$PEND" -eq 0 ] && [[ "$VERDICT" != *"asked at"* ]] && [[ "$VERDICT" != *unavailable* ]]; then
      echo "DONE: checks finished (fail:$FAIL${FAILING:+: $FAILING})${VERDICT:+; $VERDICT}"
      exit 0
    fi
    nap
  done
fi

load || { echo "gh failed" >&2; exit 1; }
[ "$MOVED" -eq 1 ] && { echo "head moved, run again" >&2; exit 3; }
echo "PR $PR $STATE"
snapshot
if [ "$BASE" = "main" ]; then
  echo "base main (release): CodeRabbit is only for develop, no review needed"
  exit 0
fi
if [ "$REV_OK" -eq 0 ]; then
  echo "CodeRabbit reviews: unavailable (gh failed)"
elif [ -n "$LAST_AT" ]; then
  echo "last CodeRabbit review of this PR: $(fmt "$(date -d "$LAST_AT" +%s)") on ${LAST_SHA:0:7}"
else
  echo "no CodeRabbit review of this PR yet"
fi
if [ -n "$NEXT_PR" ]; then
  echo "next allowed (repo-wide limit, latest review was on PR $NEXT_PR): $(fmt "$NEXT")$([ "$G_OK" -eq 0 ] && echo ' (some PRs unreadable, may be later)')"
elif [ "$G_OK" -eq 0 ]; then
  echo "next allowed: unavailable (gh failed)"
fi
[ -n "$VERDICT" ] && echo "$VERDICT"

# drop CodeRabbit's HTML: markers, tags (an image keeps its alt text), entities
clean() {
  sed -E -e 's/<!--[^>]*-->//g' -e 's/<img[^>]*alt="([^"]*)"[^>]*>/[\1]/g' \
    -e 's/<[^>]*>//g' -e 's/&nbsp;/ /g' -e 's/&amp;/\&/g' -e 's/^[[:space:]]+//' \
    -e 's/[[:space:]]+$//' -e 's/\*\*//g' -e 's/\[\]//g'
}

# unresolved review threads, all pages
threads() {
  local cursor="" page more t="" i
  local tab; tab=$(printf '\t')
  for i in $(seq 1 30); do
    local args=(-F owner="$OWNER" -F name="$NAME" -F number="$PR")
    [ -n "$cursor" ] && args+=(-f after="$cursor")
    page=$(gh api graphql "${args[@]}" -f query='
query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){
 reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{isResolved isOutdated path line originalLine comments(first:1){nodes{author{login} body}}}}}}}' \
      --jq '.data.repository.pullRequest.reviewThreads as $r |
       ($r.nodes[] | select(.isResolved|not) |
        "T\t\(.path):\(.line // .originalLine)\(if .isOutdated then " (outdated)" else "" end) [\(.comments.nodes[0].author.login)] \(.comments.nodes[0].body | gsub("[\\r\\n]+";" "))"),
       "P\t\($r.pageInfo.hasNextPage)\t\($r.pageInfo.endCursor)"') || return 1
    t+=$(printf '%s\n' "$page" | grep -a "^T$tab" | cut -f2- | clean | cut -c1-200 | sed 's/^/  /')$'\n'
    more=$(printf '%s\n' "$page" | grep -a "^P$tab" | cut -f2)
    cursor=$(printf '%s\n' "$page" | grep -a "^P$tab" | cut -f3)
    if [ "$more" != "true" ] || [ -z "$cursor" ]; then
      THREADS=$(printf '%s' "$t" | grep -a . || true)
      return 0
    fi
  done
  return 1 # more than 30 pages: do not report a partial count
}
if threads; then
  N=$(printf '%s' "$THREADS" | grep -c .) || N=0
  echo "unresolved threads: $N"
  [ "$N" -gt 0 ] && printf '%s\n' "$THREADS"
else
  echo "unresolved threads: unavailable (gh failed)"
fi

# The latest CodeRabbit review body. Sections with no thread of their own
# ("Additional comments", "Nitpick comments", "Outside diff range", also marked
# "Unverified") are taken first from the whole body, then each finding is cut to
# its heading and first line. Only the bounded "Prompt to fix" code blocks go.
strip_prompts() {
  awk '
    fence { if ($0 ~ /^```/) fence = 0; next }
    /Prompt (to fix|for AI)/ { pend = 1; next }
    pend && /^```/ { fence = 1; pend = 0; next }
    /<\/details>/ { pend = 0 }
    { print }'
}
findings() {
  awk '
    function txt(s) {
      gsub(/<!--[^>]*-->/, "", s); gsub(/<[^>]*>/, "", s)
      gsub(/&nbsp;/, " ", s); gsub(/&apos;/, "\047", s); gsub(/&quot;/, "\"", s)
      gsub(/&lt;/, "<", s); gsub(/&gt;/, ">", s); gsub(/&amp;/, "\\&", s)
      gsub(/^[ \t]+|[ \t]+$/, "", s); return s
    }
    /<summary>/ {
      sect = ""
      if ($0 ~ /<sub>/ && tolower($0) ~ /outside|additional|nitpick|duplicate|unverified/) {
        sect = "comments"
        if (match($0, /alt="[^"]*"/)) sect = substr($0, RSTART + 5, RLENGTH - 6)
        print "  [" sect "]"
      }
      next
    }
    sect == "" { next }
    /<li>/ { inli = 1; n = 0; unv = 0; skip = 0 }
    inli {
      raw = $0
      if (raw ~ /Unverified finding/) { unv = 1; skip = 1; next }
      t = txt(raw)
      if (skip) { skip = 0; if (t ~ /^The reviewer could not/) next }
      if (t != "" && n < 2) { a[++n] = t }
      if (raw ~ /<\/li>/) {
        inli = 0
        if (n > 0) printf "   - %s%s%s\n", (unv ? "(unverified) " : ""), substr(a[1], 1, 110), (n > 1 ? " | " substr(a[2], 1, 150) : "")
      }
    }'
}
if [ "$REV_OK" -eq 0 ]; then
  echo "latest review body: unavailable (gh failed)"
elif [ -z "$LAST_BODY" ]; then
  echo "latest review body: no CodeRabbit review"
else
  F=$(printf '%s' "$LAST_BODY" | base64 -d | strip_prompts | findings)
  if printf '%s\n' "$F" | grep -q '^   - '; then
    echo "latest review (${LAST_SHA:0:7}), findings without a thread:"
    printf '%s\n' "$F"
  else
    echo "latest review body: no extra sections"
  fi
fi
