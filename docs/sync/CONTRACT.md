# Data contract — collector (producer) ⇄ dashboard (consumer)

The frontend reads these files **by exact path and shape**. Changing anything here
requires an entry in the *Pending changes* section below BEFORE the code change,
plus a matching golden-fixture update in `collector/lib/__fixtures__/`.

## Files the frontend consumes

| File | Consumed by | Notes |
|---|---|---|
| `data/latest.json` | `build-data.mjs` → `window.DATA.latest` + `main.js` (tray, quest IPC; the mini-HUD and shards readers went in the 2026-10-28 cleanup) | the character sheet |
| `VEEMO CORTEX/…/Workspace Status *.json` | `build-data.mjs` → `window.DATA.scans[]` | time-machine history |
| `data/spellbook.json` | `build-data.mjs` → `window.DATA.spellbook` | arsenal |
| `data/spell-telemetry.json` | `build-data.mjs` → `window.DATA.telemetry` | mastery pips, collection meter |
| `data/weekly-recap.json` | `build-data.mjs` → `window.DATA.weeklyRecap` | Weekly Saga card |
| `data/quest-overrides.json` | written by `main.js` (quest-done, Obsidian sync), read by `assemble.mjs` | two-way |
| `data/brain-dump.json` | written by `main.js` (`hq:capture-save` — v5 palette capture / Note for cleanup; the capture window was retired 2026-09-15) and the MCP `hq_capture` tool, read by `assemble.mjs` | routed to side-quests |
| `data/shards.json` | former organic-UI shard state — left on disk, **unread** since the 2026-10-28 cleanup | don't validate |
| `data/browser-activity.json` | written by `main.js` bridge server (extension ingest), read by `assemble.mjs` → `latest.json.browser` | runtime state, **don't validate**; rolling 3-day window |
| `data/money/state.json` | `dashboard/money.js` only (renderer gets a derived view over `hq:money:*`) | owner money data · gitignored · frontend lane |
| `data/brief.json` | written by `dashboard/brief.js`; read by the renderer (over `hq:brief:*`) and MCP `hq_brief` | derived · gitignored · frontend lane |
| `data/brief-state.json` | `dashboard/brief.js` only | dismissed keys + toast history · gitignored · frontend lane |
| `data/money/meta.json` | written by `dashboard/money.js` on a successful export; read by `dashboard/brief.js` | `{lastExportAt}` · gitignored · frontend lane |
| `data/money/access.json` | `dashboard/money-access.js` only; read (never written) by the MCP `hq_money_today` | `{v:1,on,at}` · the owner's "Claude sessions may read Money (words only)" switch · OFF when absent · gitignored · frontend lane |
| `data/assistant-audit.jsonl` (+ `.1`) | appended by the MCP server (`mcp/workspacehq`) and, next, the bridge assist routes; read by the MCP `hq_activity` and the rulebook | names-only call log · gitignored · frontend lane |
| `data/.refresh.lock` | taken and released by the MCP `hq_scan_trigger`, by the app's Scan now (`dashboard/refresh-lock.js`) and by the nightly `run-pipeline.ps1` (`tools/nightly-lock.ps1`) | runtime state, **don't validate** · gitignored · frontend lane |
| `data/.bridge-pairing.json` | written by the bridge pair route (`dashboard/assist-bridge-routes.js`) after the owner's Allow | `{v:1, origin, pairedAt}` · gitignored · frontend lane |
| `data/.brief-file.json` | `dashboard/brief-file.js` only (the Reach row reads it through `dashboard/reach.js`) | `{v:1, folder, lastWriteAt, lastError}` · the owner's phone-file switch: OFF when absent or `folder` null · gitignored (pattern `data/.brief-file.json*`) · frontend lane |
| `data/delivery.json` | `dashboard/delivery.js` only (renderer and MCP get a derived view) | client delivery checklists · gitignored · frontend lane |
| `data/delivery/` (checks/<16 hex>.json, shots/<16 hex>-<n>.png) | `dashboard/delivery-check.js` only (renderer gets the last report over `hq:delivery-check:*`) | client site check reports + phone-size shots · gitignored (pattern `data/delivery/`) · frontend lane |
| `data/cosmos/` (config, library, curation, cleanup, thumbs, imports, clips.json) | `dashboard/cosmos.js` only (renderer gets it over `hq:cosmos:*`); the collector and `build-data` never read it | owner image library and curation · gitignored · frontend lane · section below |

## Load-bearing fields in `latest.json` (renderer will crash/blank without these)

- `scan.{id, previous_scan, enriched}`
- `account.{level, title, xp, xp_into_level, xp_to_next, health_index, health_delta}`
- `account.streak.{scan_days, longest_scan_days, last_scan}`
- `account.totals.{products, open_quests, red_quests, achievements_unlocked, open_side_quests, learnings, knowledge_xp, archived}`
- `account.daily_top3[] {kind, label, reason, project_id, quest_id}`
- `account.spellcraft.{spell_of_day{id,name,icon,school,rarity,bonus_xp}, ever_cast, spells_known, ever_cast_pct, lifetime_casts, per_school}`
- (batch 9) `projects[].dev_cmd` is a SUGGESTION in plain text: display only, no shape change. It is never run as written; main turns it into an argument list for a few runners (npm, pnpm, yarn, bun, node) only after the owner allows it, and refuses everything else (see IPC-CONTRACT `hq:dev-start`).
- `projects[] {id, name, path, stack, dev_cmd, canonical_branch, completion{pct,basis,delta}, level, xp,`
  `activity{state, days_since_commit, last_commit}, signals{has_readme,has_tests,has_ci,…},`
  `metrics{code_health{build,tests,files,loc,recent_files}, git_safety{…, last_commit_subject}, risk_security{…}},`
  `insights, suggestions, roadmap, side_quests[]}`
- `quests[] {id, title, tier, xp, status, age_days, insight, project_id, completed}`
  — **quest `id` format `q-<project>-<concern>` is load-bearing**: Obsidian two-way
  sync round-trips it via `🆔` markers in Quest Board.md and `wq:` tasks in dailies.
- `side_quests[] {id (sq-…), kind, severity, title, detail, project_id, project_name, effort, impact, source, fat_dirs?}`
- `achievements[] {id, unlocked, unlocked_on?, progress{have,need}?}`
- `trends.{health_index, xp, knowledge_xp, completion_by_project, open_quests_by_tier, git_risk}` (arrays of `{d,v}`)
- `changes_since_prev[] {type, detail, impact, notify, …}` — celebration takeover keys on
  types `level_up`, `new_achievement`, `quest_completed`
- `inventory.{vaults, clones, anomalies, duplicates, empty, trivial}` + `archived_projects[]`, `recent_learnings[]`
- `browser.{captured, updated, current, by_domain[], by_project[], totals}` — the "Working On Now"
  insight from the WorkspaceHQ Bridge extension. **Additive & optional**: absent/`captured:false`
  on scans taken before the bridge existed or when the extension isn't loaded; the renderer guards
  for it (`renderBrowserFocus` shows a setup nudge instead of crashing). `current` may also be null.

## Pending changes

### Workspace discovery — "see everything" (2026-10-19) — structure lane, additive

`latest.json` only ever carried the hand-listed products/vaults/clones; every other folder under
Documents was dropped in `assemble.mjs`. All changes below are **additive and optional**; the v2 rollback
path ignores unknown keys.

- `inventory.unclassified[]`, `inventory.ignored[]` — `{name, kind: empty|vault|project-like|other, stack[], has_git,
  remote, dirty, unpushed, files, last_modified, days_since_modified}` (`$defs/folder_facts`). `ignored` = folders the
  collector config skips; they are listed, not hidden.
- `inventory.loose_files[]` — `{name, bytes, days_since_modified}`, files sitting directly in Documents.
- `inventory.vaults[]` gains `source: config|registry|scan`, `path`, `embedded_in` (product id or null). Vaults are now
  auto-detected (Obsidian's `obsidian.json` registry + `.obsidian` folders under the root), so the vault count rises.
- `inventory.anomalies[]` / `inventory.trivial[]` are now **computed each scan** (were copied from the previous scan
  forever). Collector anomalies carry `source: "collector"`: `missing_path`, `root_vault`, `daily_dir_missing`.
- `scan.enrichment_scan_id`, `scan.enrichment_age_days` — `enriched: true` no longer implies fresh; the nightly runs
  `-NoEnrich`, so enrichment.json is carried forward. Renderer should show the age when > 1.
- `quests[].reopened_from` added to the schema (the code already emitted it; `validate-schema` failed on 7 quests).
- `collector.config.json`: new `vault_layout {root, project_note_dirs, daily_dir}` replaces hardcoded
  `30_Areas/Projects` / `10_Daily` paths in assemble.mjs; `product-intel-wizard` and `BRAIN-OS-v2` repointed to
  `travel agency  brain/`. `achievements.cartographer` progress is now real (4/9, was permanently 0).
- Golden fixtures: `inventory` output changes by design; re-baseline with this entry as the reason.


### Social bridge sidecars (extension ⇄ app relay ⇄ MCP) — frontend lane, additive

New producer/consumer pair, parallel to the browser tendril: the **WorkspaceHQ
Bridge** extension scrapes your logged-in social sessions and the app relay
(`dashboard/social-bridge.js`, a new tendril) writes sidecars under `data/social/`;
the MCP server (`mcp/workspacehq/server.mjs`; it lived in `dashboard-v3/mcp/` until
2026-10-06) works the outbox via `hq_social_post/_reply/_outbox/_cancel` (the read
tools `hq_social_status/_feed/_mentions/_metrics` went in the 2026-10-28 cleanup, so
`inbox.json` / `accounts.json` are currently written but unread).
**Not consumed by `build-data.mjs`/the renderer** — no `latest.json` field, no
golden fixture. All `data/social/*` is **gitignored** (personal content + session).

| File | Written by | Read by | Shape |
|---|---|---|---|
| `data/social/inbox.json` | app relay (extension ingest) | nothing since 2026-10-28 (`hq_social_feed/_mentions/_metrics` removed with the Social tab; restore from tag `cleanup-base-2026-10-28`) | tendril doc: `{updated, live, events[]}`; each event `{platform, kind:'feed'\|'mention'\|'notification'\|'metrics', id, ts, author?, text?, url?, uri?, counts?{likes,reposts,replies}, metrics?{followers,following,posts}}` |
| `data/social/outbox.json` | `hq_social_post/_reply` (stage), `hq_social_cancel` + popup Skip (cancel), extension (claim + send result), owner (release) | `hq_social_outbox`, extension popup | `{updated, actions[]}`; action `{id, platform, op:'post'\|'reply', text, reply_to?, target?, title?, status:'staged'→'sending'→'sent'\|'failed', 'staged'→'canceled', 'staged'→'sent'\|'failed' (unclaimed: a 0.2.0 extension, or a late report for a released claim), staged_at, claimed_at?, released_at?, sent_at?, canceled_at?, result?{url,uri}, error?, by}`. `target`/`title` are additive optional platform routing (Reddit subreddit + title). `canceled_at` (additive, optional) is set by the popup's Skip route; the MCP cancel leaves it absent. `sent_after_cancel?:true` (additive, optional, with `sent_at` + `result`) marks a `canceled` action the extension then reported as published — see the 2026-10-06 amendment. `'sending'`, `claimed_at`, `released_at` are additive (2026-10-07 claim amendment): `claimed_at` is stamped by the claim and kept on the settled `sent`/`failed` entry; a release removes it and stamps `released_at`. |
| `data/social/accounts.json` | extension (on connect) | nothing since 2026-10-28 (`hq_social_status` removed with the Social tab; restore from tag `cleanup-base-2026-10-28`) | `{updated, accounts[]}`; account `{platform, handle, display?, connected_at}` |

**Write-gate invariant (load-bearing):** MCP `hq_social_post/_reply` only ever
append an action with `status:"staged"`. **Nothing transitions to `sent` except by a
human click in the extension popup** — there is deliberately NO MCP approve tool, so
Claude can stage a post but can never publish one. Don't add a server-side or MCP
auto-approve path without a security review here first.

**Amendment (v5 clean pass, S8) — cancel never publishes.** There are two ways to cancel,
and both only flip `staged → canceled`: MCP `hq_social_cancel` and the popup's **Skip**,
which calls `POST /social/outbox/cancel {id}` on the app relay (`dashboard/social-bridge.js`;
same `X-HQ-Bridge` + optional `X-HQ-Token` gate as the other routes). The route answers
`200 {ok, id, status:'canceled'}` and stamps `canceled_at`. It refuses anything that isn't
`staged` with `409 {ok:false, error:'not staged', status}` and leaves the file byte-identical.
An unknown id gets 404, a missing id 400, a failed auth check 403. A cancel never calls
an adapter or messages the extension, and never writes `sent_at`/`result`. `canceled` is
terminal: `GET /social/outbox` stops listing it and `/social/outbox/result` never turns it
into `sent` (see the 2026-10-06 amendment below for a success report that arrives late).
On the extension side, `socialSend` re-reads the outbox before it publishes. It refuses
(and reports nothing) when the post is no longer staged, when its payload
(`platform/op/text/reply_to/target/title`) differs from what the popup showed, or when the
app can't confirm either. So a post skipped or canceled while the popup was open can't
be sent from a stale card. Pinned by `dashboard/social-cancel.test.mjs`.

**Amendment (2026-10-27, Social tab) — a third cancel path, same rule.** WorkspaceHQ's Social › Inbox **Discard**
(owner's second click) calls IPC `hq:social-cancel` (IPC-CONTRACT 2026-10-27), which runs the very same
`cancelStaged(outboxFile, id)` as the popup route: only `staged → canceled` + `canceled_at`; anything else is refused and
the file is left byte-identical. Main and the relay share one process and the function is synchronous, so a Discard and
a popup claim/Skip serialize exactly like two relay requests.

**Amendment (2026-10-06, clean-pass review contract-1) — a send that beats its cancel keeps
its URL.** The re-read above is check-then-act: nothing moves the action out of `staged`
while the adapter publishes, so a Skip (or `hq_social_cancel`) that lands during the
seconds-long in-flight send still answers `canceled`, and the post goes live anyway. Until
an atomic claim step exists, `/social/outbox/result` no longer drops that outcome: when it
reports `ok:true` for an action that is already `canceled`, the relay keeps
`status:'canceled'` (the action is still terminal, never re-listed, never `sent`) and records
`sent_at`, `result{url,uri}` and `sent_after_cancel:true`, answering
`200 {ok, id, status:'canceled', sent_after_cancel:true}`. `hq_social_outbox` returns
`sent_at`/`result` and, since 2026-10-06, `canceled_at` (or `null`) and `sent_after_cancel`
(boolean, `false` unless recorded) on every action, so Claude sees the post is live and where. Only the first such report is
recorded (a repeat is `ignored`); an `ok:false` report for a canceled action, and any report
for `sent`/`failed`, stays `ignored` and writes nothing. Additive: no status value changes,
the write-gate invariant is untouched (only a human-approved send produces a result).
The claim step below (2026-10-07) now closes this window for every cancel that goes
through the relay; the fallback stays for the one path that doesn't (the MCP cancel).

**Amendment (2026-10-07) — claim before publish.** Approve & Send now claims the post on
the app before any adapter runs, so a cancel that lands mid-send is refused instead of
recorded after the fact. Same `X-HQ-Bridge` + optional `X-HQ-Token` gate (403), same
64 KB body cap (413), and the body must be a JSON object (400) on every route below.

- `POST /social/outbox/claim {id, content_hash?}` atomically flips ONE `staged` action
  to `'sending'`, stamps `claimed_at`, and answers
  `200 {ok, id, status:'sending', claimed_at, action}`. The extension publishes that
  returned copy and nothing else. Anything not staged gets
  `409 {ok:false, error:'not staged', id, status}` (a second claim sees
  `status:'sending'`). A `content_hash` that doesn't match the app's copy gets
  `409 {ok:false, error:'content changed', id, status:'staged'}`. Both 409s leave the
  file byte-identical. An unknown id is 404, a missing id or a malformed `content_hash`
  400. The claim publishes nothing and never calls an adapter.
- `content_hash` = lowercase hex SHA-256 of the UTF-8 string
  `JSON.stringify([platform, op, text, reply_to, target, title])`, where null or
  missing values become `''` and every other value is `String(v)`. These are the six
  payload fields the popup shows; `social-bridge.js` `contentHash()` and `social.js`
  `socialContentHash()` must agree, and `dashboard/social-claim.test.mjs` pins that.
- `socialSend` (extension 0.3.0) keeps its staged + payload re-read, then checks that
  an adapter and a logged-in tab exist, so nothing is claimed that can't be sent. Then
  it claims with the hash of the post the human saw and publishes ONLY after a `200`
  claim. Any other answer (409, 404 from an app without the route, 403, a network
  error) means it refuses, publishes nothing and reports nothing. After a successful
  claim it always reports `/result`, including when the adapter throws.
- `POST /social/outbox/cancel` on a `'sending'` action now answers
  `409 {ok:false, error:'already publishing', id, status:'sending'}` and leaves the file
  untouched. Every other non-staged status still gets `'not staged'`. The MCP
  `hq_social_cancel` already refuses anything that isn't `staged`.
- `POST /social/outbox/result` settles `'sending' → 'sent'` (`sent_at`, `result`) or
  `'sending' → 'failed'` (`error`), keeping `claimed_at`. It still settles `'staged'`
  too, because an extension that wasn't reloaded (0.2.0) publishes without claiming
  and its outcome must not be dropped. The `canceled` + ok → `sent_after_cancel`
  branch stays as well (below). Everything else is still `ignored`.
- **Owner release (no auto-publish, ever).** If a claim gets no result (the extension's
  service worker died mid-send, or the app was down when the result came back), the
  action stays `'sending'`: it is off the approval card, and nobody can cancel it or
  claim it. After `CLAIM_STALE_MIN` = **10 minutes**, the owner can run
  `POST /social/outbox/release {id}`. It flips `'sending' → 'staged'`, removes
  `claimed_at`, stamps `released_at`, and answers `200 {ok, id, status:'staged', released_at}`.
  A younger claim gets `409 {ok:false, error:'claim still fresh', id, status:'sending',
  claimed_at, release_after}`. Anything not `'sending'` gets `409 'not sending'`. A
  `'sending'` entry with no readable `claimed_at` (a hand edit) can be released at once.
  A release only puts the post back on the approval card, where it still needs a human
  Approve & Send. Nothing releases on a timer. The route is owner-run by hand, from
  PowerShell on the app's machine (add `'X-HQ-Token'='<data/.bridge-token>'` when a
  token is set):
  `Invoke-RestMethod -Method Post -Uri http://127.0.0.1:47821/social/outbox/release -Headers @{'X-HQ-Bridge'='1'} -ContentType 'application/json' -Body '{"id":"<id>"}'`.
  **Check the platform first:** a stuck claim may have published (the result just
  never arrived). Re-approving a released post that is already live posts it twice. A
  late success report for a released post still lands (`staged → sent`), which takes
  it off the card.
- **Atomicity scope.** The relay reads, checks, mutates and writes the outbox
  synchronously in one event-loop turn, so a claim, a cancel, a result and a release
  that reach the relay serialize: exactly one of a racing claim and a Skip wins.
  `mcp/workspacehq/server.mjs` is a separate process with its own read-then-write and no
  lock. An `hq_social_cancel` whose read lands before a claim's write can therefore still
  overwrite `'sending'` with `'canceled'`. That publish is then recorded by the
  `sent_after_cancel` fallback above. Likewise, a `hq_social_post` staged in that same
  instant can overwrite a fresh claim back to `staged`. The late success report then
  marks it `sent`, but a second human Approve in that window would publish twice. The
  window is the MCP's own synchronous read-to-write gap. Closing it needs the MCP to
  write through the relay (not done).
- `GET /social/outbox` still lists `staged` only, so a `'sending'` post leaves the popup
  card and the v5 renderer's staged list. `hq_social_outbox` returns `claimed_at` and
  `released_at` (or `null`) on every action and accepts `status:'sending'`.
  `hq_social_status` counts `outbox.sending`.
- The write-gate invariant is unchanged. Nothing reaches `sent` except a human-approved
  send, and claim and release never publish.

### `data/claude/` — Claude Hub index (frontend lane, local only, gitignored)

`data/claude/hub.sqlite` (+ `-wal`, `.lock`): SQLite schema v1 (`dashboard/claude-hub/store.mjs`).
Written only by the Hub process; never read by `collector/` or committed. Shape changes bump
`SCHEMA_VERSION`; an older app refuses a newer db instead of corrupting it.
(2026-10-14, additive) `meta.index_version` (`INDEX_VERSION` in `dashboard/claude-hub/ingest-code.mjs`) records which
parsing/masking produced the rows; when it is missing or lower, the next writer rebuilds the code index from the
transcripts (tombstones and projects kept). The first one: secrets masked on the full text before any cut. The lock
file holds `{"pid","db"}` (a plain pid is still read).
(2026-10-16, additive, H2) `INDEX_VERSION` 2: cwd masked, surrogate-safe cuts — the next writer rebuilds once.
`project.hq_project_id`/`link_state` are now written (auto-match from `data/latest.json`, read-only; owner choices
`confirmed`/`rejected` are never overwritten). `meta.last_error_at` / `meta.last_error_file` timestamp the last ingest
error and clear when that file ingests cleanly. Writer connections use `secure_delete`.
(2026-10-16, H4, additive) claude.ai rows: `source='web'`, ids `web:<uuid>` (chats without a claude.ai project live under
the synthetic project `web:chats`, "claude.ai chats"); `web_sync` is now written (export + live sync de-dup);
`meta.last_import` (JSON `{at, ok, report|error}`) and `meta.last_sync_at`. `data/claude/tmp/import-*/` holds one
import's two extracted JSON files and is removed when that import ends (success or failure). No schema or index-version change.
(2026-10-25, H6, schema 2 — migrated in place by the first schema-2 writer; an older app refuses the db) New tables:
`document(id PK, source NOT NULL 'memory'|'claude-md'|'prompt'|'history', path, title, text NOT NULL DEFAULT '' (masked),
project_id, project_path, mtime_ms, size, meta JSON)` with FTS5 `document_fts(title, text)` (external content, same tokenizer
as `message_fts`); `prompt_use(prompt_id NOT NULL, at NOT NULL, target NOT NULL, project_id, conversation_id)` (written from
phase P3 on). Ids: `memory:<sha1 of path>`, `memory:chatgpt:<sha1 of text>`, `claude-md:<sha1 of path>`, `prompt:<sha1 of
path>`, `history:<sessionId>:<byte offset>`. `ingest_cursor` row `file='history.jsonl'` = the byte cursor of
`~/.claude/history.jsonl` (never rewritten). `conversation.source` gains `'chatgpt'` (ids `chatgpt:<id>`, project
`chatgpt:chats`); `web_sync` kind `'chatgpt'` de-dups re-imports; tombstone kind `'document'`. `index_version` unchanged.
`data/claude/imports-seen.json` = which dropped ZIPs were answered (main-written).
(2026-10-25, P3, additive) `prompt_use` is now written: one row `{prompt_id, at, target, project_id, conversation_id:null}` per
successful prompt run (`chat` | `terminal` | `claude.ai` | `chatgpt`), by the Hub op `promptUse` only. No schema or index change.
(2026-10-25, P2, additive) `tombstone` gains kind `candidate` (`native_id` = `cand:<sha1 of the normalized prompt text>`,
written by the Hide button through the Hub op `hideCandidate`): that text is never offered as a prompt candidate again.
No schema or index-version change (`SCHEMA_VERSION` stays 2).
(2026-10-28, cleanup) The prompt library's removal ended the `prompt_use` and candidate-tombstone writes (ops
`promptUse` / `hideCandidate` are gone); the tables and store methods stay so the schema stays 2. Recorded 2026-10-31.

