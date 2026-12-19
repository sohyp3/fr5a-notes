import diff3 from 'diff3';
import type { MergeDriverCallback } from 'isomorphic-git';

const LINES = /^.*(\r?\n|$)/gm;
const linesOf = (text: string): string[] => text.match(LINES) ?? [];

/** The lines of both, each once. */
function union(ours: string[], theirs: string[]): string[] {
	const whole = (lines: string[]) =>
		lines.filter(Boolean).map((line) => (line.endsWith('\n') ? line : `${line}\n`));
	const mine = whole(ours);
	return [...mine, ...whole(theirs).filter((line) => !mine.includes(line))];
}

/**
 * How two edits of one file become one: as isomorphic-git does it (it doesn't export its own
 * driver), except that a `.gitignore` keeps the lines of both. Nobody should have to settle one.
 */
export const mergeDriver: MergeDriverCallback = ({ branches, contents, path }) => {
	const [base, ours, theirs] = contents.map(linesOf);
	let mergedText = '';
	let cleanMerge = true;
	for (const { ok, conflict } of diff3(ours, base, theirs)) {
		if (ok) mergedText += ok.join('');
		if (!conflict) continue;
		const { a, b } = conflict;
		if (path === '.gitignore') mergedText += union(a, b).join('');
		else {
			cleanMerge = false;
			mergedText += `<<<<<<< ${branches[1]}\n${a.join('')}=======\n${b.join('')}>>>>>>> ${branches[2]}\n`;
		}
	}
	return { cleanMerge, mergedText };
};
