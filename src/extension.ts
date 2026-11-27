import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { downloadToFile, inspectDestination, parseDownloadUrl, publicError } from './download';

export async function activate(context: vscode.ExtensionContext) {
	await context.globalState.update('url', undefined);
	const output = vscode.window.createOutputChannel('Download It');
	const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	let active = 0;
	const updateStatus = () => { status.text = `${active ? '$(loading~spin) ' : ''}Download It: ${active}`; };
	status.command = 'downloadit.showOutputChannel';
	status.tooltip = 'Show Download It output';
	updateStatus();
	status.show();
	context.subscriptions.push(output, status, vscode.commands.registerCommand('downloadit.showOutputChannel', () => output.show()));
	context.subscriptions.push(vscode.commands.registerCommand('downloadit.download', async (resource?: vscode.Uri) => {
		try {
			const url = await vscode.window.showInputBox({
				title: 'Download URL', placeHolder: 'https://', ignoreFocusOut: true,
				validateInput: value => {
					try { parseDownloadUrl(value); return null; }
					catch { return 'Enter an HTTP or HTTPS URL without embedded credentials'; }
				}
			});
			if (!url) { return; }
			const parsed = parseDownloadUrl(url);
			const base = resource?.fsPath ?? vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';
			const destination = await vscode.window.showInputBox({
				title: 'Destination Path',
				value: path.join(base, path.basename(parsed.pathname) || 'download'),
				validateInput: value => value.trim() ? null : 'Destination path is required'
			});
			if (!destination) { return; }
			const dest = path.resolve(destination);
			try { await fs.access(path.dirname(dest)); }
			catch {
				const answer = await vscode.window.showInformationMessage('Destination directory does not exist. Create it?', 'Yes', 'No');
				if (answer !== 'Yes') { return; }
				await fs.mkdir(path.dirname(dest), { recursive: true });
			}
			const expected = await inspectDestination(dest);
			if (expected) {
				const answer = await vscode.window.showWarningMessage('The destination file exists. Overwrite it?', { modal: true }, 'Overwrite');
				if (answer !== 'Overwrite') { return; }
			}
			output.appendLine('Download started');
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification, title: 'Download It', cancellable: true
			}, async (progress, token) => {
				active++;
				updateStatus();
				const controller = new AbortController();
				const subscription = token.onCancellationRequested(() => controller.abort());
				if (token.isCancellationRequested) { controller.abort(); }
				try {
					const bytes = await downloadToFile(url, dest, expected, {
						signal: controller.signal,
						onProgress: size => progress.report({ message: `${Math.floor(size / 1024)} KiB received` })
					});
					output.appendLine(`Download completed (${bytes} bytes)`);
					void vscode.window.showInformationMessage('Download completed');
				} finally { subscription.dispose(); active--; updateStatus(); }
			});
		} catch (error) {
			const message = publicError(error);
			output.appendLine(message);
			void vscode.window.showErrorMessage(message);
		}
	}));
}

export function deactivate() { }
