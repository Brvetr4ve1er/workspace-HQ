// Sessions board engine: the classification table. Pure; placeholder data only (the repo is public).
//   node --test dashboard/sessions-core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from './sessions-core.mjs';

process.env.TZ = 'UTC';
const NOW = Date.parse('2026-11-05T12:00:00.000Z');   // a Thursday
const MIN = 60e3, H = 3600e3;
const at = (msAgo) => new Date(NOW - msAgo).toISOString();

const conv = (o = {}) => ({ id: 'code:s1', native_id: '11111111-1111-4111-8111-111111111111', project_id: 'code:C--work-alpha-site',
  title: 'Alpha session', started_at: at(5 * H), last_at: at(10 * MIN), message_count: 20, cwd: 'C:/work/alpha-site', git_branch: 'main',
  tokens_in: 100, tokens_out: 200, tokens_cache_read: 3000, active_ms: 30 * MIN, project_name: 'alpha-site', hq_project_id: null, ...o });
const turn = (role, msAgo, o = {}) => ({ role, at: at(msAgo), text: '', tool_name: null, is_sidechain: 0, ...o });
const tool = (msAgo, name = 'Bash', o = {}) => turn('assistant', msAgo, { tool_name: name, text: '[tool: ' + name + ']', ...o });
const say = (msAgo, text = 'Done.') => turn('assistant', msAgo, { text });
const cls = (c, turns) => C.classify(c, turns, NOW);

test('running: a turn inside 120 s, not at 121 s', () => {
  let r = cls(conv({ last_at: at(119e3) }), [turn('user', 200e3), tool(119e3)]);
  assert.equal(r.state, 'running');
  assert.match(r.sentence, /^working now · \d+ turns? this hour$/);
  r = cls(conv({ last_at: at(121e3) }), [turn('user', 200e3), tool(121e3)]);
  assert.equal(r.state, 'waiting-tool');
});

test('running counts a subagent turn; the main line alone would be waiting', () => {
  const r = cls(conv({ last_at: at(30e3) }), [tool(10 * MIN), turn('assistant', 30e3, { is_sidechain: 1, tool_name: 'Read' })]);
  assert.equal(r.state, 'running');
});

test('waiting-tool under 2 h names the tool and the age, then stopped-mid-tool', () => {
  let r = cls(conv({ last_at: at(14 * MIN) }), [turn('user', 20 * MIN), tool(14 * MIN, 'Bash')]);
  assert.equal(r.state, 'waiting-tool');
  assert.equal(r.lastTool, 'Bash');
  assert.equal(r.sentence, 'asked to run Bash 14 min ago — no result since (a permission prompt, or a long tool)');
  r = cls(conv({ last_at: at(2 * H - 1) }), [tool(2 * H - 1)]);
  assert.equal(r.state, 'waiting-tool');
  r = cls(conv({ last_at: at(2 * H) }), [tool(2 * H, 'Edit')]);
  assert.equal(r.state, 'stopped-mid-tool');
  assert.match(r.sentence, /^stopped mid-tool: asked to run Edit 2 h ago/);
});

test('subagent turns are ignored when reading where the session stopped', () => {
  const r = cls(conv({ last_at: at(40 * MIN) }), [say(50 * MIN, 'All done.'), turn('assistant', 40 * MIN, { is_sidechain: 1, tool_name: 'Grep' })]);
  assert.equal(r.state, 'finished');
  assert.equal(r.sentence, 'finished its turn 50 min ago');
  assert.equal(r.lastTool, undefined);
});

test('system turns (compaction, command echoes) are not the last word', () => {
  const r = cls(conv({ last_at: at(20 * MIN) }), [say(30 * MIN), turn('system', 20 * MIN, { text: '/clear' })]);
  assert.equal(r.state, 'finished');
});

test('no-reply: the owner prompt older than 3 min', () => {
  assert.equal(cls(conv({ last_at: at(4 * MIN) }), [say(10 * MIN), turn('user', 4 * MIN)]).state, 'no-reply');
  assert.equal(cls(conv({ last_at: at(4 * MIN) }), [say(10 * MIN), turn('user', 4 * MIN)]).sentence, 'your last prompt has no reply');
  assert.equal(cls(conv({ last_at: at(150e3) }), [say(10 * MIN), turn('user', 150e3)]).state, 'running', 'between 120 s and 3 min it is not yet a missing reply');
});

