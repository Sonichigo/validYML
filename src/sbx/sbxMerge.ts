// src/sbx/sbxMerge.ts
// Layers SBX env files the way Docker documents `sbx env` merging them, and
// records which file each value came from. Pure module: no vscode imports.
//
// Rules (Docker reference, checked 2026-11-19):
// - Files merge in the order given; later scalars win.
// - Mappings merge key by key.
// - Most lists append.
// - ports, mcp.servers, additionalWorkspaces: an entry with the same key
//   (sandbox port + protocol, server name, container target) replaces the
//   earlier one and keeps its original position.
// - kits: entries with the same source merge their args by key.
// - entrypoint, cmd: a later list replaces; null inherits; [] clears.
import * as yaml from 'yaml';

export interface SbxLayer {
    file: string;
    config: Record<string, unknown>;
}

export interface MergeResult {
    merged: Record<string, unknown>;
    // Dotted path ("env.NODE_ENV", "kits[0]") → file that last set it.
    origins: Map<string, string>;
    // Human-readable notes, e.g. identical list entries repeated across files.
    notes: string[];
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

const REPLACE_LISTS = new Set(['entrypoint', 'cmd']);

function keyedListKey(path: string): ((entry: unknown) => string | undefined) | undefined {
    switch (path) {
        case 'ports':
            return e => isObj(e) && e.sandbox !== undefined
                ? `${e.sandbox}/${typeof e.protocol === 'string' ? e.protocol : 'tcp4'}`
                : undefined;
        case 'mcp.servers':
            return e => (isObj(e) && typeof e.name === 'string' ? e.name : undefined);
        case 'additionalWorkspaces':
            return e => (isObj(e) && typeof e.target === 'string' ? e.target : undefined);
        default:
            return undefined;
    }
}

function kitSource(entry: unknown): string | undefined {
    if (typeof entry === 'string') {
        return entry;
    }
    return isObj(entry) && typeof entry.source === 'string' ? entry.source : undefined;
}

function recordOrigins(value: unknown, path: string, file: string, origins: Map<string, string>): void {
    // Drop stale origins under this path before recording the new ones.
    for (const key of [...origins.keys()]) {
        if (key === path || key.startsWith(`${path}.`) || key.startsWith(`${path}[`)) {
            origins.delete(key);
        }
    }
    if (isObj(value) && Object.keys(value).length > 0) {
        for (const [k, v] of Object.entries(value)) {
            recordOrigins(v, path ? `${path}.${k}` : k, file, origins);
        }
    } else if (Array.isArray(value) && value.length > 0) {
        value.forEach((v, i) => recordOrigins(v, `${path}[${i}]`, file, origins));
    } else {
        origins.set(path, file);
    }
}

function mergeList(
    base: unknown[],
    incoming: unknown[],
    path: string,
    file: string,
    result: MergeResult,
    baseFiles: string[]
): { list: unknown[]; files: string[] } {
    const list = [...base];
    const files = [...baseFiles];
    const keyOf = keyedListKey(path);

    for (const entry of incoming) {
        if (keyOf) {
            const key = keyOf(entry);
            const at = key === undefined ? -1 : list.findIndex(e => keyOf(e) === key);
            if (at >= 0) {
                list[at] = clone(entry);
                files[at] = file;
                continue;
            }
        } else if (path === 'kits') {
            const source = kitSource(entry);
            const at = source === undefined ? -1 : list.findIndex(e => kitSource(e) === source);
            if (at >= 0) {
                const prev = list[at];
                const prevArgs = isObj(prev) && isObj(prev.args) ? prev.args : {};
                const nextArgs = isObj(entry) && isObj(entry.args) ? entry.args : {};
                const args = { ...prevArgs, ...nextArgs };
                list[at] = Object.keys(args).length > 0 ? { source, args } : source;
                files[at] = file;
                result.notes.push(`kits: '${source}' appears in more than one file; its args were merged`);
                continue;
            }
        } else if (list.some(e => JSON.stringify(e) === JSON.stringify(entry))) {
            result.notes.push(`${path}: an identical entry is repeated across files, so it appears twice after merging`);
        }
        list.push(clone(entry));
        files.push(file);
    }
    return { list, files };
}

function mergeInto(target: Obj, source: Obj, prefix: string, file: string, result: MergeResult, listFiles: Map<string, string[]>): void {
    for (const [key, value] of Object.entries(source)) {
        const path = prefix ? `${prefix}.${key}` : key;
        const current = target[key];

        if (REPLACE_LISTS.has(path)) {
            if (value === null) {
                continue; // null inherits
            }
            target[key] = clone(value);
            recordOrigins(value, path, file, result.origins);
            continue;
        }
        if (Array.isArray(value) && Array.isArray(current)) {
            const { list, files } = mergeList(current, value, path, file, result, listFiles.get(path) ?? current.map(() => '?'));
            target[key] = list;
            listFiles.set(path, files);
            for (const k of [...result.origins.keys()]) {
                if (k.startsWith(`${path}[`)) {
                    result.origins.delete(k);
                }
            }
            list.forEach((entry, i) => recordOrigins(entry, `${path}[${i}]`, files[i], result.origins));
            continue;
        }
        if (isObj(value) && isObj(current)) {
            mergeInto(current, value, path, file, result, listFiles);
            continue;
        }
        target[key] = clone(value);
        if (Array.isArray(value)) {
            listFiles.set(path, value.map(() => file));
        }
        recordOrigins(value, path, file, result.origins);
    }
}

export function mergeSbxLayers(layers: SbxLayer[]): MergeResult {
    const result: MergeResult = { merged: {}, origins: new Map(), notes: [] };
    const listFiles = new Map<string, string[]>();
    for (const layer of layers) {
        mergeInto(result.merged, layer.config, '', layer.file, result, listFiles);
    }
    return result;
}

// Renders the merge as a YAML document with the layer order and the origin
// of every value as comments, for display in a read-only editor.
export function renderMerge(layers: SbxLayer[], result: MergeResult): string {
    const lines: string[] = [
        '# Merged SBX environment (preview generated by validYML; not applied)',
        '# Layer order, later files win:',
        ...layers.map((l, i) => `#   ${i + 1}. ${l.file}`),
        '#',
        "# Follows Docker's documented merge rules. Run `sbx env plan` with the same",
        '# file list for the authoritative result.'
    ];
    if (result.notes.length > 0) {
        lines.push('#', '# Notes:', ...[...new Set(result.notes)].map(n => `#   - ${n}`));
    }
    lines.push('', yaml.stringify(result.merged, { lineWidth: 0 }).trimEnd(), '', '# Value origins:');
    for (const [path, file] of [...result.origins.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        lines.push(`#   ${path}  <-  ${file}`);
    }
    return lines.join('\n') + '\n';
}
