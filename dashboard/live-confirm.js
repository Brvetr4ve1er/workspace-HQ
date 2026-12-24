// The one native dialog of the live wire (CONTRACT "Live wire", POST /world/answer and the open-workspace verb of POST /world/act).
//
// A Claude session that may already run commands could read the map's key, so the map can only ASK for an approval: what sends
// "allow" is the owner's click in this dialog, which no page and no session can press. It approves exactly the one ask it shows:
// never a rule, never a mode.
//
//   create({ dialog, setTimer?, clearTimer?, setTick?, clearTick?, log? }) → { approve, confirmOpen, busy }
//     approve({ ask, stillOpen? }) → 'approve' | 'deny' | 'left' | 'gone' | 'busy' | 'too-long'
//       ask = { tool, input, project }. stillOpen() is asked once a second while the dialog is up; false closes it ('gone').
//     confirmOpen({ name }) → 'open' | 'left' | 'busy'      Open workspace starts programs: one question first
//   describe(ask) → { title, message, detail } | null       null = the input cannot be shown in full (the route answers 422)
//   visible(text) → the text with everything the eye would miss written out between ‹ ›
//
// What the owner reads must be all of what would run. So: every character that is invisible, reorders its neighbours or stacks on
// them is written as its code point; long runs of spaces and empty lines are written as a count; every line of the input starts
// with a bar, so no text in it can pass for the app's own words; lines are wrapped here, because a Windows task dialog cuts a long
// word with "..." instead of wrapping it. ‹ and › themselves are written out, so a marker is always ours. No parent window, like
// the pairing dialog: a hidden or minimised main window as parent would hide the question with it.
'use strict';

