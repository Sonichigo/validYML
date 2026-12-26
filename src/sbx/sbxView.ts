// src/sbx/sbxView.ts
// "SBX Environments" tree view and commands for Docker Sandboxes env files.
//
// Safety: validYML only parses these files. It never runs lifecycle commands,
// resolves secrets, or calls `sbx env run/create/rm`. The one external call is
// `sbx env plan`, which the user starts explicitly, only in a trusted
// workspace, and with a confirmation when the file declares host commands.
import { execFile } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import * as yaml from 'yaml';
import { ValidationIssue } from '../common';
import { validateContent } from '../validator';
import { classifyChanges, SbxChange, summarizeChanges } from './sbxChanges';
import { SBX_FILE_GLOB, sbxDisplayName, sbxRole, SbxRole } from './sbxFiles';
import { mergeSbxLayers, renderMerge, SbxLayer } from './sbxMerge';
import { SbxTarget } from './sbxValidator';

const SNAPSHOT_PREFIX = 'validyml.sbx.applied:';
const ROLE_ORDER: Record<SbxRole, number> = { 'user-defaults': 0, project: 1, override: 2 };
const ROLE_LABEL: Record<SbxRole, string> = { 'user-defaults': 'user defaults', project: 'project', override: 'override' };

export function readSbxTarget(): SbxTarget {
    const value = vscode.workspace.getConfiguration('validyml').get('sbx.target');
    return value === 'cloud' || value === 'both' ? value : 'local';
}

class FileNode {
    constructor(
        readonly uri: vscode.Uri,
        readonly role: SbxRole,
        readonly name: string,
        readonly agent: string | undefined,
        readonly config: Record<string, unknown> | undefined,
        readonly issues: ValidationIssue[],
        readonly text: string,
        readonly changes: SbxChange[] | undefined
    ) {}
}

class FindingNode {
    constructor(readonly uri: vscode.Uri, readonly issue: ValidationIssue, readonly text: string) {}
}

class InfoNode {
    constructor(readonly label: string, readonly icon: string, readonly tooltip?: string) {}
}

type SbxNode = FileNode | FindingNode | InfoNode;

function parseFirst(text: string): Record<string, unknown> | undefined {
    try {
        const doc = yaml.parseAllDocuments(text)[0];
        if (!doc || doc.errors.length > 0) {
            return undefined;
        }
        const value: unknown = doc.toJSON();
        return typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : undefined;
    } catch {
        return undefined;
    }
}

