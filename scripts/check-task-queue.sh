#!/usr/bin/env bash
# Real check for ticket 11: a throwaway repo with `kind: devboard` in .claude/task-queue.md
# drives the five tracker actions over the board's MCP, the way trackers.md § devboard says
# (task-queue-skills). No claude / herdr session, no GitHub PR: the PR number is made up.
#
#   scripts/check-task-queue.sh [work dir]     (default: a new mktemp dir)
#
# Starts its own board from this checkout on a random port with a temp HOME and DB,
# and stops only that process on exit. Needs bun, curl, jq, git.
set -euo pipefail
cd "$(dirname "$0")/.."
work="${1:-$(mktemp -d)}"
mkdir -p "$work"
export HOME="$work/home" DEVBOARD_DB="$work/board.sqlite"
export DEVBOARD_PORT="$(( 20000 + RANDOM % 20000 ))"
mkdir -p "$HOME"
board="http://127.0.0.1:$DEVBOARD_PORT"

bun run src/main.ts serve >"$work/server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for _ in $(seq 50); do curl -sf "$board/api/projects" >/dev/null && break; sleep 0.2; done
echo "board $board (pid $server) · work $work"

step() { printf '\n== %s\n' "$*"; }
rest() { # rest <method> <path> [json]
  curl -sf -X "$1" "$board$2" -H 'content-type: application/json' ${3:+-d "$3"}
}

step "owner: ระบบ CHK + Agent token (REST)"
rest POST /api/projects '{"code":"CHK","name":"ระบบทดสอบคิว","links":{"repo":"github.com/example/chk"}}' | jq -c '.project | {code, repo: .links.repo}'
rest POST /api/projects/CHK/tickets '{"title":"ตั้งค่าโปรเจกต์","ac":["มี README"],"priority":"P1","status":"queued"}' | jq -c '.ticket | {ref, status}'
rest POST /api/projects/CHK/tickets '{"title":"หน้าแรก","ac":["แสดงชื่อระบบ"],"priority":"P2","blockedBy":["CHK-1"],"status":"queued"}' | jq -c '.ticket | {ref, status, blocked}'
token="$(rest POST /api/agents '{"name":"pick-task check","kind":"claude-code","role":"implementer","scope":"read-write"}' | jq -r .token)"

step "throwaway repo with .claude/task-queue.md from GET /api/task-queue.md?project=CHK"
repo="$work/repo"
git init -q "$repo"
mkdir -p "$repo/.claude"
curl -sf "$board/api/task-queue.md?project=CHK" >"$repo/.claude/task-queue.md"
git -C "$repo" add -A && git -C "$repo" -c user.name=check -c user.email=check@localhost commit -qm "Add task queue config"
cat "$repo/.claude/task-queue.md"

# Values exactly as the skills read them: the lines under ## tracker and ## สถานะ.
conf() { # conf <section> <key>
  awk -v s="## $1" -v k="$2" '$0==s{on=1;next} /^## /{on=0} on && index($0,k": ")==1{sub(k": ",""); print; exit}' "$repo/.claude/task-queue.md"
}
kind="$(conf tracker kind)"; project="$(conf tracker project)"; mcp="$(conf tracker mcp)"
queued="$(conf สถานะ queued)"; inprogress="$(conf สถานะ in-progress)"; inreview="$(conf สถานะ in-review)"; unclear="$(conf สถานะ unclear)"
[ "$kind" = devboard ] || { echo "kind is $kind, not devboard"; exit 1; }
echo "kind=$kind mcp=$mcp project=$project statuses=$queued/$inprogress/$inreview/$unclear"

call() { # call <tool> <json args> → structuredContent, or the error and exit 1
  local out
  out="$(curl -sf "$board/mcp" -H "authorization: Bearer $token" -H 'content-type: application/json' \
    -H 'accept: application/json, text/event-stream' \
    -d "$(jq -nc --arg n "$1" --argjson a "$2" '{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:$n,arguments:$a}}')")"
  if [ "$(jq -r '.result.isError // false' <<<"$out")" = true ]; then
    jq -c '.result.structuredContent' <<<"$out"; return 1
  fi
  jq -c '.result.structuredContent' <<<"$out"
}
expect() { # expect <actual> <wanted> <what>
  [ "$1" = "$2" ] && echo "  ✓ $3 = $1" || { echo "  ✗ $3: got $1, want $2"; exit 1; }
}