const MAX_CHARS = 1500;      // of the text as shown
const MAX_ROWS = 25;         // after wrapping: a native dialog cannot scroll
const ROW = 90;              // columns
const NAME_MAX = 120;
const SPACES_MAX = 12;       // JSON and code indentation stay readable below this
const APPROVE_MS = 9 * 60e3; // the ask itself lives 9 minutes
const OPEN_MS = 60e3;
const CHECK_MS = 1000;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const NAMES = { '\t': 'tab', '\r': 'CR', '\0': 'NUL', '\u00a0': 'no-break space' };
const code = (c) => '‹' + (NAMES[c] || 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')) + '›';
// \p{C}: control, format (zero-width, bidi overrides), surrogate, private, unassigned · \p{Z} but the plain space · \p{M}: marks that
// stack on a letter · \p{DI}: default-ignorable (Hangul fillers) · U+2800 looks empty · right-to-left letters turn their neighbours round ·
// ‹ › ↪ are this file's own markers
const ODD = /[^\S \n]|(?=[^ \n])[\p{C}\p{Z}\p{M}\p{DI}\u2800\u2039\u203a\u21aa\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/gu;

function visible(text) {
  return String(text)
    .replace(ODD, code)
    .replace(/ {2,}/g, (m) => (m.length > SPACES_MAX ? `‹${m.length} spaces›` : m))
    .replace(/\n(?:[ ]*\n){2,}/g, (m) => `\n‹${m.split('\n').length - 1} line breaks›\n`)
    .replace(/ +$/gm, spelled);
}

// columns: East Asian wide characters and emoji take two
const width = (c) => (c.codePointAt(0) >= 0x1100 && !/[\u2010-\u2027\u2030-\u205e\u20a0-\u20bf]/.test(c) ? 2 : 1);
// A space at a cut would be lost to the eye, and one space can turn one folder into two: it is written out.
const spelled = (m) => (m.length === 1 ? '‹space›' : `‹${m.length} spaces›`);
function rowsOf(line) {
  const rows = [];
  let cur = '', w = 0;
  for (const c of line) {
    if (w + width(c) > ROW) {
      const at = cur.lastIndexOf(' ');
      const cut = at > cur.length / 2 ? at + 1 : cur.length;
      rows.push(cur.slice(0, cut));
      cur = cur.slice(cut); w = [...cur].reduce((n, x) => n + width(x), 0);
    }
    cur += c; w += width(c);
  }
  rows.push(cur);
  return rows.map((r, i) => (i ? '│ ↪ ' + r.replace(/^ +/, spelled) : '│ ' + r)).map((r, i) => (i < rows.length - 1 ? r.replace(/ +$/, spelled) : r));
}

const oneLine = (s) => visible(String(s == null ? '' : s)).replace(/\n/g, '‹U+000A›');

// Bash and PowerShell: the command as it is, then every other field (a sandbox switch or a time limit changes what is approved).
function inputText(tool, input) {
  if (isObj(input) && (tool === 'Bash' || tool === 'PowerShell') && typeof input.command === 'string') {
    const { command, ...rest } = input;
    return { main: command, rest: Object.keys(rest).length ? JSON.stringify(rest, null, 2) : '' };
  }
  return { main: JSON.stringify(input, null, 2), rest: '' };
}

function describe(ask) {
  if (!isObj(ask) || typeof ask.tool !== 'string' || !ask.tool || ask.input === undefined || ask.input === null) return null;
  let t;
  try { t = inputText(ask.tool, ask.input); } catch { return null; }
  if (typeof t.main !== 'string' || t.main.length + t.rest.length > MAX_CHARS) return null;
  const main = visible(t.main), rest = visible(t.rest);
  if (main.length + rest.length > MAX_CHARS) return null;
  const mainRows = main.split('\n').flatMap(rowsOf), restRows = rest ? rest.split('\n').flatMap(rowsOf) : [];
  if (mainRows.length + restRows.length > MAX_ROWS) return null;
  const tool = oneLine(ask.tool), project = oneLine(ask.project);
  if (tool.length > NAME_MAX || project.length > NAME_MAX) return null;
  return {
    title: 'Claude asks for permission',
    message: `Approve this once?\nProject: ${project || 'a folder WorkspaceHQ does not know'}\nTool: ${tool}`,
    detail: [
      'The session wants to run exactly this:', '', ...mainRows,
      ...(restRows.length ? ['', 'With these settings, also written by the session:', '', ...restRows] : []),
      '', 'Approve once allows this one request and nothing after it.',
    ].join('\n'),
  };
}

function create({ dialog, setTimer = setTimeout, clearTimer = clearTimeout, setTick = setInterval, clearTick = clearInterval, log = () => {} } = {}) {
  let open = false;

  // → the pressed button's index; 'timeout' or 'gone' when the dialog was closed from here; 0 (the safe button) on any failure
  async function show(opts, ms, stillOpen) {
    const ac = new AbortController();
    let timer = null, tick = null;
    try {
      const pressed = Promise.resolve()
        .then(() => dialog.showMessageBox({ type: 'question', defaultId: 0, cancelId: 0, noLink: true, signal: ac.signal, ...opts }))
        .then((r) => (r && Number.isInteger(r.response) ? r.response : 0), () => 0);
      const closed = new Promise((resolve) => {
        timer = setTimer(() => resolve('timeout'), ms);
        if (stillOpen) tick = setTick(() => { let ok = false; try { ok = stillOpen() === true; } catch { ok = false; } if (!ok) resolve('gone'); }, CHECK_MS);
      });
      const r = await Promise.race([pressed, closed]);
      if (typeof r === 'string') ac.abort();
      return r;
    } finally {
      if (timer != null) clearTimer(timer);
      if (tick != null) clearTick(tick);
    }
  }

  async function approve({ ask, stillOpen } = {}) {
    if (open) return 'busy';
    const words = describe(ask);
    if (!words) return 'too-long';
    open = true;
    try {
      const r = await show({ ...words, buttons: ['Leave it to the terminal', 'Approve once', 'Deny'] }, APPROVE_MS, stillOpen);
      const out = r === 1 ? 'approve' : r === 2 ? 'deny' : r === 'gone' || r === 'timeout' ? 'gone' : 'left';
      log('[live] permission dialog: ' + out);   // never the tool, the project or the input
      return out;
    } finally { open = false; }
  }

  async function confirmOpen({ name } = {}) {
    if (open) return 'busy';
    open = true;
    try {
      const r = await show({
        title: 'Open workspace?',
        message: `Open the workspace of ${oneLine(name).slice(0, NAME_MAX) || 'this project'}?`,
        detail: 'Asked from MAPS HQ. It starts the dev command you allowed for this project, your editor and a terminal in its folder.',
        buttons: ['Not now', 'Open workspace'],
      }, OPEN_MS);
      return r === 1 ? 'open' : 'left';
    } finally { open = false; }
  }

  return { approve, confirmOpen, busy: () => open };
}

module.exports = { create, describe, visible, MAX_CHARS, MAX_ROWS, ROW, APPROVE_MS, OPEN_MS, CHECK_MS };
