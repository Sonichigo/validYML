// Tests for Docker Sandboxes (SBX) env file support. Runs on the compiled
// output in out/ (npm run compile-tests), with no VS Code required.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { validateContent } = require('../out/validator');
const { mergeSbxLayers, renderMerge } = require('../out/sbx/sbxMerge');
const { classifyChanges, summarizeChanges } = require('../out/sbx/sbxChanges');
const { isSbxEnvFileName, sbxRole, sbxDisplayName } = require('../out/sbx/sbxFiles');
const yaml = require('yaml');

const HOME = path.resolve('/home/tester');
const run = (content, file = '/repo/sbxenv.yaml', options = {}) =>
  validateContent(content, file, { homeDir: HOME, ...options });
const rule = (issues, id) => issues.filter(i => i.message.startsWith(`[${id}]`));
const bySeverity = (issues, severity) => issues.filter(i => i.severity === severity);

// --- Acceptance: Docker's own documented examples produce no errors -------

test("Docker reference example: no errors or warnings", () => {
  const issues = run([
    'schemaVersion: "1"',
    'name: web-app',
    'agent: claude',
    'workspace: ./web-app',
    'kits:',
    '  - docker.io/sbx/playwright:1.61.1',
    'env:',
    '  NODE_ENV: test',
    'ports:',
    '  - sandbox: 3000',
    '    host: 3000',
    ''
  ].join('\n'));
  assert.deepEqual(bySeverity(issues, 'error'), []);
  assert.deepEqual(bySeverity(issues, 'warning'), []);
});

test('Workshop example (.sbxenv.yaml name): no errors or warnings', () => {
  const issues = run([
    'schemaVersion: "1"',
    'name: sbxenv-demo',
    'agent: shell',
    'workspace: .',
    'env:',
    '  APP_ENV: workshop',
    '  GREETING: "hello from sbxenv"',
    'sandboxOptions:',
    '  memory: 2g',
    '  cpus: 2',
    ''
  ].join('\n'), '/repo/.sbxenv.yaml');
  assert.deepEqual(bySeverity(issues, 'error'), []);
  assert.deepEqual(bySeverity(issues, 'warning'), []);
});

// --- Detection ------------------------------------------------------------

test('file names and roles', () => {
  for (const name of ['sbxenv.yaml', '.sbxenv.yaml', 'local.sbxenv.yaml', 'base.sbxenv.yml']) {
    assert.equal(isSbxEnvFileName(`/repo/${name}`), true, name);
  }
  assert.equal(isSbxEnvFileName('/repo/values.yaml'), false);
  assert.equal(sbxRole('/repo/sbxenv.yaml', HOME), 'project');
  assert.equal(sbxRole('/repo/local.sbxenv.yaml', HOME), 'override');
  assert.equal(sbxRole(path.join(HOME, '.sbxenv.yaml'), HOME), 'user-defaults');
});

test('renamed file is detected by shape', () => {
  const issues = run('schemaVersion: "2"\nagent: claude\n', '/repo/sandbox.yaml');
  assert.equal(rule(issues, 'SBX001').length, 1);
});

test('derived sandbox name is <agent>-<workspace-basename>', () => {
  assert.equal(sbxDisplayName({ agent: 'claude', workspace: '.' }, '/repo/web-app/sbxenv.yaml'), 'claude-web-app');
  assert.equal(sbxDisplayName({ agent: 'claude', name: 'x' }, '/repo/sbxenv.yaml'), 'x');
});

// --- Rules ------------------------------------------------------------------

test('SBX001 schemaVersion: missing, numeric, unsupported', () => {
  assert.equal(rule(run('agent: claude\n'), 'SBX001')[0].severity, 'error');
  assert.equal(rule(run('schemaVersion: 1\nagent: claude\n'), 'SBX001')[0].severity, 'warning');
  const unsupported = run('schemaVersion: "2"\nagent: claude\nenv:\n  T: ghp_abcdefghijklmnopqrstuvwx123456\n');
  assert.equal(rule(unsupported, 'SBX001')[0].severity, 'error');
  assert.equal(rule(unsupported, 'SBX010').length, 0, 'other rules are skipped on an unknown schema');
});

