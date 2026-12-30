// src/sbx/sbxValidator.ts
// Rules SBX001–SBX031 for Docker Sandboxes environment files (sbxenv.yaml).
// Pure module: no vscode imports. Every message starts with its rule id.
//
// `sbx env` is experimental and Docker says the file format may change, so
// rules only run for `schemaVersion: "1"`. Rules whose behaviour has not been
// confirmed on a real sbx install (SBX021) report at Info level.
import * as yaml from 'yaml';
import {
    createIssue,
    isUnpinnedImage,
    looksLikeInlineSecret,
    Severity,
    ValidationIssue
} from '../common';
import { findUnpinnedPackage } from '../mcpValidator';
import { SbxRole } from './sbxFiles';

export type SbxTarget = 'local' | 'cloud' | 'both';

export interface SbxOptions {
    role: SbxRole;
    target: SbxTarget;
}

type Path = (string | number)[];
type Obj = Record<string, unknown>;

const SUPPORTED_SCHEMA = '1';

// Fields Docker rejects for cloud sandboxes (cloud environment files page).
const CLOUD_UNSUPPORTED_TOP = ['workspace', 'additionalWorkspaces', 'mounts', 'ports', 'registries'];
const CLOUD_UNSUPPORTED_OPTIONS = [
    'template', 'profile', 'pullPolicy', 'skills', 'display', 'fuse', 'gpu', 'usb', 'writableEnvFiles'
];

const TOP_LEVEL_FIELDS = [
    'schemaVersion', 'name', 'agent', 'entrypoint', 'cmd', 'args', 'kits', 'workspace',
    'additionalWorkspaces', 'mounts', 'env', 'sandboxOptions', 'secrets', 'bindings',
    'registries', 'mcp', 'ports', 'lifecycle'
];
const SANDBOX_OPTIONS = [
    'template', 'memory', 'cpus', 'pullPolicy', 'profile', 'skills', 'display', 'fuse', 'gpu', 'usb', 'writableEnvFiles'
];
const ARGS_EXPRESSION = /^\s*\$\{\{\s*env\.args\.[A-Za-z_][A-Za-z0-9_-]*\s*\}\}\s*$/;

const LIFECYCLE_PHASES = ['initialize', 'postCreate', 'preRemove'];
const SANDBOX_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]+$/;
const SANDBOX_NAME_PART = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/;
const ARG_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

// Shell-style ${VAR} (not ${{ ... }}), which the reference says is not expanded.
const SHELL_VAR = /(?<!\$)\$\{(?!\{)[A-Za-z_][A-Za-z0-9_]*(?::[-?][^}]*)?\}/;
// ${{ ... }} expressions; only three forms are supported. `$${{` is an escape.
const EXPRESSION = /(?<!\$)\$\{\{\s*([^}]*?)\s*\}\}/g;
const SUPPORTED_EXPRESSION = /^env\.(projectDir|fileDir|args\.[A-Za-z_][A-Za-z0-9_-]*)$/;

