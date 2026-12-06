#!/usr/bin/env node
// Weekly narrator: read the last 7 scans, hand the changes_since_prev feeds to Claude,
// write a hype recap to the vault AND data/weekly-recap.json for the dashboard's
// Weekly Saga card. Degrades to a static stats recap if `claude` CLI missing/failing.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findClaude, explainClaudeFailure } from './lib/claude-cli.mjs';   // the one way to find the tool (shared with enrich.mjs)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const argIdx = process.argv.indexOf('--reports-dir');
const REPORTS_DIR = argIdx > -1 ? process.argv[argIdx + 1] : 'C:/Users/ROG STRIX/Documents/VEEMO CORTEX/30_Areas/Workspace Status';

const files = fs.readdirSync(REPORTS_DIR)
  .filter((f) => /^Workspace Status \d{4}-\d{2}-\d{2}\.json$/.test(f))
  .sort().slice(-7);
if (!files.length) { console.log('[narrator] no scans'); process.exit(0); }

const scans = files.map((f) => JSON.parse(fs.readFileSync(path.join(REPORTS_DIR, f), 'utf8')));
const week = {
  start: scans[0].scan.id, end: scans[scans.length - 1].scan.id,
  level_start: scans[0].account.level, level_end: scans[scans.length - 1].account.level,
  xp_gain: scans[scans.length - 1].account.xp - scans[0].account.xp,
  health_delta: scans[scans.length - 1].account.health_index - scans[0].account.health_index,
  completed_quests: scans.flatMap((s) => (s.quests || []).filter((q) => q.completed === s.scan.id).map((q) => ({ scan: s.scan.id, title: q.title, xp: q.xp, project_id: q.project_id }))),
  changes: scans.flatMap((s) => (s.changes_since_prev || []).map((c) => ({ ...c, scan: s.scan.id }))),
  achievements: scans[scans.length - 1].achievements.filter((a) => a.unlocked && (!scans[0].achievements.find((x) => x.id === a.id)?.unlocked)),
};

// Spellcraft weekly stats: casts + distinct spells this week from telemetry, and
// arsenal growth start->end from the scans. Null when the Spellbook hasn't run.
week.spellcraft = null;
try {
  const tele = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'spell-telemetry.json'), 'utf8'));
  const weekCasts = (tele.casts || []).filter((c) => c.started_at.slice(0, 10) >= week.start && c.started_at.slice(0, 10) <= week.end);
  const firstSC = scans.find((s) => s.account?.spellcraft)?.account.spellcraft;
  const lastSC = scans[scans.length - 1].account?.spellcraft;
  week.spellcraft = {
    casts: weekCasts.length,
    resolved: weekCasts.filter((c) => c.outcome === 'resolved').length,
    fizzled: weekCasts.filter((c) => c.outcome === 'fizzled').length,
    distinct_spells: new Set(weekCasts.map((c) => c.spell_id)).size,
    spells_known_start: firstSC?.spells_known ?? null,
    spells_known_end: lastSC?.spells_known ?? null,
  };
} catch { /* no telemetry yet */ }

const staticRecap = `## Week recap — ${week.start} → ${week.end}\n\n- Level: ${week.level_start} → ${week.level_end} (+${week.xp_gain} XP)\n- Health Δ: ${week.health_delta >= 0 ? '+' : ''}${week.health_delta}\n- Quests completed: ${week.completed_quests.length}\n- New achievements: ${week.achievements.length}`;

const claude = findClaude();
let narrative = staticRecap;
let ai = false;
let fallbackReason = null;   // set when no model wrote the text: 'no-cli' | 'timeout' | 'exit' | 'empty' (CONTRACT 2026-12-06)
const NARRATOR_TIMEOUT_MS = 90000;
const withNote = (n) => staticRecap + '\n\n_(' + n.text + ')_';
if (!claude) {
  const n = explainClaudeFailure(null);
  narrative = withNote(n); fallbackReason = n.reason;
  console.log('[narrator] ' + n.text + ' Using the static recap.');
} else {
  const prompt = `You're the hype-narrator for a gamified workspace dashboard. Read this week's data and write a SHORT, ENERGETIC weekly recap (markdown, ~150 words). Lead with the biggest win, name specific projects, use 2-3 emojis, end with a "next week" line. No filler.\n\n${JSON.stringify(week, null, 2)}`;
  // Unattended run: load NO MCP tools (not even a user-scope registration).
  const EMPTY_MCP = path.join(__dirname, '..', 'tools', 'empty-mcp.json');
  const r = spawnSync(claude.shell ? JSON.stringify(claude.cmd) : claude.cmd, ['-p', '--strict-mcp-config', '--mcp-config', claude.shell ? '"' + EMPTY_MCP + '"' : EMPTY_MCP], { input: prompt, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: NARRATOR_TIMEOUT_MS, killSignal: 'SIGKILL', shell: claude.shell });
  if (!r.error && r.status === 0 && (r.stdout || '').trim()) { narrative = r.stdout.trim(); ai = true; }
  else {
    const n = explainClaudeFailure(r, { timeoutMs: NARRATOR_TIMEOUT_MS });
    narrative = withNote(n); fallbackReason = n.reason;
    console.log('[narrator] ' + n.text + ' Using the static recap.');
  }
}

const dest = path.join(REPORTS_DIR, `Weekly Recap ${week.end}.md`);
fs.writeFileSync(dest, `---\ntitle: Weekly Recap ${week.end}\ntype: weekly-recap\ntags: [workspace, recap]\ngenerated_by: workspacehq-narrator\n---\n\n# 📰 Week of ${week.start} → ${week.end}\n\n${narrative}\n\n---\n\n**Stats**: L${week.level_start} → L${week.level_end} · +${week.xp_gain} XP · health ${week.health_delta >= 0 ? '+' : ''}${week.health_delta} · ${week.completed_quests.length} quests done · ${week.achievements.length} new trophies\n`);
console.log(`[narrator] -> ${dest}`);

// Dashboard sidecar (bundled by build-data.mjs into window.DATA.weeklyRecap).
const recap = {
  week_start: week.start,
  week_end: week.end,
  generated_at: new Date().toISOString(),
  ai_narrative: ai,
  narrative_md: narrative,
  ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
  stats: {
    xp_gain: week.xp_gain,
    level_start: week.level_start,
    level_end: week.level_end,
    health_delta: week.health_delta,
    quests_completed: week.completed_quests.length,
    achievements_unlocked: week.achievements.length,
  },
  spellcraft: week.spellcraft,
};
fs.writeFileSync(path.join(DATA_DIR, 'weekly-recap.json'), JSON.stringify(recap, null, 2));
console.log(`[narrator] -> data/weekly-recap.json`);