test('limit: the session limit with a time and a zone suffix', () => {
  const r = cls(conv(), [say(10 * MIN, 'You\u2019ve hit your session limit \u00b7 resets 4:30pm (Europe/Paris)')]);
  assert.equal(r.state, 'limit');
  assert.equal(r.limitKind, 'session');
  assert.equal(r.resetsAt, '2026-11-05T16:30:00.000Z');
  assert.equal(r.sentence, 'stopped at your session limit \u00b7 resets 4:30 pm');
});

test('limit: the plain limit with 9am rolls to the next 9am', () => {
  const r = cls(conv(), [say(10 * MIN, "You've hit your limit \u00b7 resets 9am")]);
  assert.equal(r.limitKind, 'limit');
  assert.equal(r.resetsAt, '2026-11-06T09:00:00.000Z');
  assert.equal(r.sentence, 'stopped at your usage limit \u00b7 resets 9 am');
});

test('limit: the weekly limit with a date-form reset', () => {
  const r = cls(conv(), [say(10 * MIN, "You've hit your weekly limit \u00b7 resets Nov 7, 5pm")]);
  assert.equal(r.limitKind, 'weekly');
  assert.equal(r.resetsAt, '2026-11-07T17:00:00.000Z');
  assert.equal(r.sentence, 'stopped at your weekly limit \u00b7 resets Sat 5 pm');
});

test('limit: a date in January written in December means next year', () => {
  const p = C.parseLimitNotice("You've hit your weekly limit \u00b7 resets Jan 2, 5pm", Date.parse('2026-12-30T10:00:00Z'));
  assert.equal(p.resetsAt, '2027-01-02T17:00:00.000Z');
});

test('limit: the monthly spend limit has no reset time', () => {
  const r = cls(conv(), [say(10 * MIN, "You've hit your monthly spend limit")]);
  assert.equal(r.limitKind, 'monthly');
  assert.equal(r.resetsAt, null);
  assert.equal(r.sentence, 'stopped at your monthly spend limit');
});

test('limit: a reset already in the past reads "reset", not "resets"', () => {
  const r = cls(conv({ last_at: at(20 * H) }), [say(20 * H, "You've hit your weekly limit \u00b7 resets Nov 4, 5pm")]);
  assert.match(r.sentence, /^stopped at your weekly limit \u00b7 reset Wed 5 pm$/);
});

test('limit beats running: a notice written seconds ago is a stop, not work', () => {
  assert.equal(cls(conv({ last_at: at(10e3) }), [say(10e3, "You've hit your limit \u00b7 resets 3pm")]).state, 'limit');
});

test('ordinary assistant prose that mentions a limit is not a notice', () => {
  assert.equal(C.parseLimitNotice('The rate limit on this endpoint is 5/s; you have hit your target.', NOW), null);
  assert.equal(C.parseLimitNotice('', NOW), null);
  assert.equal(C.parseLimitNotice(null, NOW), null);
  assert.equal(cls(conv(), [say(10 * MIN, 'I raised the rate limit.')]).state, 'finished');
});

test('api-error, finished, quiet at 6 h', () => {
  assert.equal(cls(conv({ last_at: at(10 * MIN) }), [say(10 * MIN, 'API Error: 529 overloaded')]).state, 'api-error');
  assert.equal(cls(conv({ last_at: at(10 * MIN) }), [say(10 * MIN, 'API Error: 529 overloaded')]).sentence, 'stopped on a connection error');
  assert.equal(cls(conv({ last_at: at(2 * H) }), [say(2 * H)]).sentence, 'finished its turn 2 h ago');
  assert.equal(cls(conv({ last_at: at(6 * H - MIN) }), [say(6 * H - MIN)]).state, 'finished');
  assert.equal(cls(conv({ last_at: at(6 * H) }), [say(6 * H)]).state, 'quiet');
});

test('a session with no turns indexed is honest about it', () => {
  const r = cls(conv({ last_at: at(2 * H) }), []);
  assert.equal(r.state, 'finished');
  assert.equal(r.sentence, 'quiet for 2 h');
  assert.equal(cls(conv({ last_at: at(7 * H) }), []).state, 'quiet');
});

test('long-run flag at 2 h of active time', () => {
  assert.equal(cls(conv({ active_ms: 2 * H - 1 }), [say(10 * MIN)]).longRun, false);
  assert.equal(cls(conv({ active_ms: 2 * H }), [say(10 * MIN)]).longRun, true);
});