function isObj(value: unknown): value is Obj {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function push(
    issues: ValidationIssue[],
    doc: yaml.Document.Parsed,
    path: Path,
    rule: string,
    message: string,
    severity: Severity
): void {
    issues.push(createIssue(doc, path, `[${rule}] ${message}`, severity));
}

function exactlyOne(entry: Obj, keys: string[]): boolean {
    return keys.filter(k => entry[k] !== undefined).length === 1;
}

export function validateSbxEnv(
    doc: yaml.Document.Parsed,
    config: Obj,
    issues: ValidationIssue[],
    options: SbxOptions
): void {
    const partial = options.role !== 'project';

    // SBX001 — schemaVersion. Gate: nothing else runs on an unknown schema.
    const schema = config.schemaVersion;
    if (schema === undefined) {
        push(issues, doc, [], 'SBX001',
            partial
                ? "No 'schemaVersion'. Fine if another layered file sets it; add schemaVersion: \"1\" to validate this file on its own"
                : "Missing required 'schemaVersion' — add schemaVersion: \"1\"",
            partial ? 'warning' : 'error');
        if (!partial) {
            return;
        }
    } else if (schema === 1) {
        push(issues, doc, ['schemaVersion'], 'SBX001',
            'schemaVersion is a number — Docker documents it as the string "1"; quote it',
            'warning');
    } else if (schema !== SUPPORTED_SCHEMA) {
        push(issues, doc, ['schemaVersion'], 'SBX001',
            `schemaVersion ${JSON.stringify(schema)} is not supported — only "1" is. Other SBX rules were skipped`,
            'error');
        return;
    }

    // SBX002 — agent.
    if (config.agent === undefined) {
        push(issues, doc, [], 'SBX002',
            partial
                ? "No 'agent'. Fine if another layered file sets it"
                : "Missing required 'agent' (a built-in agent such as claude, codex or shell, or an agent kit name)",
            partial ? 'info' : 'error');
    } else if (typeof config.agent !== 'string' || config.agent.length === 0) {
        push(issues, doc, ['agent'], 'SBX002', "'agent' must be a non-empty string", 'error');
    }

    checkUnknownFields(doc, issues);
    checkName(doc, config, issues);
    checkAdditionalWorkspaces(doc, config, issues, partial);

    const hostBlocks = checkSecrets(doc, config, issues, options);
    hostBlocks.push(...checkMcpServers(doc, config, issues));
    hostBlocks.push(...checkLifecycle(doc, config, issues));
    checkArgs(doc, config, issues);
    checkEnv(doc, config, issues);
    checkSandboxOptions(doc, config, issues);
    checkWritableEnvFiles(doc, config, issues, hostBlocks.length > 0);
    checkKits(doc, config, issues);
    checkInterpolation(doc, doc.contents, [], issues);
    checkCloud(doc, config, issues, options.target);
    if (options.role === 'user-defaults') {
        checkUserDefaults(doc, config, issues);
    }
}

// SBX009 — unknown top-level field. sbx rejects these ("unknown field").
function checkUnknownFields(doc: yaml.Document.Parsed, issues: ValidationIssue[]): void {
    if (!yaml.isMap(doc.contents)) {
        return;
    }
    for (const pair of doc.contents.items) {
        const key = yaml.isScalar(pair.key) ? pair.key : undefined;
        if (!key || typeof key.value !== 'string' || TOP_LEVEL_FIELDS.includes(key.value) || !key.range) {
            continue;
        }
        const suggestion = closestField(key.value);
        issues.push({
            message: `[SBX009] Unknown field '${key.value}' — sbx rejects it` +
                (suggestion ? `. Did you mean '${suggestion}'?` : ''),
            severity: 'error',
            position: { start: key.range[0], end: key.range[1] }
        });
    }
}

function closestField(name: string): string | undefined {
    const lower = name.toLowerCase();
    let best: string | undefined;
    let bestDistance = 3;
    for (const field of TOP_LEVEL_FIELDS) {
        const d = editDistance(lower, field.toLowerCase());
        if (d < bestDistance) {
            best = field;
            bestDistance = d;
        }
    }
    return best;
}

function editDistance(a: string, b: string): number {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = row;
    }
    return prev[b.length];
}

// SBX007 — sandbox name. sbx treats an empty or null name as unset, and skips
// names built from ${{ }} expressions here because they are only known at run time.
function checkName(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): void {
    const name = config.name;
    if (name === undefined || name === null || name === '') {
        return;
    }
    if (typeof name !== 'string' && typeof name !== 'number') {
        push(issues, doc, ['name'], 'SBX007', "'name' must be a string", 'error');
        return;
    }
    const text = String(name);
    if (text.includes('${{')) {
        return;
    }
    if (text.includes('_')) {
        push(issues, doc, ['name'], 'SBX007', `Sandbox name '${text}' cannot contain underscores`, 'error');
    } else if (!SANDBOX_NAME.test(text)) {
        push(issues, doc, ['name'], 'SBX007',
            `Sandbox name '${text}' must be at least 2 characters, start with a letter or digit, and use only letters, digits, '.' and '-'`,
            'error');
    } else if (!text.split('.').every(part => SANDBOX_NAME_PART.test(part))) {
        push(issues, doc, ['name'], 'SBX007',
            `Sandbox name '${text}': each dot-separated part must start and end with a letter or digit`,
            'error');
    }
}

// SBX008 — additionalWorkspaces needs a primary workspace to be additional to.
// In override and user-default files the workspace may come from another layer.
function checkAdditionalWorkspaces(
    doc: yaml.Document.Parsed,
    config: Obj,
    issues: ValidationIssue[],
    partial: boolean
): void {
    const extra = config.additionalWorkspaces;
    if (!Array.isArray(extra) || extra.length === 0) {
        return;
    }
    if (config.workspace === undefined || config.workspace === null) {
        push(issues, doc, ['additionalWorkspaces'], 'SBX008',
            partial
                ? "'additionalWorkspaces' needs a 'workspace'. Fine if another layered file sets it"
                : "'additionalWorkspaces' requires a 'workspace' to be additional to — sbx rejects this file",
            partial ? 'info' : 'error');
    }
}