test('override files may omit schemaVersion and agent', () => {
  const issues = run('env:\n  DEBUG: "1"\n', '/repo/local.sbxenv.yaml');
  assert.deepEqual(bySeverity(issues, 'error'), []);
});

test('SBX002 agent required in the project file', () => {
  assert.equal(rule(run('schemaVersion: "1"\n'), 'SBX002')[0].severity, 'error');
  assert.equal(rule(run('schemaVersion: "1"\nagent: 3\n'), 'SBX002')[0].severity, 'error');
});

const base = 'schemaVersion: "1"\nagent: claude\n';

test('SBX007 sandbox name matches what sbx accepts', () => {
  const name = n => rule(run(base + 'name: ' + n + '\n'), 'SBX007');
  for (const bad of ['a', '.ab', '-ab', '"a b"', 'a_b', 'ab-', 'a.-b', 'a..b']) {
    assert.equal(name(bad).length, 1, bad);
    assert.equal(name(bad)[0].severity, 'error', bad);
  }
  for (const ok of ['ab', 'a.b-c', '12', 'web-app', '"${{ env.args.n }}"', '""', 'null']) {
    assert.equal(name(ok).length, 0, ok);
  }
  assert.equal(rule(run(base + 'name: [a]\n'), 'SBX007').length, 1);
  assert.equal(rule(run('name: a\n', '/repo/local.sbxenv.yaml'), 'SBX007').length, 1, 'also checked in override files');
});

test('SBX008 additionalWorkspaces requires a workspace', () => {
  const extra = 'additionalWorkspaces:\n  - path: ./lib\n';
  const missing = rule(run(base + extra), 'SBX008');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].severity, 'error');
  assert.equal(rule(run(base + 'workspace: ./app\n' + extra), 'SBX008').length, 0);
  assert.equal(rule(run(base + 'additionalWorkspaces: []\n'), 'SBX008').length, 0);
  const layered = rule(run(extra, '/repo/local.sbxenv.yaml'), 'SBX008');
  assert.equal(layered[0].severity, 'info', 'workspace may come from another layer');
});

test('SBX009 unknown top-level fields', () => {
  const typo = rule(run(base + 'envv:\n  A: b\n'), 'SBX009');
  assert.equal(typo.length, 1);
  assert.equal(typo[0].severity, 'error');
  assert.match(typo[0].message, /Did you mean 'env'\?/);
  assert.equal(rule(run(base + 'frobnicate: 1\n'), 'SBX009')[0].message.includes('Did you mean'), false);
  assert.equal(rule(run('foo: 1\n', '/repo/local.sbxenv.yaml'), 'SBX009').length, 1, 'also checked in override files');
  assert.equal(rule(run(base + 'env:\n  A: b\nworkspace: ./app\n'), 'SBX009').length, 0);
});

test('SBX003 secret sources: exactly one of value, ref, command', () => {
  assert.equal(rule(run(base + 'secrets:\n  a:\n    ref: op://v/i\n    command: echo x\n'), 'SBX003').length, 1);
  assert.equal(rule(run(base + 'secrets:\n  a: {}\n'), 'SBX003').length, 1);
  assert.equal(rule(run(base + 'secrets:\n  a:\n    ref: op://v/i\n'), 'SBX003').length, 0);
});