test('sentences carry no prompt text', () => {
  const secret = 'ZZ-PROMPT-TEXT-ZZ';
  for (const turns of [[turn('user', 10 * MIN, { text: secret })], [turn('user', 10 * MIN, { text: secret }), tool(5 * MIN)], [say(10 * MIN, secret)]]) {
    assert.ok(!cls(conv(), turns).sentence.includes(secret));
  }
});

test('deterministic for a fixed now', () => {
  const t = [turn('user', 20 * MIN), tool(14 * MIN)];
  assert.deepEqual(cls(conv(), t), cls(conv(), t));
});

test('nightly-run grouping by cwd, with either slash and any case', () => {
  assert.equal(C.isNightly('C:/WINDOWS/system32'), true);
  assert.equal(C.isNightly('c:\\Windows\\System32\\'), true);
  assert.equal(C.isNightly('C:/work/alpha-site'), false);
  assert.equal(C.isNightly(null), false);
});

test('canResume rules', () => {
  const R = (state, agoMs, o) => C.resumeRule(state, NOW - agoMs, NOW, o);
  assert.equal(R('finished', 31 * MIN).canResume, true);
  assert.equal(R('finished', 29 * MIN).canResume, false);
  assert.equal(R('finished', 30 * MIN).canResume, true);
  assert.equal(R('running', 5 * H).canResume, false);
  assert.equal(R('waiting-tool', 5 * H).canResume, false);
  assert.equal(R('stopped-mid-tool', 3 * H).canResume, true);
  assert.equal(R('limit', 3 * H).canResume, true);
  assert.equal(R('finished', 3 * H, { nightly: true }).canResume, false);
  assert.equal(R('finished', 3 * H, { hasCwd: false }).canResume, false);
  assert.ok(R('running', 5 * H).why);
});

test('project-label precedence: confirmed, auto, folder', () => {
  const c = conv();
  assert.deepEqual(C.projectLabel(c, { link_state: 'confirmed', hq_project_id: 'alpha', name: 'alpha-site' }), { id: 'alpha', name: 'alpha-site', matched: 'confirmed' });
  assert.deepEqual(C.projectLabel(c, { link_state: 'auto', hq_project_id: 'alpha', name: 'alpha-site' }), { id: 'alpha', name: 'alpha-site', matched: 'auto' });
  assert.deepEqual(C.projectLabel(c, { link_state: 'none', hq_project_id: null, name: 'alpha-site' }), { id: null, name: 'alpha-site', matched: 'folder' });
  assert.deepEqual(C.projectLabel(c, { link_state: 'rejected', hq_project_id: 'alpha', name: 'x' }), { id: null, name: 'alpha-site', matched: 'folder' });
  assert.deepEqual(C.projectLabel(c, undefined), { id: null, name: 'alpha-site', matched: 'folder' });
  assert.deepEqual(C.projectLabel(conv({ cwd: null, project_name: 'beta' }), undefined), { id: null, name: 'beta', matched: 'folder' });
});

// ---------------------------------------------------------------- the board
const row = (id, o) => conv({ id: 'code:' + id, native_id: id, ...o });
function board(rows, details, extra = {}) {
  return C.buildBoard({ rows, details, projects: { 'code:C--work-alpha-site': { link_state: 'auto', hq_project_id: 'alpha', name: 'alpha-site' } }, now: NOW, ...extra });
}