#### Local bridge routes — Claude Hub live sync (H4, 2026-10-16; `dashboard/claude-bridge-routes.js`) — RESTORED 2026-10-29

> **2026-10-28 amendment (feature cleanup):** both routes below were removed with the claude.ai importers (extension 0.5.0).
> **2026-10-29 amendment (owner: "i want workspace hq to read claude live"):** both routes are back, unchanged in shape
> (additive again against 0.5.0); the ZIP export import is NOT (the Hub's `importExport` op stays removed). Client:
> extension 0.6.0. Rows written before and after keep the same ids and de-dup table.

Same server as `/ingest/*` and `/social/*` (`127.0.0.1:47821`), same auth: header `X-HQ-Bridge: 1` plus
`X-HQ-Token` when `data/.bridge-token` exists (403 otherwise). Only client: the WorkspaceHQ Bridge extension ≥ 0.4.0.

| Route | Body / answer |
|---|---|
| `GET /claude/sync-state` | → `{ok:true, conversations:{<claude.ai chat uuid>: updated_at\|null}, projects:{<project uuid>: updated_at\|null}, forgotten:[<chat uuid>]}` — the extension fetches only chats whose claude.ai `updated_at` is newer, and never a forgotten one |
| `POST /claude/sync` | `{v:1, items:[{kind:'conversation'\|'project', data:<claude.ai JSON as fetched>}]}`, 1–50 items, ≤ 4 MB per request (413), `data.uuid` = `[A-Za-z0-9-]{1,80}`, a conversation's `data.chat_messages` an array (400 with the reason otherwise) → `{ok:true, report}` (counts only: `conversations/projects {seen, imported, unchanged, forgotten, skipped}`, `messages {imported, skipped, empty}`, `unknownFields {name: count}`); 409 when this app's Hub is a read-only reader, 503 when the Hub is not running |

Stored as Hub rows `web:<uuid>` (`source='web'`), de-duplicated through `web_sync(kind, native_id=<uuid>, updated_at)`
— the same table the export import writes. A forgotten chat/project (tombstone) is never re-created.

#### 2026-11-07 amendment — recall from Claude sessions (additive; MCP `hq_recall`, `hq_chat_read`)

The MCP server (`mcp/workspacehq/hub-read.mjs`) opens `data/claude/hub.sqlite` **read-only** and never writes it; it honours
`HQ_CLAUDE_DB`, closes after each call and works with the app closed. A missing index, a Node without `node:sqlite`, a locked db
or a newer schema is an error, never an empty list. Masking now also runs **on read**: the Hub passes search, getConversation and
contextFor answers (and the MCP every string it returns) through `maskSecrets` again, so rows stored under older rules are masked
on the way out without rewriting them. Raw text stays in `message_fts`, so searching for a secret string can still find its row.
`health` gains `indexOnly` (the number of code chats whose transcript file no longer exists on disk, so the index is their only copy);
while it is above 0 a reset of the code index is refused and every row stays. `INDEX_VERSION` and `SCHEMA_VERSION` do not change.

### `VEEMO CORTEX/30_Areas/Claude/<Project>/<YYYY-MM-DD> <title>.md` — Claude chat notes (frontend lane, owner's vault, Claude Hub H5)

Written only by `dashboard/claude-vault.js`, one note per owner-confirmed Save. Names: `safeSegment` (no `/:*?"<>|[]#^`, no control chars, no leading dot / trailing dot or space, DOS device names prefixed `_`, ≤ 60 code points); a name used by another chat takes ` (2)`…` (9)`. Frontmatter (YAML; strings JSON-quoted): `source` (`claude-code` | `claude.ai` | `chatgpt` — H6, additive), `conversation` (Hub id — how a later Save recognises "this chat's own note"), `project` (`"[[<WorkspaceHQ project note or Claude project name>]]"`), `created` (YYYY-MM-DD), `chat_date`, `title`, `drafted_by` ("local model <id>, from N chat messages"), `tags: [claude]`. Body: `# <title>`, a `Project: [[…]]` line, then the owner-edited Summary / Decisions / To-dos / Links. The structure lane's pipeline never writes here; Ask's Vault source reads these notes like any other (they carry no `generated_by: workspacehq-pipeline`).

### `VEEMO CORTEX/40_Resources/Prompts/<slug>.md` — prompt notes (frontend lane, owner's vault; prompt library P1 format, P2 writes) — WRITERS REMOVED 2026-10-28

The owner's prompt library; the vault is the source of truth (spec 2026-10-15 §6.1). The Hub only reads the folder (top level,
`*.md`, H6 `ingest-docs.mjs`). WorkspaceHQ writes only NEW notes the owner confirmed (Promote, from phase P2), through
`writePromptNote` in `dashboard/claude-prompts.js`: atomic (temp + hard link), never an overwrite — a clash is refused and
offers `<slug>-2.md`…`<slug>-9.md`. File name = `slugify(title)` (`dashboard/claude-prompt-note.js`: NFKD, ASCII letters/digits,
`-` separators, ≤ 60 chars, Windows device names prefixed `prompt-`, empty → `prompt`). Frontmatter (YAML; strings
JSON-quoted): `title`, `tags: [a, b]`, `variables: [a, b]`, `version: 1`, `created` (ISO), `source: { kind, conversation, at }`
(harvested only), `hq: { id: "prompt:<sha1 of the lowercased absolute path>" }` (harmless if removed). Body = the prompt;
variables are `{{name}}` tokens (`{{project}}` / `{{cwd}}` filled from the chosen project at run time). Bodies written by
WorkspaceHQ are masked (`maskSecrets`). The structure lane never writes here.
(2026-10-25, P2) The writer is Promote (`claudePrompts.promote`, Claude › Prompts › Candidates), one note per owner-confirmed
candidate; `source.kind` ∈ `code` | `web` | `chatgpt` | `history`, `source.conversation` = the Hub id the text came from
(`code:<sessionId>`, `web:<uuid>`, `chatgpt:<id>` or `history:<sessionId>:<offset>`), `tags: [harvested]` by default.
(2026-10-25, P3) Import pack also writes here: new notes only (an existing name is skipped and counted), names `slugify(<entry
base name>).md`, bodies masked, a note without frontmatter given `title` + `tags: [imported]`, atomic through `writePromptNote`. Export pack only reads the folder.

> **2026-10-31 amendment (recording the 2026-10-28 feature cleanup):** the writers above are gone —
> Promote (`claudePrompts.promote`), the P3 import/export pack and `writePromptNote` in
> `dashboard/claude-prompts.js` were removed with the prompt library on 2026-10-28
> (IPC-CONTRACT.md 2026-10-28 row; restore from tag `cleanup-base-2026-10-28`), so WorkspaceHQ no
> longer writes this folder. The note FORMAT above stays authoritative: the Hub still reads the
> folder (`dashboard/claude-hub/ingest-docs.mjs`, H6) and `dashboard/claude-prompt-note.js` still
> parses the slug/frontmatter shape for the Hub store.

### `data/money/` — money space (frontend lane, local only, gitignored)

`data/money/state.json`, written only by `dashboard/money.js` (atomic: `state.json.<pid>.tmp` → rename).
Never read by `collector/`, the MCP server or `build-data.mjs`; never committed. A file that won't parse (or parses
to something other than an object) is renamed to `state.json.corrupt` (kept, never overwritten) and the app starts from
an empty state. *2026-11-05 amendment:* when `state.json.corrupt` already exists the next one becomes
`state.json.corrupt-2`, `-3` … — an earlier quarantine is never replaced. Also since then: a Bills ledger row whose
payment is void is dropped on every read (`sanitizeState`; payments are the authority), and an inbox slip dated before
today is stored without `at` (a back-dated refund gets local noon of its own day), so a balance re-confirmed after it
is not counted twice.

```jsonc
{
  "v": 1,
  "money": {                                   // Ember's money slice, sanitized field by field (dashboard/money/state.mjs)
    "accounts":    [{ "id", "name", "currency": "DA"|"USD", "anchorBalance", "anchorAt": ISO, "archived", "updatedAt": ISO }],
    "obligations": [{ "id", "name", "amount", "currency", "kind": "bill"|"variable"|"subscription"|"installment",
                      "cadence": "monthly"|"weekly"|"yearly"|"once", "firstDue": "YYYY-MM-DD", "accountId"|null,
                      "installment": { "total", "paidBefore" }|null, "nextStep", "archived", "updatedAt" }],
    "payments":    [{ "id", "obligationId", "due", "paidOn", "amount", "currency", "txId", "void", "updatedAt" }],
    "jars":        [{ "id", "name", "emoji", "target"|null, "targetDate"|null, "locked", "archived", "updatedAt" }],
    "jarMoves":    [{ "id", "jarId", "amount" /* signed */, "date", "kind": "topup"|"withdraw"|"cover"|"payday"|"charm" }],
    "charms": [], "dismissed": [],             // kept for Ember round-trips; the space doesn't use them in v1
    "incomes":     [{ "id", "accountId", "amount", "date", "at": ISO, "note" }],
    "settings":    { "fxDaPerUsd"|null, "paydayDay": 1..28|null, "split": [{ "jarId", "amount" }], "savedAt" }
  },
  "transactions": [{ "id", "amountDA" /* ≥ 0 */, "category", "date", "note"?, "accountId"?, "original"?: { "amount", "currency": "USD" },
                     "at"?: ISO, "obligationId"?, "resistedImpulse"? }],   // newest first, ≤ 50 000
  "inbox": { "candidates": [{ "id", "merchant", "amount" /* < 0 = refund */, "currency", "date", "sources": [{ "from", "text", "receivedAt" }],
                              "confidence": 0..1, "flags": ["duplicate"|"not_a_charge"|"promo"|"refund"], "suggestedCategory",
                              "status": "pending"|"confirmed"|"rejected", "txId"|null, "cleared", "updatedAt" }] }
}
```

