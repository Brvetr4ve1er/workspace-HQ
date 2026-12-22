// Secret candidates, measured so a hit means something (batch 12, dish 1).
// Pure: no file or git access here. The rules live in code because the config file's
// patterns were too loose (any 8-character quoted string after "token" or "password").
// The config's `secret_patterns` are still read: a rule whose name is not one of the
// four below is applied as before (extraRes).

export const SECRET_CAP = 25;
export const CODE_RULE_NAMES = ['aws_access_key', 'openai_key', 'private_key_block', 'generic_secret_assignment'];

const PLACEHOLDER_RE = /example|placeholder|changeme|your[_-]|xxx|dummy|test|fake|sample/i;
const ENV_LINE_RE = /process\.env|import\.meta\.env|os\.environ|getpass/;
const PUBLIC_PREFIX_RE = /^(phc_|pk_live_|pk_test_)/;

const AWS_RE = /\bAKIA[0-9A-Z]{16}\b/;
// a plain sk- key has no dashes in its tail (a kebab-case class name must not count); the ant and proj forms may
const OPENAI_RE = /(?<![A-Za-z0-9])sk-(?:(?:ant|proj)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{20,})/;
const PRIVATE_RE = /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/;
// the key word may be followed by a secret-ish ending (api_key_prod, token_value) and a closing quote (JSON: "api_key": "...")
const GENERIC_RE = /(?:api[_-]?key|secret(?:[_-]?key)?|token|passwd|password)(?:[_-]?(?:key|id|prod|live|dev|value|string))?['"]?\s*[:=]\s*['"]([^'"\r\n]*)['"]/gi;

const classesOf = (v) => (/[a-z]/.test(v) ? 1 : 0) + (/[A-Z]/.test(v) ? 1 : 0) + (/[0-9]/.test(v) ? 1 : 0) + (/[^A-Za-z0-9]/.test(v) ? 1 : 0);

/** A quoted value that looks like a real secret rather than a name, a path, a template or a placeholder. */
export function looksSecretValue(v) {
  if (typeof v !== 'string' || v.length < 20) return false;
  if (/\s/.test(v)) return false;
  if (PLACEHOLDER_RE.test(v)) return false;
  if (PUBLIC_PREFIX_RE.test(v)) return false;
  if (/^[$<{]/.test(v) || v.includes('://')) return false;
  const c = classesOf(v);
  return c >= 3 || (c >= 2 && /[0-9]/.test(v));
}

function lineAt(content, idx) {
  const s = content.lastIndexOf('\n', idx) + 1;
  const e = content.indexOf('\n', idx);
  return content.slice(s, e < 0 ? content.length : e);
}

/** The name of the first rule the content trips, or null. extraRes = [{name, re}] from the config. */
export function scanContent(content, extraRes = []) {
  if (typeof content !== 'string' || !content) return null;
  // every match is tried: a documentation placeholder first must not hide a real key after it
  const strict = (re, name) => {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(content))) if (!PLACEHOLDER_RE.test(m[0])) return name;
    return null;
  };
  const hit = strict(AWS_RE, 'aws_access_key') || strict(OPENAI_RE, 'openai_key') || (PRIVATE_RE.test(content) ? 'private_key_block' : null);
  if (hit) return hit;
  GENERIC_RE.lastIndex = 0;
  let m;
  while ((m = GENERIC_RE.exec(content))) {
    if (ENV_LINE_RE.test(lineAt(content, m.index))) continue;
    if (looksSecretValue(m[1])) return 'generic_secret_assignment';
  }
  for (const s of extraRes) if (s && s.re && s.re.test(content)) return s.name;
  return null;
}

const TESTISH_DIRS = new Set(['__tests__', '__test__', 'test', 'tests', 'spec', 'specs', '__mocks__', 'mocks', 'mock', '__fixtures__', 'fixtures', 'fixture', 'example', 'examples']);
const TESTISH_FILE_RE = /(^|[._-])(test|spec|mock|fixture|example)s?\.[^.]+$|^(example|sample|mock|fixture)s?[._-]/i;

/** True for a test, mock, fixture or example path (any folder above the file counts). rel = path inside the project. */
export function isTestishPath(rel) {
  const parts = String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length) return false;
  const file = parts[parts.length - 1];
  if (TESTISH_FILE_RE.test(file)) return true;
  return parts.slice(0, -1).some((d) => TESTISH_DIRS.has(d.toLowerCase()));
}

/** Folders the walker never enters, whatever the config says: worktrees, the Obsidian config and nested clones. */
export const ALWAYS_SKIP_DIRS = new Set(['.git', '.claude', '.obsidian']);

/** hits = [{pattern, rel, file}], already without git-ignored paths. Real ones are capped; tests are set apart. */
export function summarizeHits(hits, cap = SECRET_CAP) {
  const sorted = [...hits].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const real = sorted.filter((h) => !isTestishPath(h.rel));
  const tests = sorted.filter((h) => isTestishPath(h.rel));
  const pick = (h) => ({ pattern: h.pattern, file: h.file });
  return {
    secrets: real.slice(0, cap).map(pick),
    secret_files_capped: real.length > cap,
    secrets_in_tests: tests.length,
    secrets_in_tests_files: tests.slice(0, cap).map(pick),
  };
}