test('buildBoard: 24 h cards newest first, nightly folded, 7-day limit line', () => {
  const rows = [
    row('a', { last_at: at(1 * H), started_at: at(3 * H) }),
    row('b', { last_at: at(10 * MIN) }),
    row('n1', { last_at: at(2 * H), cwd: 'C:/WINDOWS/system32' }),
    row('n2', { last_at: at(5 * H), cwd: 'C:\\Windows\\System32' }),
    row('old', { last_at: at(3 * 24 * H) }),
    row('older', { last_at: at(9 * 24 * H) }),
  ];
  const details = {
    'code:a': [say(1 * H)],
    'code:b': [tool(10 * MIN)],
    'code:old': [say(3 * 24 * H, "You've hit your weekly limit \u00b7 resets Nov 7, 5pm")],
    'code:older': [say(9 * 24 * H, "You've hit your weekly limit \u00b7 resets Nov 1, 5pm")],
    'code:n1': [say(2 * H, "You've hit your limit \u00b7 resets 3pm")],
  };
  const b = board(rows, details, { codex: { count: 20, lastAt: '2026-10-31T10:00:00.000Z' } });
  assert.deepEqual(b.sessions.map((s) => s.id), ['b', 'a']);
  assert.equal(b.nightly.count, 2);
  assert.equal(b.nightly.lastAt, at(2 * H));
  assert.equal(b.limitStops.count, 1, 'only the 7-day window, and never nightly runs');
  assert.deepEqual(b.limitStops.last, { kind: 'weekly', at: at(3 * 24 * H) });
  assert.equal(b.counts.week, 5);
  assert.equal(b.counts.total, 2);
  assert.equal(b.counts.waiting, 1);
  assert.equal(b.sessions[0].project.matched, 'auto');
  assert.equal(b.sessions[0].canResume, false, 'waiting');
  assert.equal(b.sessions[1].canResume, true);
  assert.deepEqual(b.sessions[1].tokens, { in: 100, out: 200, cacheRead: 3000 });
  assert.equal(b.sessions[1].activeMin, 30);
  assert.equal(b.codex.count, 20);
  assert.equal(b.state, 'ok');
  assert.equal(C.limitLine(b.limitStops), 'limit stops in the last 7 days: 1 (last: weekly limit, Nov 2)');
});

test('buildBoard: no codex, no rows, an error', () => {
  const b = C.buildBoard({ rows: [], details: {}, projects: {}, now: NOW, state: 'hub-down', error: 'x'.repeat(500) });
  assert.equal(b.codex, null);
  assert.deepEqual(b.sessions, []);
  assert.equal(b.state, 'hub-down');
  assert.equal(b.error.length, 300);
  assert.equal(C.limitLine(b.limitStops), 'limit stops in the last 7 days: 0');
});

test('buildBoard is deterministic and the signature ignores generatedAt', () => {
  const rows = [row('a')], details = { 'code:a': [say(10 * MIN)] };
  const one = board(rows, details), two = C.buildBoard({ rows, details, projects: {}, now: NOW });
  assert.equal(C.boardSignature(board(rows, details)), C.boardSignature(one));
  const later = C.buildBoard({ rows, details, projects: {}, now: NOW + 1000 });
  assert.equal(C.boardSignature(two).includes('generatedAt'), false);
  assert.equal(C.boardSignature(later) === C.boardSignature(two) || later.sessions[0].sentence !== two.sessions[0].sentence, true);
});

test('homeStrip: running, waiting, stopped in the last 2 h; at most 3; none when only quiet', () => {
  const rows = [
    row('r', { last_at: at(30e3) }), row('w', { last_at: at(20 * MIN) }), row('s', { last_at: at(90 * MIN) }),
    row('l', { last_at: at(80 * MIN) }), row('f', { last_at: at(15 * MIN) }), row('o', { last_at: at(3 * H) }),
  ];
  const details = {
    'code:r': [tool(30e3)], 'code:w': [tool(20 * MIN)], 'code:s': [turn('user', 90 * MIN)],
    'code:l': [say(80 * MIN, "You've hit your limit \u00b7 resets 3pm")], 'code:f': [say(15 * MIN)], 'code:o': [tool(3 * H)],
  };
  const strip = C.homeStrip(board(rows, details), NOW);
  assert.deepEqual(strip.map((s) => s.id), ['r', 'w', 'l']);
  const quiet = board([row('f', { last_at: at(15 * MIN) })], { 'code:f': [say(15 * MIN)] });
  assert.deepEqual(C.homeStrip(quiet, NOW), []);
  assert.deepEqual(C.homeStrip(null, NOW), []);
});

test('ago ladder', () => {
  assert.equal(C.ago(NOW - 10e3, NOW), 'just now');
  assert.equal(C.ago(NOW - 90 * MIN, NOW), '2 h ago');
  assert.equal(C.ago(NOW - 49 * H, NOW), '2 d ago');
  assert.equal(C.ago(NaN, NOW), 'age unknown');
});

// ---------------------------------------------------------------- tasting fixes (sessions board)
const result = (msAgo) => turn('tool', msAgo, { text: 'ok' });

