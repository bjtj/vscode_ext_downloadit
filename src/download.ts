import * as fs from 'node:fs/promises';
import { Stats } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export const MAX_BYTES = 512 * 1024 * 1024;
export const TIMEOUT_MS = 5 * 60 * 1000;
class DownloadError extends Error { }

export function publicError(error: unknown): string {
	return error instanceof DownloadError ? error.message : 'Download failed. Check the destination and connection.';
}

export function parseDownloadUrl(value: string): URL {
	const url = new URL(value);
	if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
		throw new DownloadError('Only HTTP and HTTPS URLs without embedded credentials are supported.');
	}
	return url;
}

export async function inspectDestination(destination: string): Promise<Stats | undefined> {
	try {
		const stat = await fs.lstat(destination);
		if (!stat.isFile() || stat.nlink !== 1) {
			throw new DownloadError('Destination must be a regular file without symbolic or hard links.');
		}
		return stat;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return undefined; }
		throw error;
	}
}

function sameFile(a: Stats, b: Stats): boolean {
	return a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;
}

interface Options {
	signal?: AbortSignal;
	maxBytes?: number;
	timeoutMs?: number;
	onProgress?: (bytes: number) => void;
}

export async function downloadToFile(url: string, destination: string, expected: Stats | undefined, options: Options = {}): Promise<number> {
	parseDownloadUrl(url);
	const controller = new AbortController();
	const abort = () => controller.abort();
	options.signal?.addEventListener('abort', abort, { once: true });
	if (options.signal?.aborted) { abort(); }
	const timer = setTimeout(abort, options.timeoutMs ?? TIMEOUT_MS);
	let temporary: string | undefined;
	let staged: fs.FileHandle | undefined;
	let target: fs.FileHandle | undefined;
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	try {
		// Failed network transfers leave existing destination contents intact.
		temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'downloadit-'));
		staged = await fs.open(path.join(temporary, 'payload'), 'wx+', 0o600);
		const response = await fetch(url, { signal: controller.signal, headers: { 'Accept-Encoding': 'identity' } });
		reader = response.body?.getReader();
		if (!response.ok || !reader) { throw new DownloadError('Download failed: unsuccessful HTTP response.'); }
		const limit = options.maxBytes ?? MAX_BYTES;
		if (Number(response.headers.get('content-length')) > limit) {
			throw new DownloadError('Download exceeds the size limit.');
		}
		let bytes = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) { break; }
			bytes += value.byteLength;
			if (bytes > limit) { throw new DownloadError('Download exceeds the size limit.'); }
			await staged.writeFile(value);
			options.onProgress?.(bytes);
		}
		controller.signal.throwIfAborted();
		if (expected) {
			const current = await inspectDestination(destination);
			if (!current || !sameFile(expected, current)) { throw new DownloadError('Destination changed. Please retry.'); }
			// Never truncate on open. Validate the opened handle, then write through
			// that handle so a subsequent path replacement cannot redirect writes.
			target = await fs.open(destination, 'r+');
			const opened = await target.stat();
			if (!sameFile(expected, opened) || !opened.isFile() || opened.nlink !== 1) {
				throw new DownloadError('Destination changed. Please retry.');
			}
		} else {
			// Atomic exclusive creation also rejects dangling symbolic links.
			target = await fs.open(destination, 'wx', 0o600);
		}
		const buffer = Buffer.alloc(64 * 1024);
		let position = 0;
		while (position < bytes) {
			const { bytesRead } = await staged.read(buffer, 0, Math.min(buffer.length, bytes - position), position);
			if (!bytesRead) { throw new DownloadError('Could not read the downloaded file.'); }
			let written = 0;
			while (written < bytesRead) {
				const result = await target.write(buffer, written, bytesRead - written, position + written);
				if (!result.bytesWritten) { throw new DownloadError('Could not save the downloaded file.'); }
				written += result.bytesWritten;
			}
			position += bytesRead;
		}
		await target.truncate(bytes);
		return bytes;
	} catch (error) {
		if (controller.signal.aborted) { throw new DownloadError('Download cancelled or timed out.'); }
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') { throw new DownloadError('Destination appeared during download. Please retry.'); }
		throw error;
	} finally {
		clearTimeout(timer);
		options.signal?.removeEventListener('abort', abort);
		controller.abort();
		await reader?.cancel().catch(() => undefined);
		try { await target?.close(); }
		finally {
			try { await staged?.close(); }
			finally { if (temporary) { await fs.rm(temporary, { recursive: true, force: true }); } }
		}
	}
}