// SBX003, SBX006, SBX010 (secrets.value), SBX012 (secrets.command).
// Returns paths of host-executing entries.
function checkSecrets(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[], options: SbxOptions): Path[] {
    const host: Path[] = [];
    if (config.secrets === undefined) {
        return host;
    }
    if (!isObj(config.secrets)) {
        push(issues, doc, ['secrets'], 'SBX003', "'secrets' must be a mapping of secret name to source", 'error');
        return host;
    }
    for (const [name, entry] of Object.entries(config.secrets)) {
        const p: Path = ['secrets', name];
        if (!isObj(entry)) {
            push(issues, doc, p, 'SBX003', `Secret '${name}' must be a mapping with one of value, ref or command`, 'error');
            continue;
        }
        if (!exactlyOne(entry, ['value', 'ref', 'command'])) {
            push(issues, doc, p, 'SBX003', `Secret '${name}' must set exactly one of value, ref or command`, 'error');
        }
        if (entry.snapshot === true && (entry.refresh !== undefined || entry.noVerify !== undefined)) {
            push(issues, doc, [...p, 'snapshot'], 'SBX006',
                `Secret '${name}' sets snapshot together with ${entry.refresh !== undefined ? 'refresh' : 'noVerify'} — snapshot cannot be combined with refresh or noVerify`,
                'error');
        }
        if (entry.value !== undefined) {
            if (looksLikeInlineSecret(entry.value)) {
                push(issues, doc, [...p, 'value'], 'SBX010',
                    `Secret '${name}' holds a real-looking token in the file — use ref (a vault reference) or command instead`,
                    'error');
            } else if (options.role === 'project') {
                push(issues, doc, [...p, 'value'], 'SBX010',
                    `Secret '${name}' is a literal value in a committed file; anyone who can read the repo can read it — prefer ref or command`,
                    'warning');
            }
        }
        if (entry.command !== undefined) {
            push(issues, doc, [...p, 'command'], 'SBX012',
                `Secret '${name}' runs a command on your machine with your permissions when the sandbox is created`,
                'info');
            host.push([...p, 'command']);
        }
    }
    return host;
}

// SBX004 + reused MCP rules; SBX012 for command servers.
function checkMcpServers(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): Path[] {
    const host: Path[] = [];
    const mcp = config.mcp;
    if (mcp === undefined) {
        return host;
    }
    if (!isObj(mcp) || (mcp.servers !== undefined && !Array.isArray(mcp.servers))) {
        push(issues, doc, ['mcp'], 'SBX004', "'mcp.servers' must be a list of servers", 'error');
        return host;
    }
    const servers = (mcp.servers ?? []) as unknown[];
    servers.forEach((server, i) => {
        const p: Path = ['mcp', 'servers', i];
        if (!isObj(server)) {
            push(issues, doc, p, 'SBX004', 'Each MCP server must be a mapping', 'error');
            return;
        }
        const label = typeof server.name === 'string' ? `'${server.name}'` : `#${i + 1}`;
        if (typeof server.name !== 'string' || server.name.length === 0) {
            push(issues, doc, p, 'SBX004', `MCP server ${label} needs a 'name'`, 'error');
        }
        if (!exactlyOne(server, ['url', 'command'])) {
            push(issues, doc, p, 'SBX004', `MCP server ${label} must set exactly one of url or command`, 'error');
        }
        const pkg = findUnpinnedPackage(server.command, server.args);
        if (pkg !== undefined) {
            push(issues, doc, [...p, 'args'], 'SBX004',
                `MCP server ${label}: package '${pkg}' is not version-pinned — pin it (e.g. '${pkg}@1.2.3')`,
                'warning');
        }
        if (typeof server.url === 'string' && server.url.startsWith('http://')) {
            push(issues, doc, [...p, 'url'], 'SBX004',
                `MCP server ${label} is reached over plain http:// — use https://`,
                'warning');
        }
        if (server.command !== undefined) {
            push(issues, doc, [...p, 'command'], 'SBX012',
                `MCP server ${label} runs a command on your machine with your permissions`,
                'info');
            host.push([...p, 'command']);
        }
    });
    return host;
}