test('a tool result nothing answered is stuck or interrupted, not "finished"; a fresh one is still being answered', () => {
  let r = cls(conv({ last_at: at(10 * MIN) }), [turn('user', 12 * MIN), tool(11 * MIN, 'Bash'), result(10 * MIN)]);
  assert.equal(r.state, 'no-reply');
  assert.equal(r.sentence, 'the last tool result got no reply (stuck or interrupted)');
  assert.equal(cls(conv({ last_at: at(4 * MIN) }), [tool(5 * MIN), result(4 * MIN)]).state, 'running', 'inside the grace period the model is still answering');
  assert.equal(cls(conv({ last_at: at(30 * H) }), [tool(30 * H), result(30 * H)]).state, 'no-reply', 'it stays a stop however old');
  const b = board([row('a', { last_at: at(10 * MIN) })], { 'code:a': [tool(11 * MIN), result(10 * MIN)] });
  assert.equal(b.counts.stopped, 1, 'a stopped session, in the Home strip family');
  assert.deepEqual(C.homeStrip(b, NOW).map((s) => s.id), ['a']);
});

test('a limit notice survives the owner typing continue: every distinct stop in the fetched turns counts, a repeat of the same one does not', () => {
  const wk = "You've hit your weekly limit \u00b7 resets Nov 7, 5pm";
  const cont = [say(3 * H, wk), turn('user', 2 * H, { text: 'continue' }), say(100 * MIN, 'Done.')];
  let b = board([row('a', { last_at: at(100 * MIN) })], { 'code:a': cont });
  assert.equal(b.limitStops.count, 1, 'continued after the reset, still one stop');
  assert.deepEqual(b.limitStops.last, { kind: 'weekly', at: at(3 * H) });
  const twice = [say(3 * 24 * H, "You've hit your session limit \u00b7 resets 4:30pm"), turn('user', 2 * 24 * H, { text: 'continue' }), say(20 * H, "You've hit your weekly limit \u00b7 resets Nov 7, 5pm"), say(19 * H, 'Done.')];
  b = board([row('a', { last_at: at(19 * H) })], { 'code:a': twice });
  assert.equal(b.limitStops.count, 2, 'two different stops in one session');
  assert.deepEqual(b.limitStops.last, { kind: 'weekly', at: at(20 * H) });
  const repeat = [say(3 * H, wk), turn('user', 2 * H, { text: 'continue' }), say(100 * MIN, wk)];
  assert.equal(board([row('a', { last_at: at(100 * MIN) })], { 'code:a': repeat }).limitStops.count, 1, 'the same limit with the same reset is one stop');
  const old = [say(9 * 24 * H, wk), say(MIN, 'Done.')];
  assert.equal(board([row('a', { last_at: at(MIN) })], { 'code:a': old }).limitStops.count, 0, 'a notice older than the week is not this week\u2019s');
});

test('subagent and system rows crowding the window never read as "finished"', () => {
  const side = Array.from({ length: 8 }, (_, i) => turn('assistant', (11 + i) * MIN, { is_sidechain: 1, tool_name: 'Read' }));
  const r = cls(conv({ last_at: at(11 * MIN) }), side.reverse());
  assert.equal(r.state, 'quiet');
  assert.match(r.sentence, /^only subagent or system activity is indexed · last 11 min ago$/);
  // with the main line inside a wider window, the last main row decides
  const wide = [say(40 * MIN, 'All done.'), ...Array.from({ length: 20 }, (_, i) => turn('assistant', (30 - i) * MIN, { is_sidechain: 1, tool_name: 'Grep' }))];
  assert.equal(cls(conv({ last_at: at(11 * MIN) }), wide).sentence, 'finished its turn 40 min ago');
  assert.equal(C.FETCH_LIMIT >= 3 * C.TURN_LIMIT, true);
});

test('this hour\u2019s turn count still reads the newest 8 rows, not the whole fetched window', () => {
  const many = Array.from({ length: 20 }, (_, i) => tool((40 - i) * 1000));
  const r = cls(conv({ last_at: at(20e3) }), many);
  assert.equal(r.state, 'running');
  assert.equal(r.turnsThisHour, C.TURN_LIMIT);
  assert.match(r.sentence, /^working now · 8\+ turns this hour$/);
});

test('only a real notice is a limit stop: prose that starts with "Your \u2026 limit" is not', () => {
  const prose = 'Your weekly limit tracker now reads the Hub and shows the reset day. Done.';
  assert.equal(C.parseLimitNotice(prose, NOW), null);
  assert.equal(cls(conv({ last_at: at(10 * MIN) }), [say(10 * MIN, prose)]).state, 'finished');
  assert.equal(board([row('a')], { 'code:a': [say(10 * MIN, prose)] }).limitStops.count, 0);
  assert.equal(C.parseLimitNotice("You've hit your weekly limit \u00b7 resets Nov 7, 5pm", NOW).kind, 'weekly');
});