test('SBX004 MCP servers: shape, unpinned packages, plain http', () => {
  const issues = run(base + [
    'mcp:',
    '  servers:',
    '    - url: https://x.dev/mcp',
    '    - name: both',
    '      url: https://x.dev/mcp',
    '      command: npx',
    '    - name: unpinned',
    '      command: npx',
    '      args: ["-y", "@org/server"]',
    '    - name: plain',
    '      url: http://x.dev/mcp',
    '    - name: pinned',
    '      command: uvx',
    '      args: ["tool@1.2.0"]',
    ''
  ].join('\n'));
  const msgs = rule(issues, 'SBX004').map(i => i.message);
  assert.ok(msgs.some(m => m.includes("needs a 'name'")));
  assert.ok(msgs.some(m => m.includes("'both' must set exactly one")));
  assert.ok(msgs.some(m => m.includes("'@org/server' is not version-pinned")));
  assert.ok(msgs.some(m => m.includes("'plain' is reached over plain http://")));
  assert.ok(!msgs.some(m => m.includes('tool@1.2.0')));
});

test('SBX005 args: names, default xor required, enum with pattern', () => {
  const issues = run(base + [
    'args:',
    '  cpus:',
    '    default: 2',
    '  both:',
    '    default: a',
    '    required: true',
    '  neither: {}',
    '  mixed:',
    '    default: a',
    '    enum: [a, b]',
    '    pattern: "a|b"',
    '  9bad:',
    '    required: true',
    ''
  ].join('\n'));
  const msgs = rule(issues, 'SBX005').map(i => i.message);
  assert.equal(msgs.filter(m => m.includes('exactly one of default')).length, 2);
  assert.ok(msgs.some(m => m.includes('enum and pattern')));
  assert.ok(msgs.some(m => m.includes("'9bad'")));
  assert.ok(!msgs.some(m => m.includes("'cpus'")));
});

test('SBX006 snapshot cannot combine with refresh or noVerify', () => {
  const issues = run(base + 'secrets:\n  a:\n    command: op read x\n    snapshot: true\n    refresh: 1h\n');
  assert.equal(rule(issues, 'SBX006').length, 1);
});

test('SBX010 tokens in env and secret values', () => {
  const content = base + [
    'env:',
    '  GH: ghp_abcdefghijklmnopqrstuvwx1234567890',
    '  SAFE: hello',
    'secrets:',
    '  token:',
    '    value: sk-abcdefghijklmnop123456',
    '  plain:',
    '    value: not-a-token',
    ''
  ].join('\n');
  const issues = rule(run(content), 'SBX010');
  assert.equal(issues.filter(i => i.severity === 'error').length, 2);
  assert.equal(issues.filter(i => i.severity === 'warning').length, 1, 'literal value in a committed file');
  const override = rule(run(content, '/repo/local.sbxenv.yaml'), 'SBX010');
  assert.equal(override.filter(i => i.severity === 'warning').length, 0, 'gitignored override: no literal warning');
  // Position points at the value, not the whole document.
  const gh = issues.find(i => i.message.includes("'GH'"));
  assert.equal(content.slice(gh.position.start, gh.position.end), 'ghp_abcdefghijklmnopqrstuvwx1234567890');
});

test('SBX013 sandboxOptions keys and cpus type', () => {
  const unknown = rule(run(base + 'sandboxOptions:\n  memry: 4g\n'), 'SBX013');
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].severity, 'error');
  const cpus = rule(run(base + 'sandboxOptions:\n  cpus: abc\n'), 'SBX013');
  assert.equal(cpus.length, 1);
  assert.equal(cpus[0].severity, 'error');
  assert.equal(rule(run(base + 'sandboxOptions:\n  cpus: 4\n'), 'SBX013').length, 0);
  assert.equal(rule(run(base + 'args:\n  cpus: {}\nsandboxOptions:\n  cpus: ${{ env.args.cpus }}\n'), 'SBX013').length, 0);
  const all = 'sandboxOptions:\n  template: t\n  memory: 4g\n  cpus: 2\n  pullPolicy: always\n  profile: p\n  skills: []\n  display: true\n  fuse: true\n  gpu: true\n  usb: true\n  writableEnvFiles: false\n';
  assert.equal(rule(run(base + all), 'SBX013').length, 0);
});