function severityIcon(severity: string): vscode.ThemeIcon {
    switch (severity) {
        case 'error':
            return new vscode.ThemeIcon('error', new vscode.ThemeColor('problemsErrorIcon.foreground'));
        case 'warning':
            return new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
        default:
            return new vscode.ThemeIcon('info', new vscode.ThemeColor('problemsInfoIcon.foreground'));
    }
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

export class SbxEnvironmentsProvider implements vscode.TreeDataProvider<SbxNode> {
    private readonly emitter = new vscode.EventEmitter<SbxNode | undefined>();
    readonly onDidChangeTreeData = this.emitter.event;
    private files: FileNode[] = [];

    constructor(private readonly state: vscode.Memento) {}

    get fileNodes(): readonly FileNode[] {
        return this.files;
    }

    async refresh(): Promise<void> {
        const uris = await vscode.workspace.findFiles(SBX_FILE_GLOB, '**/node_modules/**', 200);
        if (vscode.workspace.getConfiguration('validyml').get('sbx.includeUserDefaults') === true) {
            const home = vscode.Uri.file(path.join(os.homedir(), '.sbxenv.yaml'));
            try {
                await vscode.workspace.fs.stat(home);
                uris.push(home);
            } catch {
                // no user defaults file
            }
        }
        const target = readSbxTarget();
        const nodes: FileNode[] = [];
        for (const uri of uris) {
            nodes.push(await this.load(uri, target));
        }
        nodes.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.uri.fsPath.localeCompare(b.uri.fsPath));
        this.files = nodes;
        await vscode.commands.executeCommand('setContext', 'validyml.sbx.hasFiles', nodes.length > 0);
        this.emitter.fire(undefined);
    }

    private async load(uri: vscode.Uri, target: SbxTarget): Promise<FileNode> {
        const open = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
        const text = open ? open.getText() : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
        const config = parseFirst(text);
        const issues = validateContent(text, uri.fsPath, { sbxTarget: target })
            .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3));
        const snapshot = this.state.get<Record<string, unknown>>(SNAPSHOT_PREFIX + uri.toString());
        const changes = snapshot && config ? classifyChanges(snapshot, config) : undefined;
        return new FileNode(
            uri,
            sbxRole(uri.fsPath),
            config ? sbxDisplayName(config, uri.fsPath) : path.basename(uri.fsPath),
            config && typeof config.agent === 'string' ? config.agent : undefined,
            config,
            issues,
            text,
            changes
        );
    }

    getTreeItem(node: SbxNode): vscode.TreeItem {
        if (node instanceof FileNode) {
            const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
            const errors = node.issues.filter(i => i.severity === 'error').length;
            const warnings = node.issues.filter(i => i.severity === 'warning').length;
            item.description = [ROLE_LABEL[node.role], node.agent, `${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`]
                .filter(Boolean)
                .join(' · ');
            item.tooltip = node.uri.fsPath;
            item.resourceUri = node.uri;
            item.iconPath = new vscode.ThemeIcon(errors > 0 ? 'error' : 'vm');
            item.contextValue = 'sbxFile';
            item.command = { command: 'vscode.open', title: 'Open', arguments: [node.uri] };
            return item;
        }
        if (node instanceof FindingNode) {
            const item = new vscode.TreeItem(node.issue.message, vscode.TreeItemCollapsibleState.None);
            item.iconPath = severityIcon(node.issue.severity);
            item.tooltip = node.issue.message;
            item.command = {
                command: 'validyml.sbx.openFinding',
                title: 'Go to finding',
                arguments: [node.uri, node.issue.position.start, node.issue.position.end]
            };
            return item;
        }
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.tooltip = node.tooltip;
        return item;
    }

    getChildren(node?: SbxNode): SbxNode[] {
        if (!node) {
            return this.files;
        }
        if (!(node instanceof FileNode)) {
            return [];
        }
        const children: SbxNode[] = [];
        if (node.changes) {
            children.push(new InfoNode(
                summarizeChanges(node.changes),
                'history',
                node.changes.map(c => `${c.kind} ${c.path} (${c.impact})`).join('\n') || 'Matches the snapshot taken when marked as applied'
            ));
        } else {
            children.push(new InfoNode('not marked as applied', 'circle-outline', 'Run "Mark as Applied" after `sbx env run` to track later changes'));
        }
        if (node.issues.length === 0) {
            children.push(new InfoNode('No findings', 'check'));
        }
        children.push(...node.issues.map(i => new FindingNode(node.uri, i, node.text)));
        return children;
    }
}

function nodeOrActive(provider: SbxEnvironmentsProvider, arg: unknown): FileNode | undefined {
    if (arg instanceof FileNode) {
        return arg;
    }
    const active = vscode.window.activeTextEditor?.document.uri.toString();
    return provider.fileNodes.find(f => f.uri.toString() === active);
}

async function showMerged(provider: SbxEnvironmentsProvider, arg: unknown): Promise<void> {
    const selected = nodeOrActive(provider, arg);
    const dir = selected ? path.dirname(selected.uri.fsPath) : undefined;
    const candidates = provider.fileNodes.filter(f =>
        f.config && (f.role === 'user-defaults' || dir === undefined || path.dirname(f.uri.fsPath) === dir));
    if (candidates.length === 0) {
        vscode.window.showInformationMessage('ValidYML: no valid SBX env files to merge');
        return;
    }
    const picks = await vscode.window.showQuickPick(
        candidates.map(f => ({ label: path.basename(f.uri.fsPath), description: ROLE_LABEL[f.role], picked: true, node: f })),
        { canPickMany: true, title: 'Files to layer (applied in this order; later files win)' }
    );
    if (!picks || picks.length === 0) {
        return;
    }
    const layers: SbxLayer[] = picks.map(p => ({ file: vscode.workspace.asRelativePath(p.node.uri), config: p.node.config! }));
    const doc = await vscode.workspace.openTextDocument({ language: 'yaml', content: renderMerge(layers, mergeSbxLayers(layers)) });
    await vscode.window.showTextDocument(doc, { preview: true });
}