test('Esc is an interruption, not a prompt without a reply', () => {
  for (const text of ['[Request interrupted by user]', '[Request interrupted by user for tool use]']) {
    const r = cls(conv({ last_at: at(10 * MIN) }), [say(12 * MIN), turn('user', 10 * MIN, { text })]);
    assert.equal(r.state, 'finished', text);
    assert.equal(r.sentence, 'you interrupted it 10 min ago');
  }
  assert.equal(cls(conv({ last_at: at(7 * H) }), [turn('user', 7 * H, { text: '[Request interrupted by user]' })]).state, 'quiet');
  assert.equal(cls(conv({ last_at: at(10 * MIN) }), [say(12 * MIN), turn('user', 10 * MIN, { text: 'please continue' })]).state, 'no-reply', 'an ordinary prompt still is');
  assert.equal(board([row('a', { last_at: at(10 * MIN) })], { 'code:a': [say(12 * MIN), turn('user', 10 * MIN, { text: '[Request interrupted by user]' })] }).counts.stopped, 0);
});

// ---------------------------------------------------------------- the Live wire overlay (applyLive)
const ID = conv().native_id;
const lv = (doing, lastAgo, o = {}) => ({ sessionId: ID, projectId: 'alpha', doing, since: at(o.sinceAgo ?? lastAgo), lastAt: at(lastAgo), asking: false, ...o });
const one = (c, turns) => C.buildBoard({ rows: [conv(c)], details: { 'code:s1': turns }, projects: {}, now: NOW });
const stuck = (ago = 40 * MIN) => one({ last_at: at(ago) }, [turn('user', ago + MIN), tool(ago)]);
const freeze = (x) => { if (x && typeof x === 'object') { Object.freeze(x); Object.values(x).forEach(freeze); } return x; };
const over = (b, ...l) => C.applyLive(freeze(b), l, NOW);

test('applyLive: no live state, a stranger, a quiet or damaged entry give back the very same board', () => {
  const b = stuck();
  for (const l of [undefined, null, [], 'x', [null, 7, {}], [lv('quiet', 0)], [lv('quiet', 0, { asking: true })], [lv('dancing', 0)], [lv('running', 0, { sessionId: 'someone-else' })], [lv('running', 0, { lastAt: 'x' })]]) {
    assert.equal(C.applyLive(freeze(b), l, NOW), b);
  }
  assert.equal(C.applyLive(null, [lv('running', 0)], NOW), null);
});

test('applyLive: a permission ask is said as known, blocks Resume, and never mutates the board', () => {
  const b = stuck(2 * MIN + 1000), o = over(b, lv('waiting', 2 * MIN, { asking: true }));
  const s = o.sessions[0];
  assert.equal(s.state, 'waiting-tool'); assert.equal(s.live, 'permission'); assert.equal(s.liveSince, at(2 * MIN));
  assert.equal(s.sentence, 'Asked for your permission 2 min ago. If you said yes in its window, it is running');
  assert.equal(s.canResume, false); assert.match(s.why, /asked for your permission/);
  assert.equal(over(b, lv('waiting', 5e3)).sessions[0].sentence, 'Asked for your permission just now');
  assert.equal(o.counts.waiting, 1); assert.equal(o.counts.week, b.counts.week);
  assert.notEqual(C.boardSignature(o), C.boardSignature(b));
});

test('applyLive: a question to the owner', () => {
  const s = over(stuck(), lv('question', 10 * MIN)).sessions[0];
  assert.equal(s.state, 'waiting-tool'); assert.equal(s.live, 'question');
  assert.equal(s.sentence, 'Asked you something, waiting for your answer');
});

test('applyLive: every working word turns the old guess into running and moves the counts', () => {
  for (const d of ['thinking', 'reading', 'typing', 'running', 'testing']) {
    const o = over(stuck(), lv(d, 10 * MIN)), s = o.sessions[0];
    assert.equal(s.state, 'running'); assert.equal(s.live, 'working'); assert.equal(s.canResume, false);
    assert.equal(s.sentence, 'working now · this step started 10 min ago');
    assert.ok(!('lastTool' in s) && !('liveSince' in s));
    assert.equal(o.counts.running, 1); assert.equal(o.counts.waiting, 0);
  }
  const old = one({ last_at: at(3 * H) }, [tool(3 * H)]);   // a build past the 2 h guess
  assert.equal(old.sessions[0].canResume, true);
  assert.equal(over(old, lv('running', 3 * H)).sessions[0].canResume, false, 'never a second claude on a live one');
});

