/**
 * Build a first-party extension under `extensions/<name>/` into `out/ext/<name>.fr5ax`.
 * Usage: `bun run ext <name>` (or `bun scripts/build-ext.ts <name>`).
 */
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { build } from 'vite';
import { detectPolyfills, extBuild } from '../extensions/vite.ext.config';
import { parseExtPackage } from '../src/shared/extPackage';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInsideDir(baseDir: string, targetPath: string): boolean {
	const rel = relative(baseDir, targetPath);
	return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function resolveManifestAgent(
	rawAgent: unknown,
	extDir: string,
	manifestPath: string
): Record<string, unknown> {
	if (!isPlainRecord(rawAgent)) {
		throw new Error(`"agent" in ${manifestPath} must be an object.`);
	}
	const hasDocFile = Object.prototype.hasOwnProperty.call(rawAgent, 'docFile');
	if (!hasDocFile) {
		return rawAgent;
	}
	const hasDoc =
		Object.prototype.hasOwnProperty.call(rawAgent, 'doc') && rawAgent.doc !== undefined;
	if (hasDoc) {
		throw new Error(`"agent" in ${manifestPath} cannot specify both "doc" and "docFile".`);
	}
	const docFile = rawAgent.docFile;
	if (typeof docFile !== 'string' || !docFile.trim()) {
		throw new Error(`"agent.docFile" in ${manifestPath} must be a non-empty string.`);
	}
	const docPath = resolve(extDir, docFile);
	if (!isInsideDir(extDir, docPath)) {
		throw new Error(`"agent.docFile" in ${manifestPath} must stay inside ${extDir}.`);
	}
	if (!existsSync(docPath)) {
		throw new Error(`Agent doc file not found: ${docPath}`);
	}
	const realExtDir = realpathSync(extDir);
	const realDocPath = realpathSync(docPath);
	if (!isInsideDir(realExtDir, realDocPath)) {
		throw new Error(`"agent.docFile" in ${manifestPath} must stay inside ${extDir}.`);
	}
	if (!statSync(realDocPath).isFile()) {
		throw new Error(`Agent doc path is not a file: ${docPath}`);
	}
	const doc = readFileSync(realDocPath, 'utf8');
	const nextAgent: Record<string, unknown> = { doc };
	if (rawAgent.folders !== undefined) nextAgent.folders = rawAgent.folders;
	if (rawAgent.marker !== undefined) nextAgent.marker = rawAgent.marker;
	return nextAgent;
}

function formatKb(bytes: number): string {
	return `${(bytes / 1024).toFixed(1)} KB`;
}

async function main(): Promise<void> {
	const name = process.argv[2];
	if (!name || !/^[a-z][a-z0-9-]{1,39}$/.test(name)) {
		console.error('Usage: bun run ext <name>');
		process.exit(1);
	}

	const extDir = resolve(REPO_ROOT, 'extensions', name);
	const manifestPath = join(extDir, 'manifest.json');
	if (!existsSync(manifestPath)) {
		console.error(`Extension manifest not found: ${manifestPath}`);
		process.exit(1);
	}

	let rawManifest: unknown;
	try {
		rawManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
	} catch (err) {
		console.error(
			`Failed to parse ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`
		);
		process.exit(1);
	}
	if (!isPlainRecord(rawManifest)) {
		console.error(`Manifest must be a JSON object: ${manifestPath}`);
		process.exit(1);
	}

	// `entries` and `alias` are build-only keys; `agent.docFile` is resolved into `agent.doc`.
	const { entries: rawEntries, alias: rawAlias, agent: rawAgent, ...manifest } = rawManifest;
	if (rawAgent !== undefined) {
		manifest.agent = resolveManifestAgent(rawAgent, extDir, manifestPath);
	}
	const alias: Record<string, string> = {};
	if (rawAlias !== undefined) {
		if (!isPlainRecord(rawAlias)) {
			console.error(
				`"alias" in ${manifestPath} must be an object mapping module id to source path.`
			);
			process.exit(1);
		}
		for (const [id, relPath] of Object.entries(rawAlias)) {
			if (typeof relPath !== 'string' || !relPath.trim()) {
				console.error(`Invalid alias path for "${id}" in ${manifestPath}.`);
				process.exit(1);
			}
			alias[id] = resolve(extDir, relPath);
		}
	}
	let entries: Record<string, string>;
	if (rawEntries === undefined) {
		const mainFile = typeof manifest.main === 'string' && manifest.main ? manifest.main : 'main.js';
		entries = { [mainFile]: 'src/main.ts' };
	} else {
		if (!isPlainRecord(rawEntries)) {
			console.error(
				`"entries" in ${manifestPath} must be an object mapping file name to source path.`
			);
			process.exit(1);
		}
		entries = {};
		for (const [fileName, relPath] of Object.entries(rawEntries)) {
			if (typeof relPath !== 'string' || !relPath.trim()) {
				console.error(`Invalid source path for entry "${fileName}" in ${manifestPath}.`);
				process.exit(1);
			}
			entries[fileName] = relPath;
		}
	}

	const tmpDir = mkdtempSync(join(tmpdir(), `fr5a-ext-${name}-`));
	const files: Record<string, string> = {};
	const sizes: { file: string; bytes: number; polyfills: string[] }[] = [];

	try {
		for (const [fileName, relEntry] of Object.entries(entries)) {
			const entryPath = resolve(extDir, relEntry);
			if (!existsSync(entryPath)) {
				throw new Error(`Entry source not found for "${fileName}": ${entryPath}`);
			}
			const outPath = join(tmpDir, fileName);
			await build(extBuild(name, entryPath, outPath, [], alias));
			let code = readFileSync(outPath, 'utf8');
			const polyfills = detectPolyfills(code);
			if (polyfills.length > 0) {
				await build(extBuild(name, entryPath, outPath, polyfills, alias));
				code = readFileSync(outPath, 'utf8');
			}
			files[fileName] = code;
			sizes.push({ file: fileName, bytes: Buffer.byteLength(code, 'utf8'), polyfills });
		}
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}

	const pkg = {
		format: 'fr5a-extension',
		manifest,
		files
	};
	const json = JSON.stringify(pkg);
	const parsed = parseExtPackage(json);
	if (!parsed.ok) {
		throw new Error(`Built package failed validation: ${parsed.error}`);
	}

	const outDir = resolve(REPO_ROOT, 'out', 'ext');
	mkdirSync(outDir, { recursive: true });
	const outFile = join(outDir, `${name}.fr5ax`);
	writeFileSync(outFile, json, 'utf8');

	const totalBytes = Buffer.byteLength(json, 'utf8');
	console.log(`Built out/ext/${name}.fr5ax (${formatKb(totalBytes)})`);
	for (const item of sizes) {
		const extra = item.polyfills.length ? ` [polyfills: ${item.polyfills.join(', ')}]` : '';
		console.log(`  ${item.file}  ${formatKb(item.bytes)}${extra}`);
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