async function runPlan(provider: SbxEnvironmentsProvider, output: vscode.OutputChannel, arg: unknown): Promise<void> {
    const node = nodeOrActive(provider, arg);
    if (!node) {
        vscode.window.showWarningMessage('ValidYML: open an SBX env file or pick one in the SBX Environments view');
        return;
    }
    if (!vscode.workspace.isTrusted) {
        vscode.window.showWarningMessage('ValidYML: `sbx env plan` only runs in a trusted workspace');
        return;
    }
    if (node.issues.some(i => i.message.startsWith('[SBX012]'))) {
        const answer = await vscode.window.showWarningMessage(
            'This file declares commands that run on your machine. ValidYML will run Docker\'s `sbx env plan` (read-only preview), but cannot verify what sbx does while planning. Continue?',
            { modal: true },
            'Run plan'
        );
        if (answer !== 'Run plan') {
            return;
        }
    }
    output.clear();
    output.show(true);
    output.appendLine(`$ sbx env plan --no-input ${node.uri.fsPath}`);
    await new Promise<void>(resolve => {
        execFile(
            'sbx',
            ['env', 'plan', '--no-input', node.uri.fsPath],
            { cwd: path.dirname(node.uri.fsPath), timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
            (error, stdout, stderr) => {
                if (stdout) {
                    output.append(stdout);
                }
                if (stderr) {
                    output.append(stderr);
                }
                if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
                    output.appendLine('sbx was not found on PATH. Install Docker Sandboxes to preview plans.');
                } else if (error) {
                    output.appendLine(`sbx env plan failed: ${error.message}`);
                }
                resolve();
            }
        );
    });
}

async function markApplied(provider: SbxEnvironmentsProvider, state: vscode.Memento, arg: unknown): Promise<void> {
    const node = nodeOrActive(provider, arg);
    if (!node?.config) {
        vscode.window.showWarningMessage('ValidYML: pick an SBX env file that parses cleanly');
        return;
    }
    await state.update(SNAPSHOT_PREFIX + node.uri.toString(), node.config);
    await provider.refresh();
    vscode.window.showInformationMessage(`ValidYML: '${node.name}' marked as applied; later edits will be tracked`);
}

export function activateSbx(context: vscode.ExtensionContext): void {
    const provider = new SbxEnvironmentsProvider(context.workspaceState);
    const output = vscode.window.createOutputChannel('validYML: sbx env plan');
    context.subscriptions.push(output);
    context.subscriptions.push(vscode.window.registerTreeDataProvider('validymlSbxEnvironments', provider));

    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
        if (timer !== undefined) {
            clearTimeout(timer);
        }
        timer = setTimeout(() => {
            timer = undefined;
            provider.refresh().catch(err => console.error('ValidYML: SBX refresh failed', err));
        }, 300);
    };
    context.subscriptions.push({ dispose: () => timer !== undefined && clearTimeout(timer) });

    const watcher = vscode.workspace.createFileSystemWatcher(SBX_FILE_GLOB);
    context.subscriptions.push(watcher, watcher.onDidCreate(scheduleRefresh), watcher.onDidChange(scheduleRefresh), watcher.onDidDelete(scheduleRefresh));
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(scheduleRefresh));
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('validyml.sbx')) {
            scheduleRefresh();
        }
    }));

    context.subscriptions.push(
        vscode.commands.registerCommand('validyml.sbx.refresh', () => provider.refresh()),
        vscode.commands.registerCommand('validyml.sbx.openFinding', async (uri: vscode.Uri, start: number, end: number) => {
            const doc = await vscode.workspace.openTextDocument(uri);
            const range = new vscode.Range(doc.positionAt(start), doc.positionAt(end));
            await vscode.window.showTextDocument(doc, { selection: range });
        }),
        vscode.commands.registerCommand('validyml.sbx.showMerged', (arg?: unknown) => showMerged(provider, arg)),
        vscode.commands.registerCommand('validyml.sbx.runPlan', (arg?: unknown) => runPlan(provider, output, arg)),
        vscode.commands.registerCommand('validyml.sbx.markApplied', (arg?: unknown) => markApplied(provider, context.workspaceState, arg))
    );

    scheduleRefresh();
}