// SBX012 for lifecycle commands.
function checkLifecycle(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): Path[] {
    const host: Path[] = [];
    if (!isObj(config.lifecycle)) {
        return host;
    }
    for (const phase of LIFECYCLE_PHASES) {
        const steps = config.lifecycle[phase];
        if (!Array.isArray(steps)) {
            continue;
        }
        steps.forEach((_, i) => {
            const p: Path = ['lifecycle', phase, i];
            push(issues, doc, p, 'SBX012',
                `lifecycle.${phase} runs this command on your machine with your permissions — review it like a CI step`,
                'info');
            host.push(p);
        });
    }
    return host;
}

// SBX005 — args.
function checkArgs(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): void {
    if (config.args === undefined) {
        return;
    }
    if (!isObj(config.args)) {
        push(issues, doc, ['args'], 'SBX005', "'args' must be a mapping of argument name to definition", 'error');
        return;
    }
    for (const [name, def] of Object.entries(config.args)) {
        const p: Path = ['args', name];
        if (!ARG_NAME.test(name)) {
            push(issues, doc, p, 'SBX005',
                `Argument name '${name}' must start with a letter or underscore and use only letters, digits, _ and -`,
                'error');
        }
        if (!isObj(def)) {
            push(issues, doc, p, 'SBX005', `Argument '${name}' must be a mapping`, 'error');
            continue;
        }
        const hasDefault = def.default !== undefined;
        const required = def.required === true;
        if (hasDefault === required) {
            push(issues, doc, p, 'SBX005',
                `Argument '${name}' must set exactly one of default or required: true`,
                'error');
        }
        if (def.enum !== undefined && def.pattern !== undefined) {
            push(issues, doc, p, 'SBX005', `Argument '${name}' cannot use enum and pattern together`, 'error');
        }
    }
}

// SBX010 — token-shaped values in env.
function checkEnv(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): void {
    if (!isObj(config.env)) {
        return;
    }
    for (const [key, value] of Object.entries(config.env)) {
        if (looksLikeInlineSecret(value)) {
            push(issues, doc, ['env', key], 'SBX010',
                `'${key}' looks like a real token — env values are plain text in the file; move it to secrets with ref or command`,
                'error');
        }
    }
}

// SBX013 — sandboxOptions keys and the type of cpus. sbx rejects unknown keys
// and a non-integer cpus; a ${{ env.args.NAME }} expression is resolved later.
function checkSandboxOptions(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): void {
    const opts = config.sandboxOptions;
    if (!isObj(opts)) {
        return;
    }
    for (const key of Object.keys(opts)) {
        if (!SANDBOX_OPTIONS.includes(key)) {
            push(issues, doc, ['sandboxOptions', key], 'SBX013',
                `Unknown sandboxOptions field '${key}' — sbx rejects it. Valid fields: ${SANDBOX_OPTIONS.join(', ')}`,
                'error');
        }
    }
    const cpus = opts.cpus;
    if (cpus === undefined || cpus === null || Number.isInteger(cpus)
        || (typeof cpus === 'string' && ARGS_EXPRESSION.test(cpus))) {
        return;
    }
    push(issues, doc, ['sandboxOptions', 'cpus'], 'SBX013',
        "'sandboxOptions.cpus' must be an integer (or a ${{ env.args.NAME }} expression)", 'error');
}

// SBX011 — writableEnvFiles, escalated when host commands are declared.
function checkWritableEnvFiles(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[], hasHostCommands: boolean): void {
    const opts = config.sandboxOptions;
    if (!isObj(opts) || opts.writableEnvFiles !== true) {
        return;
    }
    push(issues, doc, ['sandboxOptions', 'writableEnvFiles'], 'SBX011',
        hasHostCommands
            ? 'writableEnvFiles: true lets the agent rewrite this file, and this file declares commands that run on your machine — the agent could change what runs on the host'
            : 'writableEnvFiles: true lets the agent rewrite this file; Docker advises it only for agents you trust to change host-run commands',
        hasHostCommands ? 'error' : 'warning');
}