Derived values are **never stored** (balances = anchor − spend after it + income after it; next due = firstDue advanced
once per live payment; jar balance = sum of moves). "Clear handled" keeps a tombstone (`cleared:true`, `sources:[]`) so the
message text is dropped but the slip can't come back. Size: a year of daily use is well under 1 MB.

The same three top-level keys are what an **Ember export** (`ember-state-v1`) carries, so `hq:money:import` accepts one directly.

### `data/brief.json` — Operator Brief (frontend lane, derived, gitignored)

Written only by `dashboard/brief.js` (atomic tmp + rename) every time the Brief is recomputed. Never an input to the scan.

```jsonc
{ "v": 1, "generatedAt": ISO,
  "items": [{ "key": "dirty:<project id>:<count>",   // rule:subject:value — a changed value is a new key
              "rule": "scan-failed"|"secrets"|"money-late"|"pc-blood"|"quest-red"|"scan-stale"|"unpushed"|"money-stale"|"pc-ember"|"dirty"|"money-backup"|"claude-sync",
              "severity": "high"|"med"|"low", "text": "...", "why": "...", "source": "scan"|"money"|"pc-health"|"scan-run"|"claude",
              "age": "scan 2 d ago", "action": { "kind": "go", "tab": "...", "sub": "...", "projectId": "..." } | { "kind": "scan" } }],   // ≤ 3
  "more": 0,                                       // matched items beyond the 3 shown
  "errors": [{ "source": "pc-health", "error": "..." }] }
```

`data/brief-state.json`: `{ "dismissed": [key], "toasted": { key: ISO }, "lastTop": key | null }` — toasted entries older than 24 h are pruned; `lastTop` is the top key last seen outside quiet hours (change-only toasts).
`data/money/meta.json`: `{ "lastExportAt": ISO }` — the Brief's "no money backup in 30 days" rule reads it.

#### `data/money/access.json` and `hq_money_today` — Money in words for Claude sessions (batch 2 rest, 2026-11-11; frontend lane, additive)

This revises the older statement that the MCP server never reads money data: it now reads `state.json`, **read-only and only while `access.json` says on**.

