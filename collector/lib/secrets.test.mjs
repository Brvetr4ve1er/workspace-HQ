import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanContent, looksSecretValue, isTestishPath, summarizeHits, SECRET_CAP } from './secrets.mjs';

// Key-shaped strings are assembled at run time so this file never holds one whole.
const mixed = (n = 32) => ['aB3d', 'E5gH', '7jK9', 'mN1p', 'Q3sT', '5vW7', 'yZ2b', 'D4fG'].join('').slice(0, n);
const aws = () => 'AKIA' + 'QWERTYUIOP' + 'ASDF12';
const sk = () => 'sk-' + 'Qw3rTy5uIo7pAs9dFg1hJk3lZx';

test('a real-looking assignment is a hit; names, short values and one-class values are not', () => {
  assert.equal(scanContent(`const apiKey = "${mixed()}";`), 'generic_secret_assignment');
  assert.equal(scanContent(`password: '${mixed(20)}'`), 'generic_secret_assignment');
  assert.equal(scanContent('const token = "short1A";'), null);
  assert.equal(scanContent('const secret = "thisisalongvaluewithoutdigits";'), null, 'one class, no digit');
  assert.equal(scanContent('const token = "https://api.invalid/v1/token_endpoint_9";'), null, 'a URL');
  assert.equal(scanContent('const token = "${MY_SERVICE_TOKEN_VALUE_1234}";'), null, 'a template reference');
  assert.equal(scanContent(`const token = "has some spaces ${mixed(20)}";`), null, 'spaces');
});

test('placeholder words and public key prefixes are rejected', () => {
  for (const w of ['example', 'placeholder', 'changeme', 'your_', 'xxx', 'dummy', 'test', 'fake', 'sample']) {
    assert.equal(scanContent(`const apiKey = "${mixed(24)}${w}9";`), null, w);
  }
  assert.equal(scanContent(`const token = "phc_${mixed(36)}";`), null);
  assert.equal(scanContent(`const apiKey = "pk_live_${mixed(30)}";`), null);
  assert.equal(scanContent(`const apiKey = "pk_test_${mixed(30)}";`), null);
});

test('a line that reads the environment is skipped, the next line is still read', () => {
  assert.equal(scanContent(`const apiKey = process.env.KEY ?? "x"; // password: "${mixed()}" fallback process.env`), null);
  assert.equal(scanContent(`password = os.environ.get("P") # secret: "${mixed()}"`), null);
  assert.equal(scanContent(`x = getpass.getpass(); token = "${mixed()}"`), null);
  assert.equal(scanContent(`// uses process.env\nconst apiKey = "${mixed()}";`), 'generic_secret_assignment');
});

test('the AWS shape has word boundaries; an sk- key must not follow a letter', () => {
  assert.equal(scanContent(`k = "${aws()}"`), 'aws_access_key');
  assert.equal(scanContent(`k = "X${aws()}"`), null, 'a letter before');
  assert.equal(scanContent(`k = "${aws()}Z"`), null, 'one character too long');
  assert.equal(scanContent(`k = "${sk()}"`), 'openai_key');
  assert.equal(scanContent(`const risk-${sk().slice(3)}`), null, 'risk- is not sk-');
  assert.equal(scanContent('k = "AKIAIOSFODNN7EXAMPLE"'), null, 'the documented example key');
});

test('a private key block is a hit', () => {
  assert.equal(scanContent('-----BEGIN ' + 'RSA PRIVATE KEY-----\nabc'), 'private_key_block');
});

test('rules from the config with other names still apply', () => {
  const extra = [{ name: 'custom', re: /CUSTOM_SECRET_[0-9]+/ }];
  assert.equal(scanContent('x = CUSTOM_SECRET_77', extra), 'custom');
  assert.equal(scanContent('x = nothing', extra), null);
});

test('looksSecretValue', () => {
  assert.equal(looksSecretValue(mixed(20)), true);
  assert.equal(looksSecretValue(mixed(19)), false);
  assert.equal(looksSecretValue(null), false);
});

