'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateContent } = require('../out/validator');

const messages = (content, file, severity) =>
  validateContent(content, file)
    .filter(i => !severity || i.severity === severity)
    .map(i => i.message);
const has = (list, text) => list.some(m => m.includes(text));

const deployment = (container) =>
  'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  template:\n    spec:\n      containers:\n' + container;

test('Kubernetes: flags latest images, missing limits and privileged containers', () => {
  const issues = validateContent(
    deployment('        - name: a\n          image: nginx:latest\n          securityContext:\n            privileged: true\n'),
    'deploy.yaml'
  );
  const msg = s => issues.filter(i => i.severity === s).map(i => i.message);
  assert.ok(has(msg('warning'), "untagged or ':latest' image"));
  assert.ok(has(msg('warning'), 'no resources.limits'));
  assert.ok(has(msg('error'), 'runs privileged'));
  assert.ok(has(msg('info'), 'no readinessProbe'));
});

test('Kubernetes: a well-formed Pod produces no issues', () => {
  const pod = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: p\nspec:\n  containers:\n    - name: a\n      image: nginx:1.27\n      resources:\n        limits: { cpu: "1", memory: 1Gi }\n';
  assert.deepEqual(messages(pod, 'pod.yaml'), []);
});

test('Kubernetes: warns on runAsUser 0 and allowPrivilegeEscalation true, incl. init containers', () => {
  const pod = (ctx) => 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: p\nspec:\n  initContainers:\n    - name: i\n      image: nginx:1.27\n      resources:\n        limits: { cpu: "1" }\n      securityContext:\n' + ctx +
    '  containers:\n    - name: a\n      image: nginx:1.27\n      resources:\n        limits: { cpu: "1" }\n      securityContext:\n' + ctx;
  const bad = validateContent(pod('        runAsUser: 0\n        allowPrivilegeEscalation: true\n'), 'pod.yaml').filter(i => i.severity === 'warning');
  assert.equal(bad.filter(i => i.message.includes('runAsUser: 0')).length, 2);
  assert.equal(bad.filter(i => i.message.includes('allows privilege escalation')).length, 2);
  assert.deepEqual(messages(pod('        runAsUser: 1000\n        allowPrivilegeEscalation: false\n'), 'pod.yaml'), []);
});

test('Kubernetes: digest-pinned images are accepted', () => {
  const content = deployment('        - name: a\n          image: nginx@sha256:' + 'a'.repeat(64) + '\n');
  assert.ok(!has(messages(content, 'd.yaml'), 'untagged'));
});

test('Kubernetes: missing metadata.name is an error', () => {
  assert.ok(has(messages('apiVersion: v1\nkind: Pod\n', 'p.yaml', 'error'), 'Missing metadata.name'));
});

test('Kubernetes: every document in a multi-document file is checked', () => {
  const content = 'apiVersion: v1\nkind: Pod\n---\napiVersion: v1\nkind: Service\n';
  assert.equal(messages(content, 'm.yaml', 'error').filter(m => m.includes('Missing metadata.name')).length, 2);
});

test('Docker Compose: image/build, latest, privileged, docker socket and obsolete version', () => {
  const content = [
    'version: "3"', 'services:',
    '  db:', '    image: postgres', '    privileged: true',
    '    volumes:', '      - /var/run/docker.sock:/var/run/docker.sock',
    '  x: {}', ''
  ].join('\n');
  const issues = validateContent(content, 'docker-compose.yml');
  const all = issues.map(i => i.message);
  assert.ok(has(all, "'version' field is obsolete"));
  assert.ok(has(all, "Service 'db' uses an untagged"));
  assert.ok(has(all, "Service 'db' mounts the Docker socket"));
  assert.ok(issues.some(i => i.severity === 'error' && i.message.includes("Service 'db' runs privileged")));
  assert.ok(issues.some(i => i.severity === 'error' && i.message.includes("Service 'x' must specify either image or build")));
});

test('Docker Compose: detected by shape for compose.yaml and unusual names', () => {
  const content = 'services:\n  web:\n    image: nginx:1.27\n';
  assert.deepEqual(messages(content, 'compose.yaml'), []);
  assert.deepEqual(messages(content, 'stack.yml'), []);
});

test('MCP: transport, http, unpinned package and hardcoded secret checks', () => {
  const config = {
    mcpServers: {
      a: { command: 'npx', args: ['-y', 'pkg'] },
      b: { url: 'http://x.test/mcp' },
      c: { command: 'x', url: 'https://y.test' },
      d: { command: 'x', env: { API_KEY: 'sk-abcdefghijklmnopqrstuvwxyz123456' } }
    }
  };
  const issues = validateContent(JSON.stringify(config), '.mcp.json');
  const find = text => issues.find(i => i.message.includes(text));
  assert.equal(find("Package 'pkg' is not version-pinned").severity, 'warning');
  assert.equal(find("Server 'b' is reached over plain http://").severity, 'warning');
  assert.equal(find("Server 'c' declares both 'command' and 'url'").severity, 'error');
  assert.equal(find("'API_KEY' looks like a hardcoded secret").severity, 'error');
});

test('MCP: pinned packages and ${VAR} references are clean', () => {
  const config = { mcpServers: { a: { command: 'npx', args: ['-y', 'pkg@1.2.3'], env: { API_KEY: '${API_KEY}' } } } };
  assert.deepEqual(messages(JSON.stringify(config), 'mcp.json'), []);
});

test('MCP: credentials embedded in a server url are flagged without echoing them', () => {
  const config = {
    mcpServers: {
      a: { url: 'https://demoUser:demoPass123@x.test/mcp' },
      b: { url: 'https://x.test/mcp' },
      c: { url: '${MCP_URL}' }
    }
  };
  const issues = validateContent(JSON.stringify(config), '.mcp.json');
  const hits = issues.filter(i => i.message.includes('credentials embedded'));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].severity, 'error');
  assert.ok(hits[0].message.includes("Server 'a'"));
  assert.ok(!issues.some(i => i.message.includes('demoPass123') || i.message.includes('demoUser')));
});

test('invalid YAML is reported as an error', () => {
  const issues = validateContent('a: [\n', 'x.yaml');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'error');
  assert.ok(issues[0].message.startsWith('YAML Error'));
});

test('unrecognized files get a single info message', () => {
  const issues = validateContent('foo: bar\n', 'x.yaml');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'info');
  assert.ok(issues[0].message.includes('File type not recognized'));
});