- `data/money/access.json`: `{ "v": 1, "on": boolean, "at": ISO }`. Written only by `dashboard/money-access.js` (tmp then rename; a corrupt file is quarantined to `access.json.corrupt[-N]` by that writer only). Absent, unreadable, or `on` anything but the boolean `true` all mean OFF. A fresh install is OFF.
- MCP tool `hq_money_today` (tier `read`, one audit line per call, names only): answers `{ enabled:true, setUp:boolean, room:'ok'|'tight'|'unknown', roomWhy:'needs a DA rate'|'needs a payday day'|null, daysToPayday:number|null, billsLate:n|null, billsDueSoon:n|null, slipsWaiting:n|null, generatedAt }`; while off it answers `{ enabled:false, error }` with `isError`. When no account exists: `setUp:false`, `room:'unknown'` and the counts are `null` (no other claim). It never returns an amount, an account, a payee, a note, a bill name or a jar; `billsBeforePayday` and `dueBefore` are not in the answer.
- `mcp/workspacehq/money-read.mjs` never writes, renames or quarantines anything and works with the app closed. The pure mapping lives in `dashboard/money/words.mjs` (it counts the obligation flags `isLate` / `isSoon` and never reads a formatted amount).
- Money never changes through this tool: it is a forecast read, never a verdict and never a write. The drop-file write tools are not part of this.
- `hq_brief` follows the same switch (2026-11-11 fix): while `access.json` is not strictly `on:true`, every `items[]` / `overflow[]` / `standing[]` row with `source:"money"` (they name bills and accounts) and every `errors[]` entry with `source:"money"` is left out of the answer, and `more` drops by the rows removed. `data/brief.json` itself is unchanged (the app's own Brief panel still shows Money rows).

### `data/brief.json` / `brief-state.json` — 2026-11-07 amendment: Brief senses, overflow, count (frontend lane, additive)

Nothing is removed or renamed: the twelve existing rules keep their ids, keys and order.

- **Six new rule ids** in `items[].rule`: `prod-deploy-error`, `ci-red`, `session-left-dirty`, `review-waiting`, `reboot-pending`, `money-empty`.
- **New `source` values** (items and `errors[]`): `"github"`, `"vercel"`, `"claude-code"`.
- Keys keep the `rule:subject:value` form: `prod-deploy-error:<name>:<prod.at>`, `ci-red:<full>:<pushedAt>`, `review-waiting:<newest updatedAt>`, `reboot-pending:<scanned_at day>`, `money-empty:never`.
- **`session-left-dirty` key**: `session-left-dirty:<scanned project id>:<the session's lastAt>` (it names the scanned project's id in the key only; its text names the project, never the chat title). While it names a project, the low `dirty` rule skips that project, so it is said once.
- **`overflow`**: the ranked items 4 to 12, same shape as `items` (so at most 9). `more` is unchanged.
- **`count`** on every item (and every overflow item): the rule's "and N more" number, an integer, 0 when none, so no surface parses it from text.
- Inputs (all read-only, none written): `data/github.json`, `data/accounts.json`, the `detail` of `data/pc-health.json`, and the Hub (one `listConversations` and one `listProjects`, each with a 5 s timeout).
  A sense item carries its sidecar's own age. An absent sidecar is silent. A partial one, one not in state `ok`, or one older than 72 h is silent and adds an `errors[]` entry naming its source; an unreadable one adds an `errors[]` entry; a Hub failure is an `errors[]` entry with source `claude-code`, never a throw.
- `data/brief-state.json` gains **`firstSeen`**: `{ "<key>": { "first": ISO, "last": ISO } }`, at most 200 entries, validated on load; `first` is stamped when a key is new, `last` on every live key (items and overflow); keys whose `last` is older than 7 days are pruned.
- Both files are patterns in `.gitignore` (`data/brief.json*`, `data/brief-state.json*`): a crashed atomic write leaves `<name>.<pid>.tmp`.

#### `data/brief.json` — 2026-11-08 amendment: standing items (frontend lane, additive)

Owner-approved 2026-11-08: Brief items that stay unchanged for 3 days step aside so new ones get the 3 slots; security items like secrets are exempt. Nothing is removed or renamed.

- **`standing`** (new, always an array, `[]` when none): `[{ ...item, since: ISO }]` — the same item shape (`key` `rule` `severity` `text` `why` `source` `age` `action` `count`) plus `since`, the `firstSeen[key].first` of that exact key. Ranked as before (severity, then rule order). A brief.json written before this amendment has no `standing`; readers treat that as `[]`.
- **The 72 h rule** (`computeBrief(inputs, {now, dismissed, firstSeen})`, pure): a live, undismissed item whose key has been on the brief for **72 h or more** (`now - first >= 72 h`; 71 h stays, 72 h steps aside) moves out of `items`/`overflow` into `standing`. The clock is the exact key's own first time, so a worse value is a new key and starts fresh. A dismissed key is dropped before the rule runs, so it is never standing. The rule `secrets` is exempt and keeps its place however old. With no `firstSeen` nothing is standing.
- **The choice for `more` and the lists:** `items` = the first 3 fresh items, `overflow` = fresh items 4 to 12, `more` = **fresh items past the top 3 only** (standing ones are never counted in `more`), so "+N more" and `standing` never overlap. `standing` has no cap (at most one item per rule, 18 rules). Hence `more` can drop when an item steps aside.
- **`brief-state.json`:** unchanged shape. `firstSeen` is now also stamped for standing items (their `last` keeps moving, so the 7-day pruning never takes the clock of a still-live item); keys not live for 7 days are pruned before the engine reads it, so a key that left and came back late starts fresh.
- **Toasts:** `shouldToast` is untouched. It reads `items[0]`, so a high item that steps aside hands the top to the next fresh one.
- **Change detection / push:** `hq:brief` is pushed when `standing` moves too.
- **Projection** (below) gains `standing`: `null` or `{ count, since: "YYYY-MM-DD" (the oldest, local date), line: "2 standing since 5 Nov" }`. A count and a date only: no ref, no name, no text. The tray menu shows `line` as one disabled line after the rows and the "+N more" line; the bridge route `GET /assist/brief` passes the same three fields through its allowlist. Standing items are not in `counts` or `more`.
- **MCP `hq_brief`** returns `standing` too (the array above, untouched by `limit`; `[]` when the file has none).

#### Brief projection (`dashboard/brief-project.mjs`, pure, no file)

`projectBrief(brief, {now, firstSeen})` → the only form of the Brief the tray, the toolbar badge, the bridge route `GET /assist/brief` and any later phone door may show:

```jsonc
{ "v": 1, "generatedAt": ISO, "ageMinutes": n, "stale": bool, "counts": { "high": n, "med": n, "low": n },
  "items":    [{ "ref", "rule", "severity", "sevWord", "text", "count", "isNew", "age", "nav": { "kind", "tab", "sub" } }],
  "overflow": [{ "ref", "rule", "severity", "text", "count", "isNew" }],
  "overflowLine": "...", "more": n, "errorSources": ["..."],
  "standing": null | { "count": n, "since": "YYYY-MM-DD", "line": "2 standing since 5 Nov" } }   // 2026-11-08, additive
```

Allowlisted fields only. `ref` = the first 12 hex of sha256(key). `nav` is `{kind, tab, sub}` and never carries `projectId`. `text` comes from one fixed wording table with a row per rule id (an unknown rule reads "Something needs you"); counts come from `count`; `isNew` means first seen in the last 24 h (from `firstSeen`).
Never `why`, names, amounts, paths or ids. Main maps a `ref` back to the item's key and full action in the current `brief.json`; the projection is never used to act.

### `data/assistant-audit.jsonl`, `data/.refresh.lock` and the `use` event — the assistant's rulebook (frontend lane, 2026-11-07, additive; local only, gitignored)

**`data/assistant-audit.jsonl`** — one JSON object per line, appended with `appendFileSync` by `dashboard/assist-audit.mjs`:
`{ "v": 1, "at": ISO, "door": "mcp"|"browser", "tool", "tier": "read"|"note"|"run"|"stage", "ok": bool, "reason"?, "ms": n, "pid": n }`.
Names only: it never stores arguments, text, titles or paths. Writers: the MCP server for every tool call (door `mcp`) now; the bridge assist routes (door `browser`) next. Past 512 KB the file is renamed to `.1` (one older generation kept). Readers skip torn lines and count them (`skippedLines`). Limits are counted from this shared log, because every Claude session runs its own MCP process.

**`data/.refresh.lock`** — `{ "pid": n, "by": "<holder>", "startedAt": ISO }`. Three holders: the MCP `hq_scan_trigger` (`by: "mcp"`), the app (`by: "app"`: Scan now and the post-commit rescan, `dashboard/refresh-lock.js`: taken when the scan begins, released when it ends) and, from batch 6, the nightly `run-pipeline.ps1` run (`by: "nightly"`, taken and released by the PowerShell functions in `tools/nightly-lock.ps1`, which write the same JSON shape with the same create-if-absent rule, the same 15 minute ceiling and the same `.refresh.lock.reclaim` gate). Three additions for the nightly: (1) **heartbeat**: after each pipeline step the run rewrites `startedAt` in its own lock (same shape, nothing else changes) so the 15 minute ceiling never drops a lock under a slow enrich; only the holder that took the lock does this. (2) **child-of-holder rule**: the app takes its `app` lock and then spawns `run-pipeline.ps1` as a direct child, so a fresh `app` lock whose `pid` is this PowerShell's parent, grandparent or great-grandparent is the app's own scan: the run proceeds as inherited and writes, heartbeats and releases nothing (the app owns that lock). Any other fresh holder (an `app` lock with another pid, `mcp`, `nightly`) is a real collision. (3) **bounded wait**: on a collision the run polls every 15 s for up to 10 minutes (env `HQ_NIGHTLY_LOCK_WAIT_S`), then logs ONE line `skipped: refresh lock held by <by> since <time>` and exits 0. `refresh-lock.js` accepts `nightly` as a holder (an unknown `by` is still read as a torn file) and `refusalText` says "the nightly scan is running - try again in a few minutes". A stale lock is replaced under a short-lived `data/.refresh.lock.reclaim` file so two takers cannot both win it. Each side refuses with a reason while the other holds a fresh lock. The lock is stale when its pid is gone or after 15 minutes (Windows reuses pids, so 15 minutes is the ceiling). Both patterns are in `.gitignore` (`data/assistant-audit.jsonl*`, `data/.refresh.lock*`).

#### `data/brief.json` — 2026-11-10 amendment: the waiting-session rule and the acted marker (frontend lane, additive)

Nothing is removed or renamed; every existing rule keeps its id, key and order, and no existing golden moves.

- **One new rule id**, `session-waiting`, in `RULES` right after `session-left-dirty` (severity med, `source: "claude-code"`, `age: "sessions board"`, action `{kind:'go', tab:'claude', sub:'sessions'}`). It reads a new brief input, `sessionBoard`: the sessions board main already builds (`dashboard/sessions-board.js`), not a file. It fires for the board's cards in state `waiting-tool` that have waited 15 minutes or more and at most 2 hours (older ones are already `stopped-mid-tool` there); silent when the board is absent, not `ok` or in error. The text is honest about what is known: "<project>: a Claude session has waited on a tool for 40 min" (+ " and N more sessions"), `why` "It may be a long-running tool or a permission prompt. Check its own terminal window." Never the chat title, the tool name or its arguments.
- **Key**: `session-waiting:<board card id>:<the card's lastAt>` (the id is in the key only). A new `lastAt` is a new key. Keys are built in one place, the exported `KEYS` table in `dashboard/brief-act-core.mjs` (re-exported by `brief-core.mjs`), whose strings for `quest-red` and `money-stale` are byte-identical to what the rules emitted before.
- **`items[].secondary`** (batch 10, also on `overflow[]`; additive): `['open-workspace']`, present only on a plain `dirty` row (never a collapsed group row) whose project is in the scan and whose dev command is `allowed` at the moment `brief-act.js` decorates the brief. It is an offer, not a promise: `hq:brief:act` checks again at click time. `brief.json` carries it; the projection below never does. It is recomputed on every decorate, so it is not stored.
- **`items[].acted`** (also on `overflow[]` and `standing[]` entries): additive `{verb, at: ISO}`, present only on a row the owner performed `quest-done` or `confirm-balance` on (IPC-CONTRACT `hq:brief:act`). It is added by `dashboard/brief-act.js` after the engine ran, so `computeBrief` output is unchanged; it is held in memory only (it does not survive an app restart), expires after 24 h and is dropped the moment its key leaves the brief. `brief.json` carries it; the projection below never does.
- **Projection**: the wording table gains the `session-waiting` row ("A Claude session may be waiting for you"; many: "N Claude sessions may be waiting for you"; reworded 2026-12-24). Still no names, paths or ids.

**`use` event in the day log** — written by `dashboard/use-log.js` (channel `hq:use`) through `appLog.event('use', {surface, action})`. `surface` ∈ `brief-panel` `sessions-board` `sessions-strip` `delivery-card` `money-start` `money-quick` `palette-money-line` `reach` `delivery-check` `clients-list` `brief-act` `quick-jump` `money-access`; `action` ∈ `open` `act` `resume` `copy` `log`. No names, ids or text. The main-side tray also writes `appLog.event('use', {surface: 'tray-brief', rule})` directly (the rule id only, no `action`). **Batch 6 (act marks, additive):** two more surface ids are allowed, `claude-vault` and `security-recycle` (the allowlist note is not exhaustive above: `cosmos`, `today-ribbon`, `brief-history`, `machine-drift`, `security`, `security-refresh` and the `space-<id>` marks are allowed too; `dashboard/use-log.js` SURFACES is the one list). Meaning of `act`: one mark per real click that took effect, not one per arrival; the renderer no longer drops a second `act` on the same screen (opens are still sent once per arrival and only while the window can be seen). New act sources: the Brief row button and Dismiss (`brief-panel`), Cosmos favourite and hide (`cosmos`), the Security Recycle Bin click (`security-recycle`), Save to vault (`claude-vault`); a refused or failed action marks nothing. main's 30-a-minute cap still holds. `tools/use-report.mjs` (read-only, counts only) reads these lines; no data shape changes.

**Batch 9 (act baseline, additive, no shape change):** for a Brief row verb MAIN writes the use mark and the renderer writes none (before this, Mark done and Confirm balance were counted twice, once by each side, and Commit and Open its folder also counted as acts in main). `dashboard/brief-act.js` marks `brief-act` / `act` only for a verb whose table entry marks (`quest-done`, `confirm-balance`), `brief-act` / `handover` for `commit` (the existing commit overlay opens; nothing changed yet) and nothing for `open-folder`. A repeat of a fact-changing verb on the same row is refused by main while the row is marked done, so one effective click is one mark. `tools/use-report.mjs` now prints per surface a count per action (open, act, handover, copy, log, resume), an "act days" column (distinct local-time days in the window, time zone stated) and one line "Open workspace: N acts on D days (bar 3 on 3, window 7 days to <date>)" read from the surface `launcher-workspace`, which joins the allowlist with its only sender in the launcher core. The audit log (`data/assistant-audit.jsonl`) gains a third `door` value, `app` (the running app's own launcher; tools `launcher_workspace` (Open workspace) and `launcher_open` (an entry), tier `run`; `reason` is a fixed step-name word, never an error text, and no line holds a path). Act counts from before this change are not comparable with counts after it; old logs are not edited.

#### `data/brief.json` — 2026-11-14 amendment: group rows, the aged slot and the quiet lane (frontend lane, batch 6, additive; v stays 1)

Written before the code lands (`dashboard/brief-quiet.mjs`, pure, new; `brief-core.mjs` calls it once). Nothing is removed or renamed: every rule id, key, severity and order, the cap of three, the 72 h standing test and the `more` count are unchanged, and every existing brief-core golden stays byte-identical except that a row of a collapsing rule with `count` above 0 gains `group` and the output gains `quiet`.

- **`items[]`/`overflow[]`/`standing[]` rows — `group`** (additive, only on a row of rule `secrets`, `unpushed`, `dirty`, `session-left-dirty`, `ci-red`, `prod-deploy-error` or `review-waiting` whose `count` is above 0): `{ n: count + 1, sinceAt: ISO | null, listAction: { kind:'go', tab:'projects', sub:'grid' } | null }`. `sinceAt` is the `firstSeen` first time of the STABLE key `group:<rule>`, which `brief.js` stamps in `brief-state.json`'s `firstSeen` next to the item keys (so the clock survives the worst project rotating; it is `null` on the first compute that sees the group; a group off the brief an hour starts a new clock through the existing gap rule). `listAction` exists only for the four rules whose own action goes to one project (`secrets`, `unpushed`, `dirty`, `session-left-dirty`). The row's own `action` is kept (the Commit verb reads `action.projectId`). The 72 h standing test still uses the exact item key, so a worse value still re-alerts.
- **`items[]` — `aged`** (additive, at most one row, only when fewer than 3 fresh rows exist): `aged: { since: ISO }`. A standing row of severity high or med can take the LAST slot: with `n` such standing rows (ranked order) and `d` = floor(now ms / 86400000) (UTC day), `pos = d mod (n + 1)`; `pos < n` puts candidate `pos` after the fresh rows and removes it from `standing` for that day, `pos == n` is a rest day. No standing row holds a slot two days running; low standing rows never enter `items`; with 3 fresh rows none does. The moved row has `aged` instead of a top-level `since`. `items` is still at most 3. An aged row never toasts (`shouldToast` treats it as no top), the ledger counts it live (items, overflow and standing are all live), and the act verbs see it in `items`.
- **`quiet`** (new top-level field, `null` when none): `{ key: "quiet:<rule>[:<kind>]", rule, kind: string | null, text, why, source, age, action }` — one fixed fourth line, NOT a slot: never toasted, never in `overflow`, never in `more` or any count, no `severity`. Candidates, in this order, the ones true now: `quiet-security-unstarted` (`data/security/status.json` absent or its walkthrough not started), `quiet-bridge-unpaired` (the same two-file rule `dashboard/reach.js` states), `quiet-money-unopened` (no `space-money` use mark in the retained day logs and no Money account; off while `money-empty` is on the brief), `quiet-source-dark` (a sensor file that existed and has not been written for 3 days; `kind` one of `pc-health`, `github`, `accounts`, `disk-history`; an absent file is never dark). ONE shows a day: index = floor(now / 86400000) mod (number of true candidates). The text names a source KIND only, from a fixed table: never a path, a name or an amount.
- **New brief input** `quiet` (`dashboard/brief-quiet-sources.js`, stat and read only, never throws): `{ security:{started}, bridge:{paired}, moneyOpened, sources:[{kind, mtimeMs}] }`; a `null` means "could not tell" and never fires a candidate.
- **`brief-state.json`:** `firstSeen` also carries the `group:<rule>` keys (they count toward the existing 200-entry cap and 7-day pruning).
- **Projection** (`brief-project.mjs`): the wording table gains one row per new rule id (`quiet-security-unstarted`, `quiet-bridge-unpaired`, `quiet-money-unopened`, `quiet-source-dark` with a fixed per-kind label table); `projectBrief` gains `quiet: { ref, rule, text } | null` and an `aged` boolean on `items[]`; `group`'s detail is not projected. The tray shows `quiet` as one disabled row under the standing line; `tools/brief-lines.mjs` prints one `quiet: <text>` line. Still no names, paths, ids or amounts.
- **MCP `hq_brief`** returns `quiet` as the file has it, except that a `quiet` whose `source` is `"money"` is left out while the Money switch (`data/money/access.json`) is off.
- **Renderer:** no template change and no new top-level vals key: the quiet entry rides inside the existing `brfStanding` list (appended after the real standing rows, its own tip); a group row's meta gains "oldest since <day>" and its button uses `group.listAction` when present.

### `data/.bridge-pairing.json` and the local bridge routes — pairing and the Brief (frontend lane, 2026-11-07, additive; `dashboard/assist-bridge-routes.js`)

Same server as `/ingest/*`, `/social/*` and `/claude/*` (`127.0.0.1:47821`). The loopback `Host` allowlist and the `X-HQ-Bridge: 1` header are checked first, as today. Only client: the WorkspaceHQ Bridge extension 0.7.0.

**`data/.bridge-pairing.json`**: `{ "v": 1, "origin": "<paired extension origin>", "pairedAt": ISO }`, written (atomically) only after the owner's Allow in the app's native dialog, together with `data/.bridge-token` (exactly the 64-hex token the extension proposed). Both are `.gitignore` patterns (`data/.bridge-token*`, `data/.bridge-pairing.json*`). The app never sends a token back.

| Route | Body / answer |
|---|---|
| `POST /pair` | `{code: <4 digits>, token: <64 hex>}` → `200 {ok}` after the owner's Allow; `403` denied, timed out (60 s) or malformed; `429` a dialog is already open or over the cap (3 tries per 10 minutes). Re-pairing always goes through the dialog |
| `GET /health?nonce=<32 hex>` | → `{ok, app:'workspacehq', bridge, needsToken, proof?}`; `proof` = HMAC-SHA256(token, nonce) when paired (additive) |
| `GET /assist/brief` | `200 {ok, brief: <the Brief projection above>}`; `401` pair first (no token file: fails closed); `403` wrong origin; `429` (120 an hour) |
| `POST /assist/open` | `{ref}` → `200 {ok}` (main maps the ref back to the item's full action in the current `brief.json` and opens the app there); `404` the ref is not in the current brief; `401`; `403`; `413` (bodies over 8 KB); `429` (60 an hour) |
| `POST /library/grab` (Bridge 0.8.0, batch 3) | `{path, pageUrl?, pageTitle?}` (X-HQ-Bridge: 1, X-HQ-Token, paired extension origin only; body at most 4 KB, drained, then `413`) → `200 {ok, duplicate?, indexed}` after the file was copied into `data/cosmos/imports/clip-<hash12>.<ext>` (`indexed` = its tags and title are already applied); `409 {ok:false, error:'Cosmos has no folder yet'}`; `400` bad path or body; `401` pair first; `403` wrong origin or the file is not exactly `<Downloads>/WorkspaceHQ/grabs/<host>/<file>` (the grab folder comes from main, never from the request; a symlink or junction out of it is refused); `404` file or grab folder missing; `413` file over 64 MB; `415` not PNG, JPEG, GIF, WEBP, MP4/MOV or WEBM by its first bytes, or the bytes disagree with the extension; `422` file changed while copied; `429` (120 an hour); `503` clip notes unreadable. Every answer is a sentence with no path, name or URL. Audited as `library.grab` (tier note, door browser) names-only; refusals share `library.refused` (20 an hour) |

Behaviour that tightens once a pairing exists (no shape change): the token is re-read when the file's mtime changes (no restart) and becomes live on every route (`/ingest`, `/social/*`, `/claude/*`, `/assist/*`); CORS reflects only the paired origin (other extension origins get no CORS headers and `403` on preflight). Each call that proves the token writes a `door: 'browser'` entry to `data/assistant-audit.jsonl` under its own name (`assist.brief`, `assist.open`; `pair` on success); every earlier refusal (no bridge header, unknown path, wrong origin, no or bad token, a failed `/pair`) is recorded as `assist.refused` (`pair` for a failed `/pair`) within a budget of 20 records an hour, so an unauthenticated caller can neither pick tool names nor flood the log.

As built (2026-11-07, additive): (1) until `data/.bridge-pairing.json` exists CORS still reflects any extension origin and no token is required, so today's unpaired extension keeps working and any extension can propose a pairing; once it exists, `/pair` alone is still reflected for every extension origin (a re-pair from another browser profile goes through the same dialog). (2) `/health` answers `bridge: '0.7.0'`. (3) The token store re-reads `data/.bridge-token` at most once a second (mtime, size, inode); a completed pairing invalidates it, so the new token binds on the very next request. (4) The extension adopts its pending token on the `/pair` answer, on a popup open, on the next focus flush and on the next 5-minute `hq-assist` tick, whichever first, once `GET /health?nonce` proves the app holds it.

### `data/delivery.json` — client delivery (frontend lane, 2026-11-07, additive; local only, gitignored)

Written only by `dashboard/delivery.js` (validated intents of at most 16 KB; atomic tmp → rename; a file that won't parse is quarantined as `.corrupt`, `-2`, `-3`). Never read by `collector/`. Pattern in `.gitignore`: `data/delivery.json*`.

```jsonc
{ "v": 1,
  "projects": { "<projectId>": {
      "client": true,
      "scopeFile": "<repo-relative .md path>" | null,
      "items": [{ "id", "text" /* ≤ 200 */, "milestone", "done", "doneAt" }],      // ≤ 200 per project; ids minted in main
      "lastCopy": { "at": ISO, "doneHashes": ["..."] } | null } } }
```

Checklist files in a client repo (SCOPE.md or a file the owner picked) are **read, never written**: main resolves the project path, takes the real path of the root and of the file, requires the file to sit inside the root, be `.md` and be at most 64 KB. The candidate list comes from a bounded walk (3 folders deep, skipping `node_modules`, dot folders, `dist`, `build`; at most 500 files looked at). No amounts, prices or payments are stored. Readers of this file: the renderer over `hq:delivery:*` (including `hq:delivery:clients`, the Projects › Clients list: one summary row per marked project built by `dashboard/delivery-clients.js` straight from `delivery-core.mjs`, reading `delivery.json`, `latest.json` and `accounts.json` once per read, no candidate walk, never writing) and the MCP `hq_delivery` (which also reads `latest.json` and `accounts.json`).

### `data/delivery/` — client delivery check (frontend lane, 2026-11-10, additive; local only, gitignored)

Written only by `dashboard/delivery-check.js`; never read by `collector/` or `build-data`. Pattern in `.gitignore`: `data/delivery/` (also covers temp files), pinned in `tools/gitignore-owner-data.test.mjs`.
Spec: `docs/superpowers/plans/2026-11-10-batch2-rest.md`. **Loopback only**: the check window loads a dev server on 127.0.0.1 / localhost / [::1] and nothing else; every non-loopback request is cancelled and counted by host, and a black-hole proxy covers what the app cannot see. The wording is "blocked and counted", never "nothing left your PC". Deployed-site checks are not built. Each candidate port is probed on 127.0.0.1 and on [::1] (a dev server may listen on one family only); a typed `localhost` is still rewritten to 127.0.0.1 and, only when nothing answers there but [::1] does, run loads [::1].

- `checks/<sha1(projectId) first 16 hex>.json` — the last report for a project, atomic tmp → rename, `{v:1, at, origin, phone:{width:390,height:844,scale:3}, routes:[{path, locale, title, loaded, width?, shot}], findings:[{id, level:'problem'|'heads-up'|'heuristic', route, text, ...}], counts:{problem, headsUp, heuristic}, languageSwitch, blocked:{count, hosts:[{host, count}]}, requestsSeen, truncated:{routes, requests, time}, summary, blockedLine, notes[]}`. Names-only: findings, counts, route paths and at most five 40-character samples per heuristic; no page text beyond that. Hosts only, at most 8.
- `shots/<16 hex>-<n>.png` — one phone-size PNG per checked route, at most 12 files in all (oldest deleted). Nothing serves them over IPC yet; the card shows only their count.
- Limits: 45 s per run, 6 language routes, 200 requests, one run at a time. A stored report that does not validate (v !== 1, wrong shape) reads as no report.

### `data/cosmos/` — Cosmos space (frontend lane, local only, gitignored) — 2026-11-07, additive

Rows written before the code lands. `dashboard/cosmos.js` (new, CommonJS) will be the only writer; the collector and
`build-data` never read this folder, and nothing here enters `window.DATA`, `latest.json` or any scan bundle.
Spec: `docs/superpowers/specs/2026-11-07-cosmos-space-design.md` (§3 files, §4 element ids, §5 channels and path rules).
The directory is gitignored as a pattern (it also covers temp files) and pinned in `tools/gitignore-owner-data.test.mjs`.

| File | Shape |
|---|---|
| `config.json` | `{ version, root, indexedAt }`. `root: null` = never indexed (shown differently from an empty library) |
| `library.json` | `{ version, generatedAt, root, idMap, works[], dupes }`. `idMap` = `{ version:1, entries:[{rel, id}] }`, the sticky map from relative path to element id (append-only: a known id is never changed, reused or re-suffixed; it survives every re-index). Each work: `id`, `rel` (root-relative, `/` separators), `title`, `type`, `width`, `height`, `orientation`, `color`, `palette`, `thumb`, `video`, `contentHash`, `perceptualHash`, `tags`, `createdAt`. Load-bearing: `id`, `rel`, `width`, `height` (an unknown size is written as 1:1 with `thumb: null`, never omitted) |
| `curation.json`, `curation.json.prev` | clusters, favourites, hidden, overrides: the irreplaceable half. `.prev` is the previous good copy, refreshed before every write |
| `cleanup.json` | dismissed duplicate clusters and junk candidates. Dismissals only; nothing here deletes a file |
| `thumbs/<id>.jpg` | 560 px JPEG thumbnails, rebuildable |
| `imports/` | files dropped onto the Feed, copied in and indexed like any other file; in the id map their path is `imports:<file name>` |
| `clips.json` | (batch 3) `{ v:1, clips:[{ file, host, pageHost, page, title, tags[], type, at, applied }] }`, capped at 5000, written atomically by `dashboard/cosmos.js` only (through `cosmos/clips.mjs`; a file that will not parse is moved aside as `.corrupt`, never emptied). `file` is the import name `clip-<hash12>.<ext>`, `host` the grab folder's own segment, `page` the page URL reduced to host and path (no query, no hash), `type` the clip-inferred type (the Feed type of a clip stays path-inferred: curation has no type override), `applied` = tags and title written through the curation apply path after an index run. **A clip is an import**: it sits in `imports/` as `clip-<hash12>.<ext>` (id-map path `imports:clip-<hash12>.<ext>`), the Downloads original stays (copy, not move), and it can be moved to the Recycle Bin from the Feed like any dropped file. Intake scratch lives in `.grab-tmp/` (never walked; orphans over an hour old are swept at startup) |
| `clips/` | reserved, unused (a clip is an import) |

Rules: writes are atomic (tmp + rename); a file that fails to parse is moved aside as `*.corrupt` and the read answers
`{error}`, it is never overwritten with an empty document (a library that will not parse keeps its `idMap` recoverable);
the root and every path come from a native dialog or from main, never from the renderer; no network, nothing leaves the machine.

As-built (2026-11-08, search core): the MCP server (`mcp/workspacehq/cosmos-read.mjs`, tool `hq_cosmos_search`) is a second, READ-ONLY reader of `library.json` (`works[]`, `generatedAt`) and `curation.json` (`hidden`, `overrides`); it writes nothing, skips hidden pictures, answers an error (never an empty list) when either file will not parse, and returns only id, title, type, tags and the root-relative path. The curation keys it reads (`favorites`, `hidden`, `overrides`) are unchanged.

As-built (2026-11-11, batch 3, library find): MCP `hq_library_find({q?, site?, since?, where?, limit?: 1-20})` (tier `read`; mcp/workspacehq/library-find.mjs) is a third READ-ONLY reader of `library.json`, `curation.json` and `clips.json` (the clips.json shape above is unchanged; an absent manifest is a valid empty one, a corrupt one degrades to library rows plus a note). It imports `runSearch`/`effectiveWorks` from the renderer's `cosmos-search.mjs`, so `q` has the SAME grammar as the Feed and `hq_cosmos_search`; at least one of `q`, `site`, `since` is required (a `q` over 200 characters is refused). Answer `{query, site, since, where, kind, total, shown, rows:[{id, title, type, tags (<=20), where:'clip'|'library', host? and at? (clips only), path, indexed}], importsFolder?, indexedAt, newestClipAt, pending, note}`: hidden pictures never, the owner's title/tag edits are what is searched, `path` root-relative (`imports:<file>` for a clip), `indexed:false` for a clip the index has not reached yet (`id` `clip:<file>`), `importsFolder` = the one absolute folder clips live in (inside the app's data folder, once per answer and only when a clip row is returned), `site` (a host or its registrable tail, case-insensitive) and `since` (24h/7d/30d on the grab time) narrow to clips, `where:'library'` with either is an error. Never bytes, a thumbnail, a hash, a colour record, the library's root folder or a page/CDN URL (the manifest keeps host and path only). Rows and `importsFolder` go into Claude's transcripts, which the Hub indexes locally; titles and tags come from web pages, so the tool description frames them as data. The `note` names the index time and says when the newest clip is newer than the library. Writes nothing; works with the app closed.

As-built (2026-11-08, main side; writers: `dashboard/cosmos.js`, `dashboard/cosmos/store.mjs`, `curation.mjs`, `importlocal.mjs`):
- Work rows gain `size` (bytes) and `mtimeMs` (the incremental index compares both before reusing a thumbnail) and, only when true, `approx: true`
  (the size is the thumbnail's own, good for the ratio only, or 1 x 1 with `thumb: null`). `dupes` is `{exact: [{key, ids, kinds, keeperId, reason}], near: [...same], junk: [{id, reason}]}`.
- `curation.json` = `{version:1, clusters:[{id, name, description?, elementIds[], createdAt, updatedAt, rule?:{query?, tags?}}], favorites:{id:true}, hidden:{id:true}, overrides:{id:{title?, tags?}}}`
  (a smart cluster has a `rule` and no hand-kept members); `cleanup.json` = `{version:1, dismissed:{clusters:{key: iso}, candidates:{id: iso}}}`.
  Both are written atomically (`<file>.<pid>.tmp`, then rename); `curation.json.prev` is refreshed from the current copy only when that copy parses.
- The id map may carry `retired:<id>` reservation entries (`{rel:'retired:<id>', id}`): an id minted before an import re-keyed that path to the old gallery's id
  stays reserved forever and is never re-minted or resolved to a file. A work thumbnail is `thumbs/<id>.jpg`; an id that is not a safe file name is stored as `thumbs/x-<sha1 prefix>.jpg`.
- Quarantine file names: a `curation.json`, `cleanup.json`, `config.json` or `library.json` that fails to parse or has the wrong shape is renamed `<name>.corrupt`, then
  `.corrupt-2`, `.corrupt-3` (an earlier one is never replaced). A damaged curation is restored from `.prev` when that is good; a library that will not parse leaves a
  stub `library.json` holding the id map salvaged from its text.

### `data/today.json`, the Hub op `activityBuckets` and `hq_today` — Today ribbon (frontend lane, 2026-11-11, batch 3, additive; local only, gitignored)

Rows written before the code lands. `dashboard/day-ribbon.js` (new, CommonJS) is the ONLY writer of `data/today.json`; nothing here enters `window.DATA`, `latest.json` or any scan bundle.

| Thing | Shape |
|---|---|
| `data/today.json` | `{ v:1, day:'YYYY-MM-DD', generatedAt:ISO, counts:{ claudeBlocks, claudeProjects, commits, asleepMinutes, browserMinutes } }`. Each count is a whole number >= 0, or `null` when that source could not be read (never a 0 that means "unknown"). Today's counts only, rewritten atomically (`today.json.<pid>.tmp`, then rename) every 10 minutes while the app runs and on each read of today. Numbers only: no project name, domain, commit message, path or Hub project id. |
| Hub op `activityBuckets({fromMs,toMs,bucketMin})` | -> `{ fromMs, toMs, bucketMin, buckets:[{ project_id\|null, start_ms, messages }] }`. Additive op next to `stats` (`dashboard/claude-hub/buckets.mjs`, a pure query over the store's handle; `store.mjs` and `hub.mjs` gain one line each). User and assistant rows only; subagent (sidechain) turns COUNT as Claude activity; forgotten chats and the instagram/facebook sources are left out; `[fromMs, toMs)`; window at most 8 days; counts and ids only, never text. `INDEX_VERSION` and the schema do not move; readers may answer it (read-only). An older Hub answers its unknown-op error and the ribbon's Claude lane says "update the Hub". |
| MCP `hq_today({daysAgo?: 0})` | tier `read`. Answer `{ day, isToday, asOf:'as of HH:MM', ageMinutes, appLikelyOpen, counts, summary, note }` or `{ error }`. Reads `data/today.json` read-only; with the app closed it answers the last file with its age and says so; a day other than today answers an error naming the app. Never a project name, domain, commit message or path. |

Ribbon sources (read in the main process, nothing leaves it): the Hub op above; the day log `logs/app-YYYY-MM-DD.log` (suspend / resume / start / alive / quit lines: "asleep" only between a suspend line and the next resume or start, "awake" only where the app's own lines are within 20 minutes of each other, anything else is "unknown"); `data/browser-activity.json` (`ts` and `focus_ms` only, the 3-day window; older days say "not kept"); a bounded local `git log --format=%ct` over the scan's tracked project paths (at most 40 repos, 3 s, no shell). No network.

### `data/today.json` — 2026-11-11 note on the lane `ref`

A ribbon lane's `ref` is a Hub project id (it can encode a folder). It goes to the main window only (the `hq:today:read` answer) and never into `data/today.json` or `hq_today`.

### `data/intents/*` and MCP `hq_brief_dismiss` — Brief mailbox (frontend lane, 2026-11-11, batch 3, additive; local only, gitignored)

Rows written before the code lands. A Claude session asks the RUNNING app to dismiss one Brief row through a file mailbox. `dashboard/intent-inbox.js` (new, CommonJS) is the ONLY writer of `data/intents/app.json` and `answers/*`; `mcp/workspacehq/app-door.mjs` (new) is the ONLY writer of `inbox/<id>.json`. Nothing here enters `window.DATA`, `latest.json` or any scan bundle; the door has a `verb` field so a later verb can reuse it (only `brief.dismiss` exists).

| Thing | Shape |
|---|---|
| `data/intents/app.json` | heartbeat `{ v:1, pid, at }`, rewritten every 20 s while the app runs, removed at quit. The door treats it as "the app is open" only when present, `at` is under 60 s old and `pid` is alive. Absent, stale or a dead pid: the door answers "the app is closed, nothing was changed" and writes NOTHING (no request is ever queued for later). |
| `data/intents/inbox/<id>.json` | request `{ v:1, verb:'brief.dismiss', ref, at, by:'mcp' }` (exactly these keys), at most 8 KB, `id` = 32 hex chars (16 random bytes), `ref` = 12 hex chars (the first 12 hex of sha256 of the item key, the `ref` already in `brief-project.mjs`). Written atomically (`<id>.json.tmp`, then rename). The app refuses a symlink, a directory, a foreign name, an oversize or unparseable file, an unknown verb, an `at` older than 10 minutes or more than a minute ahead of the clock, and a file whose mtime disagrees with `at`. At most 10 files are examined per pass (5 s sweep plus fs.watch). |
| `data/intents/inbox/<id>.taken` | the claim: the app renames the request to this before deciding, so a second claimant gets ENOENT and does nothing. A `.taken` found at app start is NEVER re-run: it is answered `interrupted, it may have run` and audited as `may have run`. |
| `data/intents/answers/<id>.answer.json` | `{ v:1, ok, outcome? \| error?, at }`, words only (never an item's text, key or ref). Written atomically (`<id>.answer.json.<8hex>.tmp`, then rename). `ok:true` (`outcome:'dismissed'`) ONLY when the Brief's dismiss path returned `changed === true`. The door deletes the answer it reads; the app sweeps unread ones after 1 hour. |
| decision (app side) | (1) a cap of 10 applied dismissals an hour counted from the audit lines below (an applied line and a `may have run` line both count); (2) the ref must resolve to exactly ONE row of the Brief's current top three (the set the app's own dismiss accepts); none, two, an overflow row or a standing row is refused in words; (3) never a high-severity row and never rule `secrets` (the owner can still dismiss those in the app); (4) apply through `dismissKey(key)` (additive on the `brief.js` init return, the SAME path as `hq:brief:dismiss`, returning the real `{ changed }`). |
| audit | `data/assistant-audit.jsonl` gains names-only lines `tool:'intent.applied'`, door `mcp`, tier `note`, written by the app (`ok:true` = applied; `ok:false`, reason `may have run` = found claimed at start). No ref, key or text. The MCP guard has already audited the `hq_brief_dismiss` call itself. |
| MCP `hq_brief_dismiss({ ref })` | tier `note`, 10 an hour (`LIMITS.noteTools` in `assist-core.mjs`; other note tools stay 30). Argument: ONLY a 12-hex `ref` (a key, an index, a rule id or text is refused before any file is written). Answer `{ ok:true, outcome:'dismissed' }` or `{ ok:false, error }`, words only. A timeout answers "no answer, check the app" and leaves the request for the app's own 10-minute expiry. |
| MCP `hq_brief` rows | additive: every returned row (`items`, `overflow`, `standing`) gains `ref` (12 hex, the SAME `refOf` as `brief-project.mjs`). The raw `key` stays in the row for now (existing shape; additive-only), and `hq_brief_dismiss` ignores it. Open question: drop `key` from `hq_brief` rows in a later breaking window. `hq_brief` rows, now with `ref`, go into Claude transcripts, which the Hub indexes locally. |

The real refresh from a session is NOT part of this: `hq_scan_trigger` stays collector-only until the structure lane's `assemble.mjs` flag lands (see HANDOFF ASKS). Captures and quest-done from a session keep their existing direct-file paths.

### `data/brief-ledger.json` — what the Brief noticed and how it ended (frontend lane, 2026-11-11, batch 3, additive; local only, gitignored)

Row written before the code lands. `dashboard/brief-ledger.js` (new, CommonJS; engine `dashboard/brief-ledger.mjs`, pure) is the ONLY writer. `brief.js` hands it each computed brief after the `data/brief.json` write; nothing else reads or writes it but the two IPC channels in IPC-CONTRACT "Brief history". No MCP tool reads it.

| Thing | Shape |
|---|---|
| `data/brief-ledger.json` | `{ v:1, open:{ <12-hex ref>:{ rule, source, severity, count, first, last, acted? } }, closed:[{ rule, severity, count, first, ended, how }], busyFrom, lastClearShownAt }`. The ref is the SAME `refOf` as `brief-project.mjs` (the first 12 hex of sha256 of the item key): the raw key, a name, a path, an amount and free text are never stored; wording comes from the `WORDING` table by rule id at read time. `how` is one of `resolved`, `acted`, `dismissed`, `changed`, `silent`. `closed` is kept 30 days, at most 300; open entries not live for 30 days close as `silent`. `count` and `busyFrom` (ISO, when the list last went from empty to non-empty) are additive fields beyond the plan sketch. |
| writes | atomic (`brief-ledger.json.<pid>.tmp`, then rename). A file that cannot be read is moved aside to `brief-ledger.json.corrupt` (a second one to `brief-ledger.json.corrupt.<ms>`), never emptied silently; the read answer's `notice` says so. The first observe of a process is a cold start: nothing closes. |
| ignore | `.gitignore` carries `data/brief-ledger.json*` (json, `.tmp` and both corrupt forms), pinned in `tools/gitignore-owner-data.test.mjs`. |
| rules | A key leaving the Brief is not "resolved" unless nothing hides it (rows below rank 12 stay open), no same-rule row is live (else `changed`), it carried no `acted` marker (else `acted`), its source answered (a source named in `errors`, or a live scan-stale/scan-failed row, makes it `silent`) and it was not in `brief-state.json` `dismissed` (else `dismissed`). `brief-core.mjs` and its goldens do not move. |

#### Batch 8 additions to `data/brief-ledger.json` (frontend lane, 2026-11-16, additive; spec `docs/superpowers/specs/2026-11-16-play-the-work-design.md` stage 0)

Row written with the code, in the same work block. Nothing is removed or renamed; a file written before this batch loads unchanged (`v` stays 1) and a caller that gives no subjects behaves exactly as before.

| Thing | Shape |
|---|---|
| open entry | `+ subjectRef?` (12 hex: sha256 of `subject|<rule>|<subject>`; the subject is not stored, but the ids are guessable so the file stays on this machine), `+ actedVerb?` (the verb of the `acted` marker). `first` carries across a value change for the same rule and subject, and from a set-aside row that returns. |
| closed entry | `+ subjectRef?`, `label?` (`in-place` | `marked-done` | `scan-confirmed` | `unknown`, only on `resolved`/`acted`), `hold?` (`pending` | `held` | `came-back` | `never`), `heldUntil?`, `heldAt?`, `cameBackAt?`, `setAside?` (true on a dismissal). `how` keeps its five values. |
| ledger | `+ obsAt` (ISO of the last observation, null before the first; used only to see a gap). |
| the subject | A live row may carry `subject` (the project, bill, quest or account it is about; '' when a rule is about nothing in particular). It exists IN MEMORY only: `brief.js` strips it before `data/brief.json` is written and hands it to the ledger as `opts.subjects[key]`; `hq_brief`, the tray rows, the Bridge badge, the phone file and `brief-project.mjs` never carry it (pinned in tests). The ledger file stores `subjectRef` only, never the subject. |
| closure | A row leaving while a same-rule row is live is always `changed`, never a clear and never held (corrected 2026-11-16 in the batch 8 taster fixes: a rule shows only its top subject, so a different subject taking the row can be an overtake, not a fix; a real clear under a still-live rule is therefore undercounted rather than claimed). A close is decided as acted, silent or resolved only when no row of that rule is live. |
| hold | `in-place` (a verb that changed a fact) and `scan-confirmed` (a collector-sourced row left and its source answered) are `pending` for 72 h of observation. A gap over one day between observations restarts the 72 h; the same rule and subject live again before it passes makes the clear `came-back`. `marked-done` (the quest verb: a self-report) and `unknown` (github, vercel, claude-code rows, whose quiet-but-old data the ledger cannot see) are shown and never held. A dismissal is set aside: never a clear, never held. A `pending` clear read from a file with no readable `heldUntil` is given a full 72 h from the later of its end and the moment the file was loaded, so a damaged file never mints a held clear early. |
| `hq:brief-history:read` | additive fields only: `clears:{ inPlace, markedDone, scanConfirmed, unknown }` (this week, one per rule and subject), `heldThisWeek` (counted among the clears that ended this week, so it is never more than them), `pendingNow`, `cameBackThisWeek`, `openCount`, `oldestOpen:{ since, after }|null` (since the app first noticed it; rows in pc-blood, pc-ember, claude-sync, review-waiting are left out), `outside:{ count, rules }`, `setAside:{ count, oldest, items }`; each entry may add `label`, `hold`, `setAside`. Counts are derived from the ledger on every read and never stored; there is no total or score. |

### `data/disk-history.json` and System > Machine "How the PC changed" (frontend lane, 2026-11-11, batch 3, additive; local only, gitignored)

Row written before the code lands. `dashboard/disk-history.js` (new, CommonJS) is the ONLY writer of `data/disk-history.json`: it copies `data/pc-health-disk.json` (owned by structure, unchanged) once per local day, off the boot path (5 s after start, every 6 h, and 1.5 s after the source file changes). `dashboard/machine-history.js` (new, read-only) answers the one IPC channel in IPC-CONTRACT "Machine history" and starts the disk copy. Nothing reads either file at boot; the first read happens when System > Machine first renders.

| Thing | Shape |
|---|---|
| `data/disk-history.json` | `{ v:1, rows:[{ day:"YYYY-MM-DD" (the LOCAL day of the snapshot), at:ISO of the snapshot, partial:boolean, items:[{ label, gb }] }] }`. Labels and GB only, never a path (a path-shaped label is cut to its last segment, a folder with no label is left out and marks the row partial). One row per local day, at most 120 days. A later snapshot of the same day replaces the day's row, except an older snapshot never replaces a newer one and a partial one never replaces a complete one. |
| writes | atomic (`disk-history.json.<pid>.tmp`, then rename); a same-content tick writes nothing. A file that cannot be read is moved aside to `disk-history.json.corrupt` (`.corrupt-2`, ...), never emptied silently. A file written by a newer app (`v` > 1) or over 2 MB is left alone and never overwritten. No source file means nothing is written, not even an empty file. |
| ignore | `.gitignore` carries `data/disk-history.json*` (json, `.tmp` and every corrupt form), pinned in `tools/gitignore-owner-data.test.mjs`. |
| `data/pc-health-history.json` (unchanged, structure's) | Cautions for any reader, none of them a shape change: `at` is zone-less LOCAL time; `temp` is temp-FILES GB; `pingMs` and `updateDays` are 0 when unknown (a gap, not a reading); the window is 96 checks. The panel never surfaces `gpuDriverDays`, `gpuTempC` or `battery`. |
| the Estimate | A straight line over the valid free-disk readings, only on the owner's press; it refuses with words below 8 readings, below 14 days of span, or when the line is flat or rising, and otherwise says "about N days of room, if nothing changes". The Brief's disk row and `brief-core.mjs` and its goldens do not move. |

### `data/security/*` and the MCP `hq_footprint` — the Security space (frontend lane, 2026-11-11, batch 4, additive; local only, gitignored)

Rows written before the code lands. `dashboard/security-store.js` (new, CommonJS) is the ONLY writer of `data/security/`; `dashboard/security-vault.js` (new) is the ONLY code that runs `keepassxc-cli`, and only inside a refresh the owner pressed. Nothing reads or writes these files at boot except the cheap export/conflict scan (60 s after start, then every 6 h), which only updates `status.json`. No secret is ever written: the engine (`dashboard/security-core.mjs`, pure) parses the plaintext export in memory, reduces it to names and flags and drops the rest (no password, note, one-time-code seed, username or URL path survives). Fixtures are invented (`example.test`, `acme.test`, `alpha-site.test`, `owner@example.test`).

| Thing | Shape |
|---|---|
| `settings.json` | `{ v:1, vaultPath:string|null (absolute, ends .kdbx), keyFilePath:string|null (absolute), cliPath:string|null (absolute), refKey:'enc:<base64>'|null, walkthrough:{ [stepId]:{ done:boolean, at:ISO } } }`. `refKey` is the random per-install key for identity refs and exists ONLY as `enc:` (safeStorage); it is null when safeStorage is unavailable, and then no identity ref is made anywhere. Never read by the MCP tool. |
| `map.json` | `{ v:1, refreshedAt:ISO, accounts:[{ id:'k-<12 hex of sha256(uuid)>', title, host:string|null (hostname only), group, created:ISO|null, modified:ISO|null, totp:boolean, passkey:boolean, strength:'weak'|'fair'|'strong'|'empty', reuseGroup:integer|null (renumbered 1..n per refresh), old:boolean, identityRef:string|null, breached:boolean|null (null = not checked) }], identities:[{ ref:'i-<12 hex of HMAC-SHA256(refKey, lower-cased value)>', kind:'email'|'phone', label:'enc:<base64>'|null }] }`. A label is `enc:` (safeStorage) or null (shown as "locked"), NEVER plaintext; a ref is an HMAC under the per-install key, never a bare hash (a bare hash of an email or phone is reversible by dictionary). |
| `owner.json` | `{ v:1, accounts:{ [id]:{ signInWith?, recoveryRef?, twofa?:'ente'|'sms'|'passkey'|'none'|'unknown', hiddenFromClaude?:boolean, archived?:boolean } }, manual:[{ id:'m-<12 hex>', title, host, createdAt:ISO }], identities:[{ ref, kind, label:'enc:...' }] }`. The owner's own edits; they survive a refresh that renames or removes the entry (an edit whose id is gone shows as "not in vault"). Any other key is refused by the writer. |
| `snapshots.jsonl` | one line per refresh: `{ at:ISO, accounts, identities, flags:{ weak, reused, breached, no2fa, old, notInVault } }`, numbers and the ISO `at` only; the last 400 lines are kept. |
| `status.json` | `{ v:1, at:ISO (stamped on EVERY write, including a scan write), refreshedAt:ISO|null, breachCheckedAt:ISO|null (set only by a refresh whose breach check ran to the end), counts:{ accounts, identities, weak, reused, breached, no2fa, old, notInVault }, exportsFound:number, conflicts:number, email2faDone:boolean, walkthroughStarted:boolean }`. Numbers, booleans and timestamps only: the Brief, the tray, the Bridge badge and the Reach row read THIS file, never `map.json`. |
| writes | atomic (`<name>.<pid>.tmp`, then rename). A failed refresh writes nothing and leaves the previous `map.json` byte for byte. |
| ignore | `.gitignore` carries `data/security/` (every file and every `.tmp`), pinned in `tools/gitignore-owner-data.test.mjs` (`map.json`, `owner.json`, `settings.json`, `status.json`, `snapshots.jsonl` and a `.1234.tmp` variant of each). |
| the one outbound call | The Have I Been Pwned range GET (`https://api.pwnedpasswords.com/range/<5 hex>`, header `Add-Padding: true`, a generic User-Agent) ONLY inside an owner-pressed refresh with the "check breaches" box on: 5 hash characters of a SHA-1 leave the PC, never a password, name or account. Off, offline or a failed prefix = "not checked" (`breached:null`), never "safe". |
| export / conflict scan | By file NAME only at the top level of Downloads, Desktop and Documents (never opened, never recursed); the Brief and Health wording says "may be" (a name match is a guess). A `.kdbx` is never listed. Moving a listed file to the Recycle Bin happens only on the owner's click per file. |
| MCP `hq_footprint({ q?, flag?, limit? })` | tier `read`. Answer `{ refreshedAt:ISO, rows:[{ name, host, flags:string[], twofa, archived }], hiddenCount:number, total:number, note }` or `{ error }`. At most 50 rows (default 20); `flag` is one of `weak|reused|breached|no2fa|old|not-in-vault`; `q` (max 100 chars) matches title and host case-insensitively. An account the owner marked `hiddenFromClaude` is ONLY counted in `hiddenCount`, and `hiddenCount` is over the whole map whatever `q` and `flag` say. Identities, labels, usernames, groups, ids and the vault path never appear. With no refresh yet: `{ error:'the Security map has not been refreshed yet - open WorkspaceHQ > Security' }`. Honest limit: the switch hides an account from the tool only; a session with file access to the data folder could still read the files. Details pinned by tests (2026-11-11, doors dish): `twofa` is the owner's answer (`ente|sms|passkey|none|unknown`) or, with none given, `totp` or `passkey` as the vault shows (`totp` is the one value outside the owner's enum), else `unknown`; `flags` come from the map (weak = strength weak, reused = a reuse group, breached = true only, no2fa, old, not-in-vault = a hand-added account); `total` counts visible matches only and `hiddenCount` the hidden ones over the whole map; a title that is itself an email address or phone number is replaced by the host (or "unnamed account"); a corrupt `owner.json` is an error and no rows, because the hide switches could not be honoured. The Brief and the Reach row read `status.json` only: `counts.breached` and `counts.reused` are read flat; the Reach row `breach-check` is unknown until `breachCheckedAt` is set and never closed. |
| the engine's failure words | An export the engine cannot read as plaintext (any protected value, a truncated or malformed document) is `unreadable export`, never a map of wrong health. The keepassxc-cli flags and XML shape are written from the documented format and an invented fixture; the owner's first real refresh is the real check. |

### Hub op `snapshot` and the day-log event `hub-snapshot` — a daily read-only copy of the chat index (frontend lane, 2026-11-14, batch 6, additive; local only)

Row written before the code lands. `data/claude/hub.sqlite` is the only copy of chats whose transcripts are gone from disk, and nothing backed it up. The Hub (`dashboard/claude-hub/hub.mjs`) gains ONE additive op next to `forget`; `INDEX_VERSION` and the schema do not move.

| Name | Shape |
|---|---|
| Hub op `snapshot({dest})` | `dest` is an absolute file path. -> `{ ok:true, bytes, ms, counts }` or `{ error }`. Implemented by `dashboard/claude-hub/snapshot.mjs` `snapshotTo`: `VACUUM INTO` a temp file beside `dest` (a raw copy of a live WAL database is never taken; it also works on a read-only connection, so a reader Hub can answer it), then the temp copy is opened read-only and must pass `PRAGMA integrity_check`, carry the Hub's `meta.schema_version` and give per-table row counts, and only then is it renamed to `dest`; on any failure the temp file is removed and `dest` is untouched. The writer Hub runs it inside `serial()` (so it waits for the in-flight ingest batch and the copy sits at a batch boundary); a reader runs it directly. It refuses a `dest` that is inside the repo (after `path.resolve` and `realpath`, case-insensitive on win32) or whose path has a segment named like a synced folder (OneDrive*, Dropbox, Google Drive / GoogleDrive, iCloud*, Syncthing, Sync, Box, MEGA, pCloud), so it is safe even if the caller were wrong; the refusal reason carries no path. Counts and sizes only in the answer, never message text. |
| Day-log event `hub-snapshot` | One line per attempt in `logs/app-YYYY-MM-DD.log` through `appLog.event`: `{ ok:true, bytes, ms, kept }` or `{ ok:false, reason }`, reason one of `timeout`, `hub-down`, `hub-error`, `refused`, `verify-failed`, `disk-full`, `folder`, `missing`, `lib`, `unexpected` (a code, never the Hub's error text, because that can hold a path). No path in any field. Idle skips (warm-up, Hub not ready, backfill running, already done today) log nothing. A failure never becomes a Brief row, a toast or a throw. |

Main side (`dashboard/hub-snapshot.js`, new, off the boot path; ONE `init` line in `main.js` after the Hub init): checks every 30 minutes, never in the first 5 minutes after start, and takes at most one snapshot per calendar day, only when the Hub answers `health` with state `ready` and no backfill in progress and no `hub-YYYY-MM-DD.sqlite` exists yet for today; a day that keeps failing is tried at most three times. The request carries a 120 s timeout; a timeout is just a failed snapshot. Default folder `%LOCALAPPDATA%\WorkspaceHQ\hub-snapshots` (`os.homedir()/AppData/Local` fallback), env override `HQ_HUB_SNAPSHOT_DIR`; files `hub-YYYY-MM-DD.sqlite`, the newest 7 kept (older `hub-YYYY-MM-DD.sqlite` names are deleted, nothing else is ever touched). Restore dry run: `node dashboard/claude-hub/snapshot.mjs --verify <file>` (read-only; exit 0 good, 1 bad file, 2 usage). A snapshot is a full copy of the index including its masked text, so it must stay off synced folders. VACUUM INTO is one synchronous call inside the single-threaded Hub process, so other Hub ops wait for the copy; if the measured time on the real index is over 3 s, a follow-up runs it in a short-lived child against a read-only connection. No IPC channel, no MCP tool, no renderer or vals change.

## 2026-10-16 · struct · quests re-raise (additive)
A done quest whose condition returns is raised again as a NEW quest with id `<old id>-r<N>` (N ≥ 2),
`created` = that scan's date and `reopened_from` = the old id; the old done quest stays in `quests[]`
for history. A dismissed quest is never re-raised. No shape change: `reopened_from` is a new optional
string field on quest objects. Also: `collector/enrich.mjs` now launches Claude through the real
binary (or the npm shim via a shell) — Node ≥ 20.12 refused the `.cmd` shim, so every scan since
August carried the 2026-08-10 enrichment forward; the default model is the CLI alias `sonnet`.

## 2026-10-26 · struct · pc-health.json says more (additive)
`data/pc-health.json` (gitignored sidecar, `collector/pc-health.mjs` → shaping in `collector/lib/pc-health.mjs`):
- `organs[gpu].value` is now the real VRAM of the biggest GPU (display-class registry `qwMemorySize`, or nvidia-smi's
  total); WMI's 32-bit `AdapterRAM` capped every card at ~4 GB. Fix commands and their `danger` levels are unchanged
  (main.js `hq:health-fix` still whitelists only `danger:'safe'`); the disk organ gains one safe fix (Storage settings).
- New optional organ `battery` (`value` = %, only when Windows reports a battery).
- New optional `detail`: `{ gpus[], gpuLive|null, topRam[], topCpu[] (share of the whole CPU), hogs|null {at, partial,
  items[{path, label, gb}], fresh}, recycleGB, storage[], battery|null, power{plan}, network|null, displays[],
  rebootPending, startupApps[], uptimeHrs, unreadable[] }` and `trends[{id, dir, bad, text}]` (only what the history backs).
- `host` gains `plugged`, `gpu`, `vramGB`. `data/pc-health-history.json` keeps 96 samples (+ `gpuTempC`, `battery`).
- New gitignored cache `data/pc-health-disk.json`: the folder-size breakdown, re-measured at most every 6 h.
Older sidecars without `detail`/`trends` stay valid: every consumer treats them as absent.

## 2026-10-26 · struct · new sidecar data/github.json (additive, owner-authorized)
`data/github.json` (gitignored — holds private repo names and PR titles; `collector/github.mjs` → shaping in
`collector/lib/github.mjs`, optional pipeline step after pc-health). Read-only, through the owner's own `gh` login
(no stored token); two GraphQL calls; a snapshot younger than 10 min is kept (`--max-age=<s>` overrides).
- `{ v:1, state:'ok', at, login, partial, errors[], totals{repos, private, archived, stars, openPrs, openIssues,
  ciFailing, cloned, waiting|null}, repos[{full, name, url, private, fork, archived, pushedAt, stars, forks, desc, lang,
  openPrs, openIssues, branch, lastCommit{at,title}|null, ci:'success'|'failure'|'error'|'pending'|null, local:path|null}],
  waiting[{kind:'review'|'assigned'|'on-your-repo', repo, number, title, url, updatedAt, author, draft, ci}],
  mine[{kind:'mine', …same}], issues[{repo, number, title, url, updatedAt, author}] }` — lists capped at 30, newest first.
- Failure: `{ v:1, state:'no-gh'|'signed-out'|'error', at, error }`; when a good snapshot exists it is kept instead,
  with `stale:true, staleReason, checkedAt`. `partial:true` (+ `totals.waiting:null`) = the PR/issue search failed.
- `local` = a clone found on this machine (scanned project paths + direct children of Documents and Desktop) whose
  `origin` points at the repo. `latest.json` / `projects[]` are untouched (remote-only repos are Front B's job).
- `dashboard/build-data.mjs` bakes it as `DATA.github` (null when absent).

## 2026-10-26 · struct · own repos become projects (additive, owner-authorized — data overhaul Front B)
`projects[]` grows on its own: besides the hand-kept `products[]`, every git repo under `root` and the new
`discover_roots` (config; seeded `["~/Desktop"]`, up to `discover_depth` = 3 levels) becomes a scored project when its
GitHub owner is in `owner_logins` (seeded with the owner's login), it has no remote at all, or it is on `adopt`.
Respected as before: `ignore` (top-level names under root), configured products / vaults / clones (neither candidates nor
searched inside). Never descends into a repo, `node_modules`, dot-folders or pruned names; a worktree/submodule (`.git`
file) is not a project. Third-party clones stay inventory.
- raw-metrics `products[]` and latest.json `projects[]` gain optional `discovered: 'owner'|'no-remote'|'adopted'` on
  those entries only (absent on configured products — the golden sample is unchanged).
- Their `id` is a slug of the folder name (parent-qualified, then numbered, on a clash); `name` is the folder name
  (a generic one like `theme` gets its parent's name in front). `path` stays relative to `root` when inside it; a repo
  outside `root` (Desktop) carries its absolute path with forward slashes.
- Main accepts an absolute project path outside Documents only when it is exactly a tracked project's path in the
  current latest.json (`dashboard/project-paths.js`, used by main.js `resolveProjectPath` and session-api.js).
- The first scan with this on found 15 own repos (24 projects); the collector takes ~40 s instead of ~15 s.

## 2026-10-26 · struct · new sidecar data/accounts.json — Vercel + Supabase (additive, owner-authorized — Front D3)
`data/accounts.json` (gitignored — private project names; `collector/accounts.mjs` → shaping in `collector/lib/accounts.mjs`,
optional pipeline step after `github`). Read-only through the owner's own CLI logins, no stored token: Vercel = `vercel api`
GETs (`/v9/projects`, `/v6/deployments`, `/v2/user`, `/v2/teams`), Supabase = `supabase projects list -o json`. Each
account is reused when younger than 10 min (`--max-age=<s>`).
- `{ v:1, vercel, supabase }`, each either `{ state:'ok', at, …, totals, projects[] }` or `{ state:'no-cli'|'signed-out'|'error',
  at, error }` (a failure keeps the last good snapshot with `stale:true, staleReason, checkedAt`).
- vercel ok: `{ user, partial, errors[], totals{projects, prodFailing, building}, projects[{name, framework, repo:'owner/name'|null,
  dashboard, prod|null, latest|null, updatedAt}], deploys[] }`; a deploy is `{project, state:'ready'|'error'|'building'|'queued'|
  'initializing'|'canceled'|'blocked'|'unknown', target, url, at, commit, branch}`; deploys = 20 newest. prodFailing = production
  deploy in error or blocked.
- supabase ok: `{ totals{projects, unhealthy}, projects[{name, ref, region, status, createdAt, dashboard}] }`.
- `dashboard/build-data.mjs` bakes it as `DATA.accounts` (null when absent).

### `data/.brief-file.json` and the phone file `workspacehq-brief.txt` — the Brief on the phone, no bot (frontend lane, 2026-11-14, batch 6, additive; local only)

Row written before the code lands. The Brief only reaches the owner while a PC window or the tray is in view. When the owner PICKS a folder they already sync to their phone (Settings > Reach > Phone brief file > Pick folder), the app keeps ONE small text file there. OFF by default: with no folder picked nothing is written anywhere, and a repo folder, a drive root, a relative path or a missing folder is refused.

| Name | Shape |
|---|---|
| `data/.brief-file.json` | `{ v:1, folder:string|null, lastWriteAt:ISO|null, lastError:string|null }`. Written only by `dashboard/brief-file.js` (atomic: temp file then rename). `folder` is the owner's pick and never leaves this file: the renderer and Reach only ever see its last path segment. `lastError` is words (`could not write the file (EBUSY)`, or a fixed refusal reason), never a path. Gitignored; a crashed write leaves `.brief-file.json.<pid>.tmp`. |
| `<folder>/workspacehq-brief.txt` | At most 600 characters, built by `dashboard/brief-file-core.mjs` from the SAME screen-safe projection the tray uses (`brief-project.mjs` `projectBrief`): line 1 `WorkspaceHQ brief - HH:MM`, then the tray's status line, up to three `urgent|soon|when you can - <fixed wording>` rows (the tray's own `new` word kept), the `+N more` line, the standing line, and the quiet line when the unclogged Brief has landed (absent is fine). Counts and fixed wording only: no names, paths, amounts, ids, refs, rule ids or `why` text. A brief 30 minutes old or more says so in one line and lists no items, exactly like `tools/brief-lines.mjs`. |

When it writes: `brief.json` changes (watched, 2 s debounce) and the text minus its time line differs from the last write, or 10 minutes passed since the last write (so the time stays true). The write is atomic; when a sync client holds the target and the rename fails it falls back to ONE direct write. The folder is re-checked on every write (a folder that became a repo path is refused). A failure keeps the last file, sets `lastError` and tries again later; it never throws and is never a Brief row. `main.js` gains one `init` line; there is no `onBrief` hook (the module reads the files `brief.js` already writes).

Reach: `reach.js read()` gains the row `brief-file` (additive to the Reach rows): `ok:true` when a folder is set and the last write was within a day, `ok:false` with the step "Pick a folder you already sync to your phone" when none (or nothing written for a day), `ok:null` when the state file is unreadable; the detail says the folder's LAST segment and "last written HH:MM", never the full path. The row carries additive `actions:[{id:'brief-file-pick',label:'Pick folder'},{id:'brief-file-clear',label:'Turn off'}]`: the generic Reach row-action loop (any row may carry `actions`; the renderer maps known ids to handlers). New IPC channel: IPC-CONTRACT.md `hq:reach:brief-file`. No MCP tool, no vals key, no template change beyond that loop. The row lives in `dashboard/brief-file-row.mjs` (imports only `node:path`, loaded lazily by `reach.js`, re-exported by `brief-file-core.mjs`), so a copied root that lacks it answers an unknown row and no other row is touched. The MCP `hq_activity` door rows drop the row's `actions` and say "a folder" where Settings names the owner's folder.

### `data/.world-key`, `data/world/pins.json` and the local bridge routes — the map (`/world/*`) (MAPS HQ, 2026-11-25, additive; local only, gitignored; `dashboard/world-routes.js`, `dashboard/world-project.js`)

Row written before the routes were wired. Same server as `/assist/*` (`127.0.0.1:47821`, loopback Host check first). MAPS HQ (`maps-hq/`) is a standalone page, NOT a WorkspaceHQ space and NOT an MCP tool, so the FREEZE RULE is untouched; it keeps the same use-bar kill rule.

| Thing | Shape |
|---|---|
| `data/.world-key` | 64 hex + newline, created once by `world-routes.js` (`wx`, mode 0600). A damaged file is never replaced (the routes answer 503, `tools/world-url.mjs` says to move it aside). Pattern `data/.world-key*`. |
| `data/world/pins.json` | written by the owner by hand (no writer in P1): `{ v:1, hq:{lng,lat,label?}|null, districts:[{ id:/^[a-z0-9][a-z0-9-]{0,39}$/, name (≤40), kind:'client'|'studio'|'atelier', at?:{lng,lat} (2026-12-22, additive: where the district really stands; label dropped), fixer?:{lng,lat,label?}, projects:[project id] }] }` (≤24 districts, ≤60 projects each). Validated field by field in `cleanPins`; unknown fields dropped. Pattern `data/world/`. |
| `GET /world/`, `/world/<file>` | the built map from `maps-hq/dist` (no data inside, no key). Only `.html .js .mjs .css .json .svg .png .webp .woff2 .txt .ico .wasm` (`.wasm` 2026-12-22: the bundled Draco decoder), no dotfiles, real path must stay inside the root, ≤16 MB. HTML carries a CSP (`default-src 'self'`; `connect-src` and `img-src` add only the hosts of the basemap in use, plus Overture's bucket and `s3.amazonaws.com` (terrain) with ground `real`, see `providers.json`; `script-src` adds `'wasm-unsafe-eval'` only with `google-3d`; `frame-ancestors 'none'`), every file `Referrer-Policy: strict-origin` and `X-Frame-Options: DENY`. `503` while not built. |
| `data/world/providers.json` | (2026-12-22) written only by `tools/world-providers.mjs`: `{ v:1, basemap, ground:'city'|'real', keys:{google?,maptiler?,protomaps?}, url?, custom?:{kind:'style'|'raster', url, hosts, attribution} }`. Registry and validation: `dashboard/world-providers.js`. No file = `openfreemap` + `real` (open data, no key). A damaged file is reported and never overwritten. |
| `data/world/build.log` | (2026-12-23) written by `dashboard/world-window.js` when the app builds the map: the npm output of the last build, at most 256 KB a step. For the owner to read; nothing reads it back. |
| `data/world/buildings.geojson` | (2026-12-22, optional: without it the page reads the same footprints live from Overture's public bucket) written only by `tools/world-buildings.mjs`: Polygon features `{ h: metres, est: true when guessed }` from Overture Maps. |
| `GET /world/providers` | header `X-HQ-World` → `200 {ok, provider:{basemap,label,ground,missing,live,terrain,key?,url?,custom?}, error?}`: the basemap in use and only its key. 120 an hour. |
| `GET /world/buildings` | header `X-HQ-World` → `200` GeoJSON (≤48 MB), `404` not fetched, `503` too big. 120 an hour. |
| `GET /world/state` | header `X-HQ-World: <key>` → `200 {ok, world}` / `{ok, world:null, reason:'no scan yet'}`; `401` bad key; `429` (600 an hour); `503`. No CORS headers ever, so only the same-origin page reads it. |
| `POST /world/open` | header `X-HQ-World`, body ≤4 KB `{target: {kind:'brief', ref:<12 hex>} | {kind:'project', id} | {kind:'quest', id}}` → main finds it again in `brief.json` / `latest.json` and calls the app's own `openAt` (brief: the item's own action via `assist-bridge-routes` `routeOf`; project: `{tab:'projects', projectId}`; quest: `{tab:'tasks'}`) → `200 {ok, note?}`; `404` not found (a Money or Security row is never opened from here, even by its real ref); `403` `Sec-Fetch-Site` cross-site or a foreign `Origin`; `400`/`413`/`429` (60 an hour)/`503`. It never runs, writes or sends anything. |

`world` (v 1, `projectWorld` in `dashboard/world-project.js`, pure): `{ v, generatedAt, scanAt (latest.scan.date), scanAgeHours, rank:{level,title,xp,xpIntoLevel,xpToNext,streakDays}|null, pins (cleaned)|null, projects:[{id,name,stack,activity,daysSinceCommit,completion,level,build,dirty,ahead,unpushed,hasGit,hasRemote,secrets:boolean}] (≤200), quests:[{id,title,tier,projectId,ageDays}] (open only, ≤300), brief:[{ref,rule,severity,text,why,projectId,top}] (items then overflow, ≤12), top3:[{kind,label,reason,projectId,questId}], scope:[{projectId,done,total,open:[{id,text}] (≤20)}] (delivery clients only) }`.
Never in it: paths, remotes, branches, commit subjects, insights, build notes, file names, secret counts, any row with `source` money or security or a Security-space rule (`plain-export-found`, `vault-conflict`, `accounts-breached`, `passwords-reused`, `footprint-stale`, `email-2fa-first`) or a `money-*` rule; the `secrets` row's text is replaced by fixed words. Brief keys leave only as `refOf` (same 12 hex as `brief-project.mjs`). This is the first door where project names, quest titles and scope text leave the main window: to the owner's own browser on loopback, behind the key. Tests: `node --test dashboard/world-routes.test.mjs`.

### Live wire: Claude Code tells the app what its sessions are doing, and the owner may answer a permission prompt from the app (`/live/*`, `/world/crew`, `/world/answer`, `/world/act`) (2026-12-24, additive; local only)

Rows written before the code. Plan: "MAPS HQ and WorkspaceHQ: the Jarvis plan", stage 1. Checked first on Claude Code 2.1.358 in a real terminal: a `PermissionRequest` hook that is still waiting does NOT hide the terminal's own prompt; whichever answers first wins; when the terminal wins, the hook process is NOT told (it runs until its timeout), so the app must notice from the next event. An HTTP hook prints an error at every event while the app is closed, so the hooks run a silent relay instead.

| Thing | Shape |
|---|---|
| `data/.hooks-key` | 64 hex + newline, created by `dashboard/live-wire.js` when the app starts or by `tools/live-wire.mjs` (`wx`, 0600). A damaged file is never replaced. Different from `data/.world-key`: the relay's key cannot answer a prompt, the map's key cannot send events. |
| `tools/live-wire-send.mjs` | the relay. Reads one hook event on stdin, posts the few fields below, always exits 0, prints nothing (only `--wait` may print a decision WorkspaceHQ gave). Never sends the prompt, the model's answer or a tool's output. Silent with `--wait` when `CLAUDE_CODE_ENTRYPOINT` starts with `sdk` (a `claude -p` run has nobody to ask). |
| `tools/live-wire.mjs` | the OWNER runs it (the app never writes Claude settings): `--dry-run`, `--remove`, `--status`, `--file <path>`; backs the file up, adds one entry per event, idempotent, leaves every other hook alone. Entries: `{type:'command', command:'node', args:[<relay>], timeout:5, async:true}`; `PermissionRequest`: `args:[<relay>,'--wait'], timeout:600`, not async. Events: SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, PermissionRequest, Stop, SessionEnd. |
| `POST /live/event` | header `X-HQ-Live: <hooks key>`, body ≤16 KB `{event, session, cwd, tool?, agent?, reason?, source?, hint?:'test', ih?}` (`ih` = first 16 hex of sha256 over tool name + '\\0' + JSON of the tool input: matches a finished tool to its ask without sending the input) → `200 {ok}`; `401` · `400` · `413` · `429` (20 000 an hour) · `503`. Any request with an `Origin` header or `Sec-Fetch-Site` → `403`: no browser ever calls this. |
| `POST /live/ask` | same header and refusals, body ≤256 KB: the same fields + `input` (the tool's own input). Held open until the owner answers, the ask is overtaken, or 9 minutes pass → `200 {decision:'allow'|'deny'}` or `200 {decision:null}`. The caller closing the connection drops the ask, and for the main line it means the turn stopped (Esc). The project shown with an ask is the one it was asked in. At most 20 held; more → `200 {decision:null}` at once. |
| `GET /world/crew?since=<rev>` | header `X-HQ-World` → `200 {ok, crew:{rev, wired, sessions:[…]}}`. Long poll: answers at once when `rev` differs from `since` (or no `since`), else when something changes, else after 25 s with the same `rev`. 28 800 an hour, all windows together (one window asks at most once in 1.1 s). `wired`: an event has arrived since the app started. |
| `POST /world/answer` | header `X-HQ-World`, same-origin like `/world/open`, body `{ask:<12 hex>, answer:'approve'|'deny'}` → `deny` is sent at once. `approve` NEVER approves by itself: the app shows a native dialog with the project, the tool and the exact input, and only that dialog's "Approve once" sends `allow` → `200 {ok, result:'approved'|'denied'|'left'}` (`left` = the owner left it to the terminal) · `404 not waiting any more` · `409` a dialog is already open · `422` input too long to show in full (answer in its terminal). 60 an hour. Why: a Claude session that may already run commands could read the map key; it must not be able to approve another session. |
| `POST /world/act` | header `X-HQ-World`, same-origin, body `{verb, ref|id}` → `200 {ok, line}` or an error in words. Verbs, a closed table: `set-aside` (`ref` = one of the top three Brief rows that is not urgent, the app's own dismiss), `quest-done` (`id` = an open quest, the app's own applyDone), `open-workspace` (`id` = a project; the Launcher's own openWorkspace, after a native confirm because it starts programs). Never commit, push, send or a Money/Security row. 60 an hour. |

`crew.sessions[]` (≤24): `{ ref:<12 hex>, projectId|null, project:<name or ''>, doing:'thinking'|'reading'|'typing'|'running'|'testing'|'waiting'|'question'|'done'|'quiet', since:ISO, lastAt:ISO, helpers:<int, subagents seen in the last 2 min>, ask?:{ ref:<12 hex>, tool:<≤40>, since:ISO } }`. Never in it: the session id, cwd, any path, the command, a file name, a prompt. `projectId` is the scanned project whose folder contains the session's cwd (deepest wins).
Main-side only (`dashboard/live-wire.js` `live()`): `[{ sessionId, projectId, doing, since, lastAt, asking:boolean }]`, read by the sessions board to replace its guess (`waiting-tool` "may be") with what is known. A yes given in the terminal is reported by no hook, so a permission ask stays until its tool ends and every surface says "asked for", never "is waiting"; a running tool with no word for 15 minutes falls back to the transcript's careful words. Nothing about a session is written to disk. State lives in memory and starts empty with the app.

## 2026-12-06 · struct · secrets that are real: what counts, what is set apart (additive, owner-approved, batch 12 dish 1)

Row written before the code lands. The old count was a hit count of loose text patterns (test files, nested clones, worktree copies, plugin bundles and public keys all counted). The measurement changes; no field is removed or renamed.

- **`raw-metrics.json` products[].security** — `secret_count` stays an integer count of FILES, but now counts only real candidates: a file in the project's own tracked source tree, not a test, mock, fixture or example file, not under a nested clone (a subfolder with its own `.git`), a `.claude` worktree or an `.obsidian` folder, and not a path the project's own git ignores. `secrets[]` stays `[{pattern, file}]`. New additive: `secret_files_capped` (boolean, true when more than 25 files qualified and the list and count stop at 25) and `secrets_in_tests` (integer: files in test, mock, fixture or example paths that matched a rule; reported with NO severity, and each is listed in `secrets_in_tests_files` `[{pattern, file}]`, up to 25, so a strict-shape key (private key block, AWS key shape, sk- key) pasted into a test stays visible).
- **The rules, in code** (`collector/lib/secrets.mjs`; the config file's `secret_patterns` is still read, and any rule in it with a name other than the four below still applies as before): `aws_access_key` gets word boundaries; `openai_key` must not follow a letter or digit; `private_key_block` is unchanged; `generic_secret_assignment` needs a value of at least 20 characters with no spaces and at least two character classes, rejects placeholder words (example, placeholder, changeme, your_, xxx, dummy, test, fake, sample), skips a line that reads from `process.env`, `import.meta.env`, `os.environ` or `getpass`, and allows the public key prefixes `phc_`, `pk_live_` and `pk_test_`. The placeholder check applies to every rule's matched text.
- **`latest.json` projects[].metrics.risk_security** — `secrets_found` (integer) now carries the filtered file count; new additive `secret_files_capped` (boolean) and `secrets_in_tests` (integer). `schema/workspace-scan.schema.json` gains the two optional properties (the validator rejects unknown keys there).
- **Brief** — the `secrets` row uses `secrets_found` only (never `secrets_in_tests`), so a project with test-only hits has no row. Key stays `secrets:<id>:<n>`; the text now says files ("has 3 files with secrets in plain sight", "25+ files" when capped). Still standing-exempt. The screen-safe projection (`brief-project.mjs`) is unchanged.
- Old `latest.json` files without the new fields read as `false` / `0`.

## 2026-12-06 · struct · git truth: every branch, the real default branch, a measured fetch age (additive, owner-approved, batch 12 dish 2)

Row written before the code lands. The old git facts read only the current branch's upstream, assumed the default branch is `main`, trusted a folder whose own repo was empty, and gave no age for the remote refs. No field is removed or renamed.

- **`raw-metrics.json` products[].git** gains: `unpushed_commits` (integer, `git rev-list --count --branches --not --remotes`: commits on ANY local branch that no remote branch holds; with no remote at all it equals every commit), `commits_ahead_of_canonical` (integer or null: commits on HEAD that the default branch does not hold, `<default>..HEAD`; null when no default branch can be resolved or the repo has no commits; 0 on the default branch itself), `fetched_at` (ISO timestamp of the repo's `FETCH_HEAD` file, or null when it was never fetched; no fetch is ever run, so `ahead`/`behind` are only as fresh as this), `measured_in_nested_repo` (boolean, true only when the configured folder was an empty repo holding exactly one nested git repo and everything below was measured in that nested repo).
- **`unpushed` (boolean) keeps its name.** It is now `unpushed_commits > 0` AND a remote exists. A repo with no remote is already said by `no-remote`; counting every commit as "unpushed" there would raise the unpushed Brief row for every project with no remote. `ahead` and `behind` still come from the current branch's upstream (unchanged).
- **`products[].canonical_branch`** is now measured, in this order: `git symbolic-ref refs/remotes/origin/HEAD`; else `main` when it exists; else `master`; else the current branch; the config's `canonical_branch` is used only when git can answer none of those (no repo, or no branch yet). The `non-canonical-branch` flag therefore fires only when a different default branch really exists.
- **Activity state** reads the last commit's age when the repo has any commit; the newest file edit counts only for a repo with no commits. `raw-metrics.json` products[].activity keeps `days_since_modified`; `latest.json` projects[].activity gains optional `days_since_modified` (integer or null) so a screen can say "edited N days ago" beside "last commit N days ago".
- **`latest.json` projects[].metrics.git_safety** gains the same four fields as above (all optional; an old file reads as absent). `risk` now weighs the unbacked-up commit count and recent activity: a clean repo with no remote and a few quiet commits is `medium`; many local-only commits, or an active repo with several, is `high`; a repo with a remote and 25 or more commits on no remote branch is `high`; any other unpushed work stays `medium`. `no-git`, no commits and more than 20 dirty files stay `high`.
- **Quests** (`latest.json` quests[]): at most one open commit-dirty quest per project (id `q-<project>-commit-dirty`, or its `-rN` re-raise). Its title and `evidence.dirty` are rewritten from the live count every scan. Older open duplicates for the same project are closed with `status: "dismissed"` and a new optional `merged_into` (the id that stays); a dismissal made that way never blocks the problem being raised again. The push quest's title reads the live `unpushed_commits`. `schema/workspace-scan.schema.json` gains the optional properties (the validator rejects unknown keys).
- Old `latest.json` files without the new fields read as absent; the renderer falls back to `ahead` and `'main'`.

## 2026-12-06 · struct · GitHub that means something: who waits on whom, and what the checks really say (additive, owner-approved, batch 12 dish 3)

Row written before the code lands. The old sidecar counted every PR that touched the owner's repos as "waiting on you" (bot PRs, the owner's own PRs, drafts abandoned for months), and took one rollup word as the CI answer (a cancelled run, a deploy bot's status or a workflow that never started could read as red, or as a green tick). No field is removed or renamed; `data/github.json` stays gitignored and `v` stays 1.

- **`waiting[]`** now holds only pull requests where review is requested from the owner, the author is not a bot (GraphQL `Bot` type, a `[bot]` suffix, or a known bot login) and not the owner, and which are not a draft untouched for 30 days. Entries gain `authorBot` (boolean). Pull requests that were listed under `kind:'assigned'` or `kind:'on-your-repo'` before are no longer in `waiting[]`.
- **New lists** (same entry shape, capped at 30, newest first): `bots[]` (pull requests by bot authors that touch the owner), `others[]` (human-authored pull requests that are assigned to the owner or sit on the owner's repos without a review request, `kind` as before). `mine[]` is unchanged (the owner's own open PRs).
- **`totals`** gains `botPrs` (integer), `otherPrs` (integer), `staleDrafts` (integer: drafts untouched for 30 days left out of every list) and `ciBroken` (integer). `totals.waiting` keeps its name and is now the size of the narrowed `waiting[]` (null when the search failed). `totals.ciFailing` now counts only repos that are not archived and not forks whose `ci` is `failure` or `error` AND whose default-branch head commit is 14 days old or newer (`lastCommit.at`); the Brief's CI row uses the same rule.
- **`repos[]`** gains `ciSource` (`'actions'` when real checks reported, `'deploy-only'` when only deploy bots such as Vercel or Netlify reported, `'none'` when nothing reported) and `ciChecks` (`{ total, failed, cancelled, skipped, success, pending, startup, failedNames[] }` or null when only a rollup word was available; `failedNames` up to 5 check names). `ci` is now derived from the checks of the default branch's head commit: any failed check is `'failure'`; otherwise a workflow that never started (`startup_failure`) is the new value `'broken'`; otherwise anything still running is `'pending'`; otherwise a success is `'success'`; a run that is only cancelled is the new value `'cancelled'` (never a failure); a deploy bot alone is `null` with `ciSource:'deploy-only'` (never a green tick). Existing values `'success' | 'failure' | 'error' | 'pending' | null` keep their meaning; consumers must treat an unknown value as "no CI".
- **Brief** (`dashboard/brief-senses.mjs`): `ci-red` keys and ages on `lastCommit.at` (the default branch's head commit) instead of `pushedAt`, says "the default branch's checks" and names the first failed check; `review-waiting` ignores bot authors and any entry whose `kind` is not `review`. Old sidecars read as before (no `authorBot` means human).
- Old `github.json` files without the new fields stay valid; the renderer reads missing fields as absent.

## 2026-12-06 · struct · a Machine section worth opening: honest memory, startup, restart, GPU, battery, disk, temp and times (additive, owner-approved, batch 12 dish 4)

Row written before the code lands. The old probe took one free-memory sample while the scan itself was loading the machine, counted startup apps the owner had already turned off, folded "restart needed" into the update age, ranked adapters by VRAM, left battery wear unread, sized folders in an order that ran out of time before the big ones, graded temp files by raw size, and stamped a run with the UTC date and the local clock. No field is removed or renamed; `data/pc-health.json`, `pc-health-history.json` and `pc-health-disk.json` stay gitignored.

- **Times.** `scanned_at` keeps its shape (zone-less LOCAL `YYYY-MM-DDTHH:MM:SS`) but date and time now come from one local clock. New `scanned_at_utc` (ISO, `Z`) and `scanned_at_offset` (`+01:00`). History rows' `at` is the same local string. Readers sort history by `at` and treat two rows with the same `at` as one run.
- **`organs[]`.** Every organ gains `kind` (`'issue'`: something the owner can act on; `'reading'`: a number to look at, never graded) and keeps `id, label, value, unit, status, spark, diagnosis, teaching, fixes`. `teaching` is now one plain sentence, no joke lines. New organ `restart` (`kind:'issue'`, value = whole days up (floor), unit `days up`, `ember` when a restart is pending, never `blood`). `ram`: value is percent IN USE, `total - available`, from three samples taken before any folder sizing (median); status is `blood` when available memory is under 1 GB or commit is over 90 %, `ember` under 2 GB or commit over 80 %; wording says "in use", never "committed". `startup`: value counts ENABLED entries only (joined to StartupApproved). `gpu`: the discrete NVIDIA adapter by name when present; value = live temperature in `°C` (null when unread), spark = temperature history, status `ember` from 80 °C and `blood` from 90 °C. `temp`: value = GB of files older than 7 days (unit `GB old`), graded by that size and by free space. `updates`: no longer forced to `ember` by a pending restart (the `restart` organ owns that); day counts are floored. `cpu` and `network` become `kind:'reading'` and always `grace`.
- **`detail`.** New: `memory { totalGB, availMB, inUsePct, commitPct, samples }`, `restart { pending, uptimeDays, sources[] }`, `startup { enabled[], disabled[], unknown[] }`, `temp { totalGB, oldGB, unreadable[] }` (names of temp roots the probe could not read), `gpuPeak { c, at } | null` (peak within the last 7 days with its local date), `gpuPinned` (boolean). `battery` (when a battery exists) gains `fullChargeWh`, `designWh`, `firstFullChargeWh`, `firstAt`, `changePct` (null until two readings), all null when Windows does not report them. `startupApps` now lists enabled entries only (changed meaning, same shape). `hogs` is `{ at, partial, items[], fresh }` as before; `items[]` gain `fixed` (true for `AppData\Local`, `AppData\Roaming`, `Program Files`, `Windows`, which are sized first and listed first, regardless of the 0.25 GB cut-off), the rest sorted biggest first. `unreadable` drops "Battery wear" when the full-charge reading exists.
- **`trends[]`** compare the current value with the average of the previous 7 days' rows (the current run excluded) and say so in the text.
- **History rows** (`pc-health-history.json`, 96 kept) gain `memAvailMB`, `memCommitPct`, `tempOldGB`, `batteryFullWh`. Older rows read as absent.
- **Brief** (`dashboard/brief-core.mjs`): the memory row says `blood` only when two samples agree (the scan and a live reading, or two live readings); one critical sample alone is `ember`.
- Old sidecars without any of the new fields stay valid; the renderer reads missing fields as absent.

## 2026-12-06 · fe · new gitignored file data/machine-live.json (additive, owner-approved, batch 12 dish 4)

Row written before the code lands. `dashboard/machine-live.js` is the ONLY writer. Shape: `{ v: 1, samples: [{ at (ISO), availMB, commitPct, totalMB, uptimeHrs, rebootPending, gpuTempC }] }`, at most 4, oldest first, written atomically after each live probe. It exists so the Brief's memory row can ask "do two readings agree" without a second channel: `dashboard/brief-sources.js` reads it and hands `machineLive` (newest first) to `brief-core.mjs`. Nothing else reads it. Absent or damaged means no live reading: the memory row then cannot say `blood` (it says `ember`). Quiet-lane sensor list unchanged.

## 2026-12-06 · struct · freshness you can trust: a run record, browser freshness, an honest narrator fallback, a scan gap (additive, owner-approved, batch 12 dish 5)

Row written before the code lands. The nightly run logged each step only after it returned, kept no record of whether it finished, and a hung step could hold it for hours. The browser block called a days-old tab "now". Every scan paid streak XP, so two scans a minute apart paid it twice. No field is removed or renamed.

- **New sidecar `data/.last-run.json`** (gitignored, runtime state, **don't validate**). Written only by `run-pipeline.ps1` through `tools/pipeline-steps.ps1`, atomically, at the start and end of each step and about every 30 s while a step runs. Shape: `{ v:1, by:'nightly'|'app', startedAt, updatedAt, endedAt|null, state:'running'|'done'|'failed', end:bool, steps:[{ name, optional, status:'pending'|'running'|'ok'|'failed'|'timeout', startedAt|null, endedAt|null, exit|null, seconds|null, timeoutSeconds }] }`. Times are UTC ISO with `Z`. `end` is true only after the run wrote its final state: a file with `state:'running'` and an old `updatedAt` is a run that died. `state:'failed'` = a step that is not optional failed or timed out and the rest did not run. `by` is `'app'` when the app's own Scan started the run (the refresh lock is inherited from its parent), else `'nightly'`. A run that is skipped (lock held, or a scan finished within 3 minutes) writes nothing, so it never hides a record. Contains step names and numbers only.
- **Per-step time limit.** Each step has `timeoutSeconds` (collector 900, spellbook 120, pc-health 240, github 180, accounts 180, enrich 540, assemble 300, render 120, weekly-narrator 180, bake 180). A step over its limit is killed with its children and recorded `timeout`; an optional one is skipped, a hard one ends the run (exit 124).
- **Scan gap.** `run-pipeline.ps1` exits 0 with one log line, writing nothing, when `.last-run.json` shows `state:'done'` ended less than 180 s ago (`-Force` overrides). The streak-day XP in `assemble.mjs` is paid once per scan, so this is what stops a double award.
- **`latest.json.browser`** gains `lastSignalAt` (ISO of the newest sign of life from the extension: the newest of `live.ts`, any event `ts`, `updated`; null when none) and `firstEventAt` (ISO of the oldest kept event, null when none). `current` is now null when the newest sign of life is more than 10 minutes older than the scan, and `current.live` is true only while it is not older than that. `captured`, `updated`, `by_domain`, `by_project`, `totals` keep their shape and meaning. Scans from before read both new fields as absent.
- **`data/weekly-recap.json`**: when the narrator has no model, `narrative_md` still carries the static recap, now ending in one sentence that says what failed (no claude command-line tool found, timed out after N seconds, exited with a code and the start of its error, returned nothing). New optional `fallback_reason` (`'no-cli'|'timeout'|'exit'|'empty'`, absent when the model wrote it). Older files read as before.
- **Brief** (`dashboard/brief-last-run.mjs`, rule `scan-unfinished`, severity med, key `scan-unfinished:<startedAt>`): fires when `.last-run.json` is `failed`, or is `running` with an `updatedAt` older than 45 minutes. Counts only in its wording (how many steps did not finish).
- **App** (`dashboard/data-refresh.js`): the data watcher also reacts to `github.json`, `pc-health.json` and `weekly-recap.json` (same debounce) when the file is newer than the window's last load.

## 2026-12-06 · struct · batch 12 reviewer fixes: meaning changes, no new fields (additive, owner-approved)

Row written before the code lands. No field is added or removed; three existing values mean slightly more.

- **`fetched_at`** (`raw-metrics.json` products[].git, `latest.json` projects[].metrics.git_safety) is now the NEWEST time among `FETCH_HEAD`, `packed-refs` and the files under `refs/remotes`. A clone writes no `FETCH_HEAD` and a push updates the tracking refs without touching it, so `FETCH_HEAD` alone made those repos read "never fetched". Still null only when none of them exists; no fetch is ever run.
- **`pc-health.json` `trends[]`** (`ram` and `temp` rows): only history rows that carry the new measure count (`memAvailMB` for memory, `tempOldGB` for temp). Older rows measured memory as free pages and temp as a total, so averaging them with a new reading printed false comparisons. The memory sparkline skips the same rows. A trend appears only with 3 or more qualifying rows. Other trends are unchanged.
- **Secret rules** (`secret_count`, `secrets_found`): the same four rules now also hit a quoted key written JSON-style (`"api_key": "..."`), a constant such as `SECRET_KEY = "..."`, and `sk-ant-` / `sk-proj-` keys; a documentation placeholder earlier in a file no longer hides a real key later in it.

## 2026-12-06 · struct · batch 12 last fixes: streak XP once a day, narrower secret rules, fetch age from files only (meaning changes, no new fields, owner-approved)

Row written before the code lands. No field is added or removed.

- **`account.xp`** (`latest.json`): the streak-day award is paid once per calendar day, on the first scan of that day (`prev.account.streak.last_scan` equal to today pays nothing). The app's own Scan is forced past the pipeline's 3-minute gap, so the once-per-scan guard no longer holds alone. Quest and spellcraft XP are unchanged. The collector goldens do not cover it.
- **Secret rules** (`secret_count`, `secrets_found`): a plain `sk-` key needs a tail of letters and digits only (no dashes), so a kebab-case class name or slug no longer counts; `sk-ant-` and `sk-proj-` keep the dashed tail. The generic rule's key word may be followed only by `key`, `id`, `prod`, `live`, `dev`, `value` or `string`, so names such as `tokenizer_name` or `passwordResetPath` are no longer read.
- **`fetched_at`**: files only. Folder times are not read, and `packed-refs` counts only when there is neither a `FETCH_HEAD` nor a tracking-ref file (a clone), so `git gc` no longer makes a repo look freshly fetched.
