/**
 * Release this version: build, sign, upload, check (packaging/RELEASE.md).
 * `bun run release --notes "What's new"`; `--dry-run` stops before the upload.
 *
 * Build variables: FR5A_UPDATE_URL, FR5A_UPDATE_PUBKEY, FR5A_SIGNING_KEY (the private key's file),
 * FR5A_RELEASE_TO (`<ssh host>:<folder>`, or a folder here, that FR5A_UPDATE_URL serves), and
 * FR5A_WEB_TO (the same for the web app; unset: no web app).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import * as pgp from 'openpgp';
import { updateKey, updateUrl } from '../build-info';
import { compareVersions } from '../src/shared/extPackage';
import type { Fetch } from '../src/shared/signed';
import { newestRelease, RELEASE_FILE, type ReleaseFile } from '../src/shared/updates';
import { oldFiles, releaseNames, signFor } from './releaseFiles';

const { values: args } = parseArgs({
	options: {
		notes: { type: 'string', default: '' },
		'dry-run': { type: 'boolean', default: false }
	}
});

function fail(message: string): never {
	console.error(`\nNot released: ${message}`);
	process.exit(1);
}
const step = (text: string) => console.log(`\n== ${text}`);
const need = (name: string): string => process.env[name]?.trim() || fail(`set ${name}.`);
const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** A folder the web server serves: here, or over ssh. */
function place(where: string) {
	const [, host, dir] = /^(?:([^/:]+):)?(.+)$/.exec(where)!;
	const run = (script: string, input?: Buffer): string => {
		const line = `cd ${quote(dir)} && ${script}`;
		const [cmd, ...rest] = host ? ['ssh', host, line] : ['sh', '-c', line];
		return execFileSync(cmd, rest, {
			input: input ?? '',
			encoding: 'utf8',
			stdio: ['pipe', 'pipe', 'inherit']
		});
	};
	/** Copy these files of `from` into the folder `to` in there. */
	const put = (from: string, names: string[], to = '.') => {
		const unpack = `cd ${quote(dir)} && tar xf - --no-same-owner -C ${quote(to)}`;
		const send = host ? `ssh ${quote(host)} ${quote(unpack)}` : `(${unpack})`;
		const pack = `tar cf - -C ${quote(from)} -- ${names.map(quote).join(' ')}`;
		execFileSync('bash', ['-o', 'pipefail', '-c', `${pack} | ${send}`], { stdio: 'inherit' });
	};
	return { where, run, put };
}

const get: Fetch = async ({ url, headers }) => {
	const res = await fetch(url, { headers });
	return { status: res.status, headers: {}, body: await res.text() };
};

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
	version: string;
	build: { appId: string };
};
const { version } = pkg;

step(`Checking before releasing ${version}`);
const url = updateUrl() || fail('set FR5A_UPDATE_URL.');
const key = updateKey();
const signingKey = readFileSync(need('FR5A_SIGNING_KEY'), 'utf8');
const to = place(need('FR5A_RELEASE_TO'));
const web = process.env.FR5A_WEB_TO?.trim() ? place(process.env.FR5A_WEB_TO.trim()) : null;
await signFor('test', signingKey, key).catch((err: Error) => fail(err.message));
if (execFileSync('git', ['status', '--porcelain', '-uno'], { encoding: 'utf8' }).trim())
	fail('commit your changes first.');
// Unsigned, the APK wouldn't install over the one people have.
if (!existsSync('android/keystore.properties')) fail('android/keystore.properties is missing.');
const from = { url, key, app: pkg.build.appId };
if (!args['dry-run']) {
	for (const p of web ? [to, web] : [to])
		try {
			p.run('test -w .');
		} catch {
			fail(`can't write to ${p.where}.`);
		}
	const first = !to.run('ls').split('\n').includes(RELEASE_FILE);
	if (!first) {
		const live = await newestRelease(get, from, async () => pgp).catch((err: Error) =>
			fail(`the live list at ${url} doesn't read: ${err.message}`)
		);
		if (compareVersions(version, live.version) <= 0)
			fail(`${live.version} is out already. Raise the version in package.json.`);
	}
}

const script = (name: string) => execFileSync('bun', ['run', name], { stdio: 'inherit' });
step('Building for the computer');
script('dist:linux');
step('Building for Android');
script('apk:release');
if (web) {
	step('Building the web app');
	script('build:web');
}

step('Signing');
const out = resolve('dist/release');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('android/app/build/outputs/apk/release/app-release.apk', `dist/fr5a-${version}.apk`);
const names = releaseNames(readdirSync('dist'), version);
const files: Record<string, ReleaseFile> = {};
for (const [kind, name] of Object.entries(names)) {
	cpSync(join('dist', name), join(out, name));
	const bytes = readFileSync(join(out, name));
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	files[kind] = { name, size: bytes.length, sha256 };
}
const date = new Date().toISOString();
const list = { schema: 1, app: from.app, version, date, notes: args.notes.trim(), files };
const text = JSON.stringify(list, null, '\t') + '\n';
writeFileSync(join(out, RELEASE_FILE), text);
writeFileSync(join(out, `${RELEASE_FILE}.asc`), await signFor(text, signingKey, key));
if (args['dry-run']) {
	console.log(`\nNothing was uploaded. The release is in ${out}`);
	process.exit(0);
}

const sent = Object.values(files);
step(`Uploading to ${to.where}`);
to.run('rm -rf .incoming && mkdir .incoming');
to.put(out, readdirSync(out), '.incoming');
const sums = sent.map((f) => `${f.sha256}  ${f.name}\n`).join('');
to.run('cd .incoming && sha256sum -c --quiet -', Buffer.from(sums));
if (web) {
	step(`Uploading the web app to ${web.where}`);
	// The page and its version last: until then people get the old one, whole.
	const last = ['index.html', 'version.json'];
	web.put(
		'out/web',
		readdirSync('out/web').filter((n) => !last.includes(n))
	);
	web.put('out/web', last);
}
// The list last too, so no app sees a file that isn't there yet.
const move = (name: string) => `mv -f ${quote(`.incoming/${name}`)} ${quote(name)}`;
const order = [...sent.map((f) => f.name), `${RELEASE_FILE}.asc`, RELEASE_FILE];
to.run(`chmod 644 .incoming/* && ${order.map(move).join(' && ')} && rmdir .incoming`);

step(`Checking ${url}`);
const live = await newestRelease(get, from, async () => pgp).catch((err: Error) =>
	fail(`it's uploaded, but ${url} answers: ${err.message}`)
);
if (live.version !== version) fail(`it's uploaded, but ${url} still lists ${live.version}.`);
for (const { name, size } of sent) {
	const res = await fetch(`${url}/${name}`, { method: 'HEAD' });
	if (!res.ok || Number(res.headers.get('content-length')) !== size)
		fail(`it's uploaded, but ${url}/${name} doesn't answer with the file.`);
}
const old = oldFiles(to.run('ls').split('\n').filter(Boolean));
if (old.length) to.run(`rm -f -- ${old.map(quote).join(' ')}`);
console.log(`\nfr5a ${version} is out. Apps see it within the hour, or with Check now.`);