// SBX020 — kit pinning.
function checkKits(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): void {
    if (!Array.isArray(config.kits)) {
        return;
    }
    config.kits.forEach((kit, i) => {
        const source = typeof kit === 'string' ? kit : isObj(kit) && typeof kit.source === 'string' ? kit.source : undefined;
        if (source === undefined) {
            return;
        }
        const p: Path = typeof kit === 'string' ? ['kits', i] : ['kits', i, 'source'];
        if (/^(\.{1,2}\/|\/|~)/.test(source) || /\.zip$/i.test(source)) {
            return; // local folder or ZIP: versioned with the repo
        }
        if (/^git\+(https|ssh):\/\//.test(source)) {
            push(issues, doc, p, 'SBX020',
                `Kit '${source}' comes from git — make sure it points at a fixed tag or commit so teammates get the same kit`,
                'info');
            return;
        }
        if (isUnpinnedImage(source)) {
            push(issues, doc, p, 'SBX020',
                `Kit '${source}' is not pinned to a version tag or digest — teammates' sandboxes can differ; pin it (e.g. '${source.replace(/:latest$/, '')}:1.2.3')`,
                'warning');
        }
    });
}

// SBX021 — interpolation. Walks the YAML AST so positions point at the value.
function checkInterpolation(doc: yaml.Document.Parsed, node: unknown, path: Path, issues: ValidationIssue[]): void {
    if (yaml.isMap(node)) {
        for (const pair of node.items) {
            const key = yaml.isScalar(pair.key) ? pair.key.value : pair.key;
            checkInterpolation(doc, pair.value, [...path, String(key)], issues);
        }
        return;
    }
    if (yaml.isSeq(node)) {
        node.items.forEach((item, i) => checkInterpolation(doc, item, [...path, i], issues));
        return;
    }
    if (!yaml.isScalar(node) || typeof node.value !== 'string') {
        return;
    }
    const value = node.value;
    if (SHELL_VAR.test(value)) {
        push(issues, doc, path, 'SBX021',
            'Shell-style ${VAR} is not expanded from the host per Docker\'s reference, so it stays literal. Use ${{ env.args.NAME }} with an args entry. (Info until confirmed on a real sbx install)',
            'info');
    }
    for (const match of value.matchAll(EXPRESSION)) {
        if (!SUPPORTED_EXPRESSION.test(match[1])) {
            push(issues, doc, path, 'SBX021',
                `'\${{ ${match[1]} }}' is not a supported expression — only env.projectDir, env.fileDir and env.args.NAME are expanded`,
                'warning');
        }
    }
}

// A cloud-unsupported field only counts when it is set to a non-empty value:
// sbx --cloud accepts `gpu: false`, `ports: []` and `template: ""`.
function isSet(value: unknown): boolean {
    if (value === undefined || value === null || value === false || value === '') {
        return false;
    }
    if (Array.isArray(value)) {
        return value.length > 0;
    }
    return !isObj(value) || Object.keys(value).length > 0;
}

// SBX030 — fields Docker rejects for cloud sandboxes.
function checkCloud(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[], target: SbxTarget): void {
    if (target === 'local') {
        return;
    }
    const severity: Severity = target === 'cloud' ? 'error' : 'warning';
    for (const key of CLOUD_UNSUPPORTED_TOP) {
        if (isSet(config[key])) {
            push(issues, doc, [key], 'SBX030', `'${key}' is not supported in cloud sandboxes and will be rejected`, severity);
        }
    }
    if (isObj(config.mcp) && isSet(config.mcp.servers)) {
        push(issues, doc, ['mcp', 'servers'], 'SBX030', "'mcp.servers' is not supported in cloud sandboxes and will be rejected", severity);
    }
    if (isObj(config.sandboxOptions)) {
        for (const key of CLOUD_UNSUPPORTED_OPTIONS) {
            if (isSet(config.sandboxOptions[key])) {
                push(issues, doc, ['sandboxOptions', key], 'SBX030',
                    `'sandboxOptions.${key}' is not supported in cloud sandboxes and will be rejected`, severity);
            }
        }
    }
}

// SBX031 — restrictions on ~/.sbxenv.yaml.
function checkUserDefaults(doc: yaml.Document.Parsed, config: Obj, issues: ValidationIssue[]): void {
    if (config.name !== undefined) {
        push(issues, doc, ['name'], 'SBX031', "User defaults (~/.sbxenv.yaml) cannot set 'name'", 'error');
    }
    const ws = config.workspace;
    if (ws !== undefined) {
        const p = typeof ws === 'string' ? ws : isObj(ws) ? ws.path : undefined;
        const ok = typeof p === 'string' && /^\$\{\{\s*env\.projectDir\s*\}\}(\/.*)?$/.test(p.trim());
        if (!ok) {
            push(issues, doc, ['workspace'], 'SBX031',
                "In user defaults, 'workspace' may only be ${{ env.projectDir }} or a subdirectory of it",
                'error');
        }
    }
}