test('applyLive: a card that already reads running keeps its sentence', () => {
  const b = one({ last_at: at(20e3) }, [say(20e3)]);
  assert.equal(over(b, lv('reading', 5e3)).sessions[0].sentence, b.sessions[0].sentence);
});

test('applyLive: done is not waiting, claims no finished turn, and only ever takes Resume away', () => {
  let s = over(stuck(), lv('done', 5 * MIN)).sessions[0];
  assert.equal(s.state, 'finished'); assert.equal(s.live, 'done'); assert.equal(s.sentence, 'idle at its prompt since 5 min ago');
  assert.equal(s.canResume, false); assert.match(s.why, /30 minutes/);
  const cut = one({ last_at: at(3 * H) }, [tool(3 * H)]);
  assert.equal(over(cut, lv('done', MIN)).sessions[0].state, 'stopped-mid-tool', 'opened again is not finished');
  assert.equal(over(cut, lv('done', MIN)).sessions[0].canResume, false, 'but it is open in a window');
  s = over(stuck(), lv('done', 40 * MIN)).sessions[0];
  assert.equal(s.canResume, false, 'the board had not offered it (its transcript was never checked)'); assert.ok(s.why);
  const done = one({ last_at: at(H) }, [say(H)]);
  assert.equal(over(done, lv('done', H)).sessions[0].canResume, true);
  assert.equal(over(done, lv('done', MIN)).sessions[0].canResume, false);
  const helper = one({ last_at: at(10e3) }, [say(MIN), turn('assistant', 10e3, { is_sidechain: 1 })]);
  assert.equal(over(helper, lv('done', 50e3)).sessions[0].state, 'running', 'a helper still writes after the turn ended');
});

test('applyLive: an entry the transcript overtook by more than 60 s changes nothing', () => {
  const b = stuck(MIN * 10);
  assert.equal(over(b, lv('running', 10 * MIN + 61e3)), b);
  assert.equal(over(b, lv('running', 10 * MIN + 60e3)).sessions[0].state, 'running');
});

test('applyLive: Esc, a limit and a connection error win over an older live state, not over a newer one', () => {
  const esc = one({ last_at: at(5 * MIN) }, [tool(6 * MIN), turn('user', 5 * MIN, { text: '[Request interrupted by user for tool use]' })]);
  const lim = one({ last_at: at(5 * MIN) }, [say(5 * MIN, "You've hit your limit · resets 9am")]);
  const err = one({ last_at: at(5 * MIN) }, [say(5 * MIN, 'API Error: Connection error.')]);
  for (const b of [esc, lim, err]) {
    assert.equal(over(b, lv('waiting', 5 * MIN + 30e3, { asking: true })), b, b.sessions[0].state);
    assert.equal(over(b, lv('done', 5 * MIN)), b);
    const s = over(b, lv('thinking', 4 * MIN)).sessions[0];
    assert.equal(s.state, 'running'); assert.ok(!('limitKind' in s) && !('resetsAt' in s));
  }
  assert.equal(over(esc, lv('thinking', 5 * MIN - 2e3)), esc, 'the hook event of the interrupted tool is its echo');
});

test('applyLive: the newest of two entries counts; a changed board carries now, a kept one its own time and reason', () => {
  const b = stuck();
  assert.equal(over(b, lv('done', 0), lv('waiting', 5 * MIN)).sessions[0].live, 'done');
  assert.equal(C.applyLive(b, [lv('running', 0)], NOW + 7).generatedAt, new Date(NOW + 7).toISOString());
  const kept = { ...stuck(), state: 'hub-down' };
  kept.sessions[0].why = 'the Hub is down';
  const o = C.applyLive(kept, [lv('running', 0)], NOW + 7);
  assert.equal(o.generatedAt, kept.generatedAt); assert.equal(o.sessions[0].why, 'the Hub is down');
});

test('applyLive: a tool with no word for 15 minutes keeps the transcript\'s careful card', () => {
  const b = stuck();
  assert.equal(over(b, lv('running', 20 * MIN)), b);
  assert.equal(over(b, lv('running', 5 * MIN)).sessions[0].state, 'running');
});
