const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isKubernetesManifest, cleanK8sFile } = require('../out/cleaner');

test('accepts a Kubernetes manifest', () => {
  assert.equal(isKubernetesManifest('apiVersion: v1\nkind: Pod\nmetadata:\n  name: demo\n'), true);
});

test('rejects an explicit null document after a manifest', () => {
  assert.equal(isKubernetesManifest('apiVersion: v1\nkind: Pod\n---\nnull\n'), false);
  assert.equal(isKubernetesManifest('apiVersion: v1\nkind: Pod\n---\n~\n'), false);
});

test('tolerates a trailing empty document', () => {
  assert.equal(isKubernetesManifest('apiVersion: v1\nkind: Pod\n---\n'), true);
  assert.equal(isKubernetesManifest('apiVersion: v1\nkind: Pod\n---\n# end\n'), true);
});

test('rejects YAML that is not a manifest', () => {
  assert.equal(isKubernetesManifest('services:\n  web:\n    image: nginx\n'), false);
  assert.equal(isKubernetesManifest('foo: bar\n'), false);
});

test('cleaner removes default values', async () => {
  const out = await cleanK8sFile([
    'apiVersion: v1',
    'kind: Pod',
    'metadata:',
    '  name: demo',
    '  namespace: default',
    'spec:',
    '  containers:',
    '    - name: app',
    '      image: nginx:1.27',
    '      imagePullPolicy: IfNotPresent',
    '      terminationMessagePath: /dev/termination-log',
    '      terminationMessagePolicy: File',
    ''
  ].join('\n'));
  assert.doesNotMatch(out, /namespace|imagePullPolicy|terminationMessage/);
  assert.match(out, /image: nginx:1.27/);
});

test('cleaner removes Service protocol TCP but keeps UDP', async () => {
  const out = await cleanK8sFile([
    'apiVersion: v1',
    'kind: Service',
    'metadata:',
    '  name: svc',
    'spec:',
    '  ports:',
    '    - port: 80',
    '      protocol: TCP',
    '    - port: 53',
    '      protocol: UDP',
    ''
  ].join('\n'));
  assert.doesNotMatch(out, /TCP/);
  assert.match(out, /protocol: UDP/);
});

test('cleaner keeps non-default values', async () => {
  const out = await cleanK8sFile([
    'apiVersion: v1',
    'kind: Pod',
    'metadata:',
    '  name: demo',
    '  namespace: prod',
    'spec:',
    '  containers:',
    '    - name: app',
    '      imagePullPolicy: Always',
    '      terminationMessagePolicy: FallbackToLogsOnError',
    ''
  ].join('\n'));
  assert.match(out, /namespace: prod/);
  assert.match(out, /imagePullPolicy: Always/);
  assert.match(out, /terminationMessagePolicy: FallbackToLogsOnError/);
});

test('cleaner removes null and empty maps from nested maps and lists', async () => {
  const out = await cleanK8sFile([
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: cm',
    '  labels: {}',
    '  annotations:',
    '    a: null',
    'data:',
    '  keep: value',
    '  nothing: null',
    'items:',
    '  - null',
    '  - {}',
    '  - x',
    ''
  ].join('\n'));
  assert.doesNotMatch(out, /labels|annotations|nothing|null|\{\}/);
  assert.match(out, /keep: value/);
  assert.match(out, /items:\n {2}- x\n/);
});

test('cleaner cleans every document of a multi-document file and keeps separators', async () => {
  const out = await cleanK8sFile([
    'apiVersion: v1',
    'kind: Namespace',
    'metadata:',
    '  name: a',
    '  namespace: default',
    '---',
    'apiVersion: v1',
    'kind: Service',
    'metadata:',
    '  name: b',
    'spec:',
    '  ports:',
    '    - port: 80',
    '      protocol: TCP',
    ''
  ].join('\n'));
  const docs = out.split('\n---\n');
  assert.equal(docs.length, 2);
  assert.match(docs[0], /name: a/);
  assert.match(docs[1], /name: b/);
  assert.doesNotMatch(out, /namespace|TCP/);
});

test('Compose and MCP files are not Kubernetes manifests', () => {
  assert.equal(isKubernetesManifest('services:\n  web:\n    image: nginx\n    ports: []\n'), false);
  assert.equal(isKubernetesManifest('{"mcpServers": {"fs": {"command": "npx", "args": []}}}'), false);
});
