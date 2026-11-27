import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { gzipSync } from 'node:zlib';
import { downloadToFile, inspectDestination, parseDownloadUrl, publicError } from '../download';

async function fixture(run: (directory: string, url: string) => Promise<void>, handler?: http.RequestListener) {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'downloadit-test-'));
	const server = http.createServer(handler ?? ((_req, res) => res.end('downloaded')));
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	const address = server.address() as import('node:net').AddressInfo;
	try { await run(directory, `http://127.0.0.1:${address.port}/file?token=secret`); }
	finally {
		server.closeAllConnections();
		await new Promise<void>(resolve => server.close(() => resolve()));
		await fs.rm(directory, { recursive: true, force: true });
	}
}

test('downloads bytes and safely overwrites the approved file, including truncation', async () => {
	await fixture(async (dir, url) => {
		const dest = path.join(dir, 'file');
		assert.equal(await downloadToFile(url, dest, undefined), 10);
		assert.equal(await fs.readFile(dest, 'utf8'), 'downloaded');
		await fs.writeFile(dest, 'previous contents longer than response');
		await downloadToFile(url, dest, await inspectDestination(dest));
		assert.equal(await fs.readFile(dest, 'utf8'), 'downloaded');
	});
});

test('rejects a file created after the existence check without overwriting', async () => {
	await fixture(async (dir, url) => {
		const dest = path.join(dir, 'file');
		assert.equal(await inspectDestination(dest), undefined);
		await fs.writeFile(dest, 'keep');
		await assert.rejects(downloadToFile(url, dest, undefined), /appeared/);
		assert.equal(await fs.readFile(dest, 'utf8'), 'keep');
	});
});

test('rejects replacement of an approved destination', async () => {
	await fixture(async (dir, url) => {
		const dest = path.join(dir, 'file');
		await fs.writeFile(dest, 'old');
		const expected = await inspectDestination(dest);
		await fs.rename(dest, path.join(dir, 'original'));
		await fs.writeFile(dest, 'replacement');
		await assert.rejects(downloadToFile(url, dest, expected), /changed/);
		assert.equal(await fs.readFile(dest, 'utf8'), 'replacement');
	});
});

test('rejects hard links and directories as overwrite targets', async () => {
	await fixture(async (dir) => {
		const dest = path.join(dir, 'file');
		await fs.writeFile(dest, 'keep');
		await fs.link(dest, path.join(dir, 'alias'));
		await assert.rejects(inspectDestination(dest), /regular file/);
		await assert.rejects(inspectDestination(dir), /regular file/);
	});
});

for (const mode of ['length', 'chunked', 'compressed']) {
	test(`enforces actual byte limit: ${mode}, preserving existing file`, async () => {
		await fixture(async (dir, url) => {
			const dest = path.join(dir, 'file');
			await fs.writeFile(dest, 'keep');
			await assert.rejects(downloadToFile(url, dest, await inspectDestination(dest), { maxBytes: 64 }), /size limit/);
			assert.equal(await fs.readFile(dest, 'utf8'), 'keep');
		}, (_req, res) => {
			if (mode === 'compressed') {
				const data = gzipSync(Buffer.alloc(1024));
				res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Length': data.length });
				res.end(data);
			} else if (mode === 'chunked') {
				res.writeHead(200, { 'Transfer-Encoding': 'chunked' });
				res.write(Buffer.alloc(32)); res.end(Buffer.alloc(128));
			} else { res.end(Buffer.alloc(128)); }
		});
	});
}

test('times out stalled response bodies without creating a destination', async () => {
	await fixture(async (dir, url) => {
		const dest = path.join(dir, 'file');
		await assert.rejects(downloadToFile(url, dest, undefined, { timeoutMs: 100 }), /timed out/);
		assert.equal(await inspectDestination(dest), undefined);
	}, (_req, res) => { res.writeHead(200); res.write('partial'); });
});

test('supports explicit cancellation', async () => {
	await fixture(async (dir, url) => {
		const controller = new AbortController();
		const operation = downloadToFile(url, path.join(dir, 'file'), undefined, {
			signal: controller.signal, onProgress: () => controller.abort()
		});
		await assert.rejects(operation, /cancelled/);
	}, (_req, res) => { res.writeHead(200); res.write('partial'); });
});

test('does not surface server-controlled errors or URL credentials', async () => {
	assert.throws(() => parseDownloadUrl('https://user:secret@example.com/'));
	assert.throws(() => parseDownloadUrl('file:///secret'));
	assert.equal(publicError(new Error('https://host/?token=secret')), 'Download failed. Check the destination and connection.');
	await fixture(async (dir, url) => {
		await assert.rejects(downloadToFile(url, path.join(dir, 'file'), undefined), error => {
			assert.match(publicError(error), /HTTP response/);
			assert.doesNotMatch(publicError(error), /secret/);
			return true;
		});
	}, (_req, res) => { res.writeHead(403, 'secret'); res.end(); });
});

test('detects a replacement between path validation and opening the file', async t => {
	await fixture(async (dir, url) => {
		const dest = path.join(dir, 'file');
		const victim = path.join(dir, 'victim');
		await fs.writeFile(dest, 'approved');
		await fs.writeFile(victim, 'keep secret');
		const expected = await inspectDestination(dest);
		const nativeFs = require('node:fs/promises') as typeof fs;
		const originalOpen = nativeFs.open;
		t.mock.method(nativeFs, 'open', async (...args: Parameters<typeof fs.open>) => {
			if (args[0] === dest && args[1] === 'r+') {
				await fs.rename(dest, path.join(dir, 'original'));
				await fs.link(victim, dest);
			}
			return originalOpen(...args);
		});
		await assert.rejects(downloadToFile(url, dest, expected), /changed/);
		assert.equal(await fs.readFile(victim, 'utf8'), 'keep secret');
		assert.equal(await fs.readFile(path.join(dir, 'original'), 'utf8'), 'approved');
	});
});