test('SBX011 writableEnvFiles escalates when host commands exist', () => {
  const writable = 'sandboxOptions:\n  writableEnvFiles: true\n';
  assert.equal(rule(run(base + writable), 'SBX011')[0].severity, 'warning');
  const withHost = base + writable + 'lifecycle:\n  postCreate:\n    - command: npm ci\n';
  assert.equal(rule(run(withHost), 'SBX011')[0].severity, 'error');
});

test('SBX012 marks every host-executing block', () => {
  const issues = run(base + [
    'lifecycle:',
    '  initialize:',
    '    - command: ./setup.sh',
    '  preRemove:',
    '    - command: ./cleanup.sh',
    'secrets:',
    '  db:',
    '    command: op read op://v/db',
    'mcp:',
    '  servers:',
    '    - name: local',
    '      command: ./server',
    ''
  ].join('\n'));
  assert.equal(rule(issues, 'SBX012').length, 4);
  assert.ok(rule(issues, 'SBX012').every(i => i.severity === 'info'));
});

test('SBX020 kit pinning', () => {
  const issues = run(base + [
    'kits:',
    '  - sbx/playwright',
    '  - docker.io/sbx/claude:latest',
    '  - docker.io/sbx/claude:2.1.267',
    '  - ./kits/local',
    '  - source: sbx/node',
    '    args: { version: "22" }',
    '  - git+https://github.com/org/kit.git',
    ''
  ].join('\n'));
  const found = rule(issues, 'SBX020');
  assert.equal(found.filter(i => i.severity === 'warning').length, 3);
  assert.equal(found.filter(i => i.severity === 'info').length, 1);
});

test('SBX021 interpolation', () => {
  const issues = rule(run(base + [
    'env:',
    '  A: ${HOME}/x',
    '  B: ${{ env.projectDir }}/data',
    '  C: ${{ env.args.region }}',
    '  D: ${{ env.secretThing }}',
    '  E: $${{ env.nope }}',
    ''
  ].join('\n')), 'SBX021');
  assert.equal(issues.filter(i => i.severity === 'info').length, 1, '${HOME} is info until verified');
  assert.equal(issues.filter(i => i.severity === 'warning').length, 1, 'only env.secretThing is unsupported');
});

test('SBX030 cloud target', () => {
  const content = base + 'workspace: .\nports:\n  - sandbox: 3000\nsandboxOptions:\n  gpu: true\n';
  assert.equal(rule(run(content), 'SBX030').length, 0);
  assert.ok(rule(run(content, undefined, { sbxTarget: 'cloud' }), 'SBX030').every(i => i.severity === 'error'));
  assert.equal(rule(run(content, undefined, { sbxTarget: 'both' }), 'SBX030').length, 3);
});

test('SBX030 flags local-only mounts and fuse, ignoring values sbx --cloud accepts', () => {
  const cloud = { sbxTarget: 'cloud' };
  const bad = base + 'mounts:\n  /home/agent/history: ./history\nsandboxOptions:\n  fuse: true\n';
  assert.equal(rule(run(bad), 'SBX030').length, 0);
  assert.equal(rule(run(bad, undefined, cloud), 'SBX030').length, 2);
  const empty = base + 'ports: []\nsandboxOptions:\n  fuse: false\n  gpu: false\n  template: ""\n';
  assert.equal(rule(run(empty, undefined, cloud), 'SBX030').length, 0);
});

test('SBX031 user defaults restrictions', () => {
  const file = path.join(HOME, '.sbxenv.yaml');
  const bad = run(base + 'name: mine\nworkspace: /tmp/other\n', file);
  assert.equal(rule(bad, 'SBX031').length, 2);
  const ok = run(base + 'workspace: ${{ env.projectDir }}/app\n', file);
  assert.equal(rule(ok, 'SBX031').length, 0);
});

