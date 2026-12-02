/**
 * Open-core leak check: only the files below may mention the private fork's
 * top-level paid-modules folder. Run by `bun run lint`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const allowed = new Set([
	'scripts/no-pro.ts',
	'docs/open-core.md',
	'CLAUDE.md',
	'.gitignore',
	'src/renderer/src/lib/extensions/setup.ts'
]);
const mention = /(^|[^\w-])pro\//;

const files = execFileSync(
	'git',
	['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
	{
		encoding: 'utf8'
	}
)
	.split('\0')
	.filter(Boolean);

const hits: string[] = [];
for (const file of files) {
	if (file.startsWith('pro/')) {
		hits.push(`${file}: tracked file inside pro/`);
		continue;
	}
	if (allowed.has(file) || file.startsWith('plans/')) continue;
	let text: string;
	try {
		text = readFileSync(file, 'utf8');
	} catch {
		continue; // deleted in the working tree
	}
	if (text.includes('\0')) continue; // binary
	text.split('\n').forEach((line, i) => {
		if (mention.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
	});
}

if (hits.length) {
	console.error('Only src/renderer/src/lib/extensions/setup.ts may name the paid-modules folder:');
	for (const hit of hits) console.error('  ' + hit);
	process.exit(1);
}
