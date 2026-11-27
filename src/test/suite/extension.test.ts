import * as assert from 'assert';

import * as vscode from 'vscode';

suite('Extension Test Suite', () => {
	test('discovers the development extension', () => {
		assert.ok(vscode.extensions.getExtension('bjtj.downloadit'));
	});
	test('activates and registers download and output commands', async () => {
		await vscode.extensions.getExtension('bjtj.downloadit')!.activate();
		const commands = await vscode.commands.getCommands();
		assert.ok(commands.includes('downloadit.download'));
		assert.ok(commands.includes('downloadit.showOutputChannel'));
	});
});
