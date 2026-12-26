// src/sbx/sbxChanges.ts
// Classifies what changed in an SBX env file since the user marked it as
// applied, by how the change reaches a running sandbox. Pure module.
//
// Docker documents (checked 2026-11-19):
// - env changes take effect on the next `sbx env run`
// - kits, ports, workspaces and sandboxOptions apply only to a new sandbox
// - secrets and bindings are set at creation
// Keys Docker does not classify are reported as "review".

export type ChangeImpact = 'next-run' | 'recreate' | 'review';

export interface SbxChange {
    key: string;              // top-level field, e.g. "env"
    path: string;             // dotted path of the changed value
    kind: 'added' | 'removed' | 'changed';
    impact: ChangeImpact;
}

const NEXT_RUN = new Set(['env']);
const RECREATE = new Set([
    'kits', 'ports', 'workspace', 'additionalWorkspaces', 'mounts',
    'sandboxOptions', 'secrets', 'bindings', 'registries', 'agent', 'name'
]);

export function impactOf(key: string): ChangeImpact {
    if (NEXT_RUN.has(key)) {
        return 'next-run';
    }
    return RECREATE.has(key) ? 'recreate' : 'review';
}

function isObj(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function diff(before: unknown, after: unknown, path: string, out: { path: string; kind: SbxChange['kind'] }[]): void {
    if (isObj(before) && isObj(after)) {
        const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
        for (const k of keys) {
            diff(before[k], after[k], path ? `${path}.${k}` : k, out);
        }
        return;
    }
    if (JSON.stringify(before) === JSON.stringify(after)) {
        return;
    }
    out.push({ path, kind: before === undefined ? 'added' : after === undefined ? 'removed' : 'changed' });
}

export function classifyChanges(before: Record<string, unknown>, after: Record<string, unknown>): SbxChange[] {
    const raw: { path: string; kind: SbxChange['kind'] }[] = [];
    diff(before, after, '', raw);
    return raw.map(c => {
        const key = c.path.split('.')[0];
        return { ...c, key, impact: impactOf(key) };
    });
}

// One-line summary for the tree view, e.g. "2 need recreate, 1 on next run".
export function summarizeChanges(changes: SbxChange[]): string {
    if (changes.length === 0) {
        return 'no changes since applied';
    }
    const count = (impact: ChangeImpact) => changes.filter(c => c.impact === impact).length;
    const parts: string[] = [];
    if (count('recreate')) {
        parts.push(`${count('recreate')} need recreate`);
    }
    if (count('next-run')) {
        parts.push(`${count('next-run')} on next run`);
    }
    if (count('review')) {
        parts.push(`${count('review')} to review`);
    }
    return parts.join(', ');
}
