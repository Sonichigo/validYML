import * as vscode from 'vscode';
import { validateFile } from './validator';
import { cleanK8sFile, isKubernetesManifest } from './cleaner';
import { createDebouncer } from './debounce';
import { activateSbx, readSbxTarget } from './sbx/sbxView';

let diagnosticCollection: vscode.DiagnosticCollection;

export function activate(context: vscode.ExtensionContext) {
    console.log('ValidYML extension is now active');

    // Create a diagnostic collection for each supported language
    diagnosticCollection = vscode.languages.createDiagnosticCollection('Validyml');
    context.subscriptions.push(diagnosticCollection);

    // Register commands
    let validateCommand = vscode.commands.registerCommand('validyml.validateFile', validateCurrentFile);
    let cleanCommand = vscode.commands.registerCommand('validyml.cleanFile', cleanCurrentFile);
    
    context.subscriptions.push(validateCommand);
    context.subscriptions.push(cleanCommand);

    // Docker Sandboxes env files: tree view, merged view, plan, change tracking
    activateSbx(context);

    // Register event handlers
    if (vscode.workspace.getConfiguration('validyml').get('enableAutoValidation')) {
        const debounce = createDebouncer(300);
        context.subscriptions.push(debounce);
        context.subscriptions.push(vscode.workspace.onDidCloseTextDocument(document => {
            debounce.cancel(document.uri.toString());
        }));
        context.subscriptions.push(
            vscode.workspace.onDidChangeTextDocument(event => {
                if (isSupportedFile(event.document)) {
                    debounce.schedule(event.document.uri.toString(), () => validateDocument(event.document));
                }
            })
        );

        context.subscriptions.push(
            vscode.workspace.onDidOpenTextDocument(document => {
                if (isSupportedFile(document)) {
                    validateDocument(document);
                }
            })
        );
    }
}

function isSupportedFile(document: vscode.TextDocument): boolean {
    return (
        document.languageId === 'yaml' ||
        document.languageId === 'dockercompose' ||
        isMcpConfigFile(document)
    );
}

function isMcpConfigFile(document: vscode.TextDocument): boolean {
    if (document.languageId !== 'json' && document.languageId !== 'jsonc') {
        return false;
    }
    const base = document.fileName.toLowerCase().replace(/\\/g, '/').split('/').pop() ?? '';
    return (
        base === 'mcp.json' ||
        base === '.mcp.json' ||
        base === 'claude_desktop_config.json' ||
        base.endsWith('.mcp.json')
    );
}

// Cleaning rewrites the buffer with YAML.stringify, so only plain YAML files
// qualify. JSON configs (e.g. an MCP config) can contain string apiVersion and
// kind members and must not be converted to YAML.
function isYamlFile(document: vscode.TextDocument): boolean {
    return document.languageId === 'yaml';
}

function isValidatableFile(document: vscode.TextDocument): boolean {
    const fileName = document.fileName.toLowerCase();
    return (
        isMcpConfigFile(document) ||
        document.languageId === 'dockercompose' ||
        (document.languageId === 'yaml' &&
            (fileName.endsWith('.yml') || fileName.endsWith('.yaml')))
    );
}

async function validateCurrentFile() {
    const editor = vscode.window.activeTextEditor;
    if (editor && isValidatableFile(editor.document)) {
        await validateDocument(editor.document);
        vscode.window.showInformationMessage('ValidYML: File validation complete');
    }
}

async function validateDocument(document: vscode.TextDocument) {
    try {
        const issues = await validateFile(document, { sbxTarget: readSbxTarget() });
        
        const diagnostics: vscode.Diagnostic[] = issues.map(issue => {
            const range = new vscode.Range(
                document.positionAt(issue.position.start),
                document.positionAt(issue.position.end)
            );
            
            const diagnostic = new vscode.Diagnostic(
                range,
                issue.message,
                convertSeverity(issue.severity)
            );
            
            diagnostic.source = 'validyml';
            return diagnostic;
        });

        diagnosticCollection.set(document.uri, diagnostics);
    } catch (error) {
        console.error('Error validating document:', error);
    }
}

async function cleanCurrentFile() {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
        try {
            const document = editor.document;
            const text = document.getText();
            if (!isYamlFile(document) || !isKubernetesManifest(text)) {
                vscode.window.showWarningMessage(
                    'ValidYML: Clean Current File only runs on Kubernetes manifests'
                );
                return;
            }
            const cleaned = await cleanK8sFile(text);
            
            editor.edit(editBuilder => {
                const range = new vscode.Range(
                    document.positionAt(0),
                    document.positionAt(text.length)
                );
                editBuilder.replace(range, cleaned);
            });
            
            vscode.window.showInformationMessage('ValidYML: File cleaned successfully');
        } catch (error) {
            vscode.window.showErrorMessage(`ValidYML: Error cleaning file - ${error}`);
        }
    }
}

function convertSeverity(severity: string): vscode.DiagnosticSeverity {
    switch (severity.toLowerCase()) {
        case 'error':
            return vscode.DiagnosticSeverity.Error;
        case 'warning':
            return vscode.DiagnosticSeverity.Warning;
        case 'info':
            return vscode.DiagnosticSeverity.Information;
        default:
            return vscode.DiagnosticSeverity.Hint;
    }
}

export function deactivate() {
    if (diagnosticCollection) {
        diagnosticCollection.clear();
        diagnosticCollection.dispose();
    }
}