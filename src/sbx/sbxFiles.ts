// src/sbx/sbxFiles.ts
// File-level helpers for Docker Sandboxes (SBX) environment files.
// Pure module: no vscode imports.
//
// Docker documents three kinds of file (checked 2026-11-19):
//   sbxenv.yaml          project file, committed in the project root
//   local.sbxenv.yaml    personal override, gitignored, passed explicitly
//   ~/.sbxenv.yaml       user defaults, loaded automatically
// A community workshop also uses `.sbxenv.yaml`, so the dotted name is
// accepted as a project file. `.yml` is accepted leniently.
import * as os from 'os';
import * as path from 'path';

export type SbxRole = 'project' | 'override' | 'user-defaults';

const PROJECT_NAMES = new Set(['sbxenv.yaml', 'sbxenv.yml', '.sbxenv.yaml', '.sbxenv.yml']);
const OVERRIDE_PATTERN = /^.+\.sbxenv\.ya?ml$/;

// Glob for workspace discovery (VS Code findFiles / FileSystemWatcher).
export const SBX_FILE_GLOB = '**/{sbxenv.yaml,sbxenv.yml,.sbxenv.yaml,.sbxenv.yml,*.sbxenv.yaml,*.sbxenv.yml}';

function baseName(fileName: string): string {
    return fileName.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
}

export function isUserDefaultsFile(fileName: string, homeDir: string = os.homedir()): boolean {
    if (!homeDir) {
        return false;
    }
    const normalized = path.resolve(fileName);
    return (
        normalized === path.join(homeDir, '.sbxenv.yaml') ||
        normalized === path.join(homeDir, '.sbxenv.yml')
    );
}

export function isSbxEnvFileName(fileName: string): boolean {
    const base = baseName(fileName);
    return PROJECT_NAMES.has(base) || OVERRIDE_PATTERN.test(base);
}

export function sbxRole(fileName: string, homeDir: string = os.homedir()): SbxRole {
    if (isUserDefaultsFile(fileName, homeDir)) {
        return 'user-defaults';
    }
    return PROJECT_NAMES.has(baseName(fileName)) ? 'project' : 'override';
}

// Shape detection catches renamed files: an SBX env file is a mapping that
// declares both `schemaVersion` and `agent`.
export function looksLikeSbxEnv(config: Record<string, unknown>): boolean {
    return config.schemaVersion !== undefined && config.agent !== undefined;
}

// Docker derives the sandbox name as `<agent>-<workspace-basename>` when
// `name` is not set. Without a workspace there is no basename to use.
export function sbxDisplayName(config: Record<string, unknown>, fileName: string): string {
    if (typeof config.name === 'string' && config.name.length > 0) {
        return config.name;
    }
    const agent = typeof config.agent === 'string' ? config.agent : undefined;
    const workspace = workspacePath(config.workspace);
    if (agent && workspace !== undefined) {
        const resolved = path.resolve(path.dirname(fileName), workspace);
        return `${agent}-${path.basename(resolved)}`;
    }
    return agent ? `${agent} (no workspace)` : path.basename(fileName);
}

export function workspacePath(workspace: unknown): string | undefined {
    if (typeof workspace === 'string') {
        return workspace;
    }
    if (typeof workspace === 'object' && workspace !== null && !Array.isArray(workspace)) {
        const p = (workspace as Record<string, unknown>).path;
        return typeof p === 'string' ? p : undefined;
    }
    return undefined;
}