test('MCP configs still validate after the shared-helper refactor', () => {
  const issues = validateContent(JSON.stringify({ mcpServers: { s: { command: 'npx', args: ['-y', 'pkg'] } } }), '/x/.mcp.json');
  assert.ok(issues.some(i => i.message.includes("'pkg' is not version-pinned")));
});

// --- Merge (v2) -------------------------------------------------------------

test('merge follows the documented rules and records origins', () => {
  const layers = [
    { file: 'sbxenv.yaml', config: yaml.parse([
      'schemaVersion: "1"', 'agent: claude',
      'env: { A: "1", B: "1" }',
      'kits: [ { source: sbx/node, args: { version: "20", cache: "on" } } ]',
      'ports: [ { sandbox: 3000, host: 3000 } ]',
      'entrypoint: [run.sh]', 'cmd: [--fast]',
      'lifecycle: { postCreate: [ { command: npm ci } ] }'
    ].join('\n')) },
    { file: 'local.sbxenv.yaml', config: yaml.parse([
      'agent: codex',
      'env: { B: "2" }',
      'kits: [ { source: sbx/node, args: { version: "22" } } ]',
      'ports: [ { sandbox: 3000, protocol: tcp4, host: 4000 }, { sandbox: 5000 } ]',
      'entrypoint: null', 'cmd: []',
      'lifecycle: { postCreate: [ { command: npm ci } ] }'
    ].join('\n')) }
  ];
  const result = mergeSbxLayers(layers);
  const m = result.merged;
  assert.equal(m.agent, 'codex');
  assert.deepEqual(m.env, { A: '1', B: '2' });
  assert.deepEqual(m.kits, [{ source: 'sbx/node', args: { version: '22', cache: 'on' } }]);
  assert.deepEqual(m.ports, [{ sandbox: 3000, protocol: 'tcp4', host: 4000 }, { sandbox: 5000 }]);
  assert.deepEqual(m.entrypoint, ['run.sh'], 'null inherits');
  assert.deepEqual(m.cmd, [], '[] clears');
  assert.equal(m.lifecycle.postCreate.length, 2, 'other lists append');
  assert.equal(result.origins.get('env.A'), 'sbxenv.yaml');
  assert.equal(result.origins.get('env.B'), 'local.sbxenv.yaml');
  assert.equal(result.origins.get('ports[0].host'), 'local.sbxenv.yaml');
  assert.ok(result.notes.some(n => n.startsWith('lifecycle.postCreate')));
  const rendered = renderMerge(layers, result);
  assert.ok(rendered.includes('#   env.B  <-  local.sbxenv.yaml'));
  assert.ok(yaml.parse(rendered).agent === 'codex', 'rendered preview is valid YAML');
});

// --- Change tracking (v3) ---------------------------------------------------

test('changes are classified by how they reach a sandbox', () => {
  const before = { schemaVersion: '1', agent: 'claude', env: { A: '1' }, kits: ['sbx/node:20'], lifecycle: { postCreate: [] } };
  const after = { schemaVersion: '1', agent: 'claude', env: { A: '2', B: '1' }, kits: ['sbx/node:22'], lifecycle: { postCreate: [{ command: 'x' }] } };
  const changes = classifyChanges(before, after);
  assert.deepEqual(changes.filter(c => c.impact === 'next-run').map(c => c.path).sort(), ['env.A', 'env.B']);
  assert.deepEqual(changes.filter(c => c.impact === 'recreate').map(c => c.path), ['kits']);
  assert.deepEqual(changes.filter(c => c.impact === 'review').map(c => c.path), ['lifecycle.postCreate']);
  assert.equal(summarizeChanges(changes), '1 need recreate, 2 on next run, 1 to review');
  assert.equal(summarizeChanges(classifyChanges(before, before)), 'no changes since applied');
});