step "doctor (setup-task-queue §เตรียม devboard): heartbeat · scope · ระบบมีอยู่"
expect "$(call heartbeat '{}' | jq -r .agent.scope)" read-write "scope"
expect "$(call get_project "$(jq -nc --arg c "$project" '{code:$c}')" | jq -r .project.code)" "$project" "get_project"
expect "$(call get_project '{"code":"NOPE"}' | jq -r .error.kind || true)" not-found "unknown ระบบ"

step "อ่านคิว: list_cards queued (CHK-2 is blocked by CHK-1, so it is left out)"
cards="$(call list_cards "$(jq -nc --arg s "$queued" --arg p "$project" '{status:$s,project:$p}')")"
jq -c '[.cards[] | .ref]' <<<"$cards"
ref="$(jq -r '.cards[0].ref' <<<"$cards")"
expect "$ref" CHK-1 "top of the queue"
expect "${ref##*-}" 1 "card number (task-<n>)"

step "อ่านการ์ด: get_card $ref"
call get_card "{\"ref\":\"$ref\"}" | jq -c '{ref: .card.ref, title: .card.title, ac: [.card.ac[].text], repo: .project.repo, blockedBy}'

status() { call set_card_status "$(jq -nc --arg r "$ref" --arg s "$1" '{ref:$r,status:$s}')" | jq -r .card.status; }
section() { call append_card_section "$(jq -nc --arg r "$ref" --arg h "$1" --arg b "$2" '{ref:$r,heading:$h,body:$b}')"; }
pr() { call get_card_pr "{\"ref\":\"$ref\"}"; }

step "เปลี่ยนสถานะ: $queued → $inprogress"
expect "$(status "$inprogress")" in-progress "status"
call report_card "{\"ref\":\"$ref\",\"branch\":\"task/1-setup\",\"worktree\":\".claude/worktrees/task-1\",\"step\":\"tdd\"}" | jq -c '.card | {branch, worktree, step}'

step "เขียนกลับ: ## รอเจ้าของตัดสิน → $unclear"
asked="$(section "## รอเจ้าของตัดสิน" $'README ภาษาอะไร\nก. ไทย\nข. อังกฤษ (แนะนำ)')"
expect "$(jq -r .card.status <<<"$asked")" unclear "status after the write-back"
expect "$(status "$unclear")" unclear "set_card_status unclear again (no-op)"
todo="$(jq -r .request.id <<<"$asked")"
jq -c '.request | {type, source, options: [.options[] | .label + (if .recommended then " ★" else "" end)]}' <<<"$asked"

step "owner answers the decision todo (REST) → $queued"
rest POST "/api/requests/$todo/resolve" '{"option":1}' >/dev/null
expect "$(pr | jq -r .status)" queued "status after the answer"
call get_card "{\"ref\":\"$ref\"}" | jq -c '[.card.sections[] | {heading, body}]'

step "picked again: $inprogress → PR → $inreview"
expect "$(status "$inprogress")" in-progress "status"
call set_card_pr "{\"ref\":\"$ref\",\"number\":1,\"state\":\"OPEN\",\"url\":\"https://github.com/example/chk/pull/1\"}" | jq -c .card.pr
expect "$(status "$inreview")" in-review "status"

step "หา PR: get_card_pr"
pr | jq -c .
expect "$(pr | jq -r .pr.number)" 1 "PR number"

step "owner approves 'รีวิวและ merge PR' (REST) → done"
review="$(rest GET '/api/requests?status=open' | jq -r --arg r "$ref" '[.requests[] | select(.ticket==$r and .type=="approve")][0].id')"
rest POST "/api/requests/$review/resolve" '{}' >/dev/null
expect "$(pr | jq -r .status)" done "status"
expect "$(pr | jq -r .pr.state)" MERGED "PR state"

step "CHK-2 is unblocked and now tops the queue"
expect "$(call list_cards "$(jq -nc --arg s "$queued" --arg p "$project" '{status:$s,project:$p}')" | jq -r '.cards[0].ref')" CHK-2 "top of the queue"

printf '\nall checks passed\n'