test('isTestishPath: tests, mocks, fixtures and examples, in any folder above the file', () => {
  for (const p of ['a.test.ts', 'src/a.spec.js', 'src/__tests__/a.js', 'tests/deep/a.py', '__mocks__/a.js', 'src/fixtures/a.js', 'docs/examples/a.js', 'src/a.mock.js', 'src/example.config.js', 'src/x/test_helpers/../b.fixture.js']) {
    assert.equal(isTestishPath(p), true, p);
  }
  for (const p of ['src/app.js', 'src/contest/app.js', 'src/latest.js', 'lib/keys.js', '']) assert.equal(isTestishPath(p), false, p);
});

test('summarizeHits: tests set apart, real ones capped after the filter, sorted', () => {
  const hits = [];
  for (let i = 0; i < 30; i++) hits.push({ pattern: 'generic_secret_assignment', rel: 'src/f' + String(i).padStart(2, '0') + '.js', file: 'p/src/f' + String(i).padStart(2, '0') + '.js' });
  for (let i = 0; i < 4; i++) hits.push({ pattern: 'private_key_block', rel: 'src/a' + i + '.test.js', file: 'p/src/a' + i + '.test.js' });
  const s = summarizeHits(hits);
  assert.equal(s.secrets.length, SECRET_CAP);
  assert.equal(s.secret_files_capped, true);
  assert.equal(s.secrets_in_tests, 4, 'test hits never use up the cap');
  assert.equal(s.secrets_in_tests_files[0].pattern, 'private_key_block');
  assert.equal(s.secrets[0].file, 'p/src/f00.js');
  const exact = summarizeHits(hits.slice(0, 25));
  assert.equal(exact.secret_files_capped, false, '25 exactly is not capped');
  assert.deepEqual(summarizeHits([]), { secrets: [], secret_files_capped: false, secrets_in_tests: 0, secrets_in_tests_files: [] });
});

test('JSON-style and constant-style assignments, and sk-ant / sk-proj keys, are hits', () => {
  assert.equal(scanContent(`{"api_key": "${mixed(26)}"}`), 'generic_secret_assignment');
  assert.equal(scanContent(`{"password":"${mixed(26)}"}`), 'generic_secret_assignment');
  assert.equal(scanContent(`const SECRET_KEY = "${mixed(26)}"`), 'generic_secret_assignment');
  assert.equal(scanContent(`x = "sk-ant-api03-${mixed(26)}"`), 'openai_key');
  assert.equal(scanContent(`x = "sk-proj-${mixed(26)}"`), 'openai_key');
  // still silent for names and templates
  assert.equal(scanContent(`{"api_key": "process_env_name"}`), null);
  assert.equal(scanContent(`{"token": "\${TOKEN_FROM_ENV_VARIABLE_X}"}`), null);
});

test('a placeholder match first does not hide a real key after it', () => {
  const doc = 'AKIA' + 'IOSFODNN7' + 'EXAMPLE'.padEnd(7, 'E');
  assert.equal(scanContent(`${doc}\n${aws()}`), 'aws_access_key');
  assert.equal(scanContent(doc), null);
});

test('kebab-case sk- slugs and path-like names are not secrets', () => {
  assert.equal(scanContent('.sk-fading-circle-animation-long {}'), null);
  assert.equal(scanContent('class="sk-cube-grid-with-long-name"'), null);
  assert.equal(scanContent('const passwordResetPath = "/api/v1/auth/password-reset/confirm"'), null);
  assert.equal(scanContent(`password_reset_url_template_x = "${mixed(24)}"`), null);
  assert.equal(scanContent(`tokenizer_name = "${mixed(24)}"`), null);
  assert.equal(scanContent(`secretsDir = "${mixed(24)}"`), null);
  assert.equal(scanContent(`api_key_prod = "${mixed(24)}"`), 'generic_secret_assignment');
  assert.equal(scanContent('k = "sk-ant-' + mixed(30) + '"'), 'openai_key');
});
