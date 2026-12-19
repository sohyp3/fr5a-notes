/** diff3 comes without types. */
declare module 'diff3' {
	/** Merge `a` and `b`, two edits of `o`, line by line. */
	export default function diff3(
		a: string[],
		o: string[],
		b: string[]
	): { ok?: string[]; conflict?: { a: string[]; b: string[] } }[];
}
