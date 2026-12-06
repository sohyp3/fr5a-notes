const WORD_SEP_RE = /[^\p{L}\p{N}]+/u;

/**
 * Normalize text for case-, accent-, and Arabic-diacritic-insensitive matching.
 * Uses Unicode NFD decomposition + combining mark removal plus common Arabic
 * letter folding (alef variants, tatweel, alef maksura, teh marbuta).
 */
export function normalizeSearch(text: string): string {
	return text
		.normalize('NFD')
		.replace(/\p{Mn}/gu, '')
		.replace(/\u0640/g, '')
		.replace(/\u0671/g, '\u0627')
		.replace(/\u0649/g, '\u064a')
		.replace(/\u0629/g, '\u0647')
		.toLowerCase()
		.trim()
		.replace(/\s+/g, ' ');
}

function isSubsequence(needle: string, haystack: string): boolean {
	let i = 0;
	for (let j = 0; j < haystack.length && i < needle.length; j++) {
		if (haystack[j] === needle[i]) i++;
	}
	return i === needle.length;
}

function splitWords(normalized: string): string[] {
	return normalized.split(WORD_SEP_RE).filter(Boolean);
}

function matchesWordPrefixes(qWords: readonly string[], words: readonly string[]): boolean {
	if (qWords.length === 0 || words.length === 0) return false;
	let wi = 0;
	for (const qw of qWords) {
		while (wi < words.length && !words[wi].startsWith(qw)) wi++;
		if (wi >= words.length) return false;
		wi++;
	}
	return true;
}

/**
 * Score a normalized query against a normalized label:
 * 0 = exact, 1 = prefix, 2 = word-start / initials, 3 = substring, 4 = subsequence,
 * or -1 when there is no match.
 */
function matchTier(q: string, qTokens: readonly string[], text: string): number {
	if (!text) return -1;
	if (text === q) return 0;
	if (text.startsWith(q)) return 1;

	const words = splitWords(text);
	const spaceTokens = text.split(' ');
	if (
		qTokens.length > 0 &&
		(matchesWordPrefixes(qTokens, words) || matchesWordPrefixes(qTokens, spaceTokens))
	) {
		return 2;
	}

	// Initials match across multiple words (`gs` -> `Grocery Store`).
	if (words.length >= 2 && qTokens.length === 1 && q.length >= 2) {
		let initials = '';
		for (const w of words) initials += w[0];
		if (isSubsequence(q, initials)) return 2;
	}

	if (text.includes(q)) return 3;
	if (isSubsequence(q, text)) return 4;
	return -1;
}

function compareLabels(a: string, b: string): number {
	const base = a.localeCompare(b, undefined, { sensitivity: 'base' });
	if (base !== 0) return base;
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Fuzzy-rank `items` against `query`.
 *
 * Match priority: exact > prefix > word-start / initials > substring > subsequence.
 * Ties break by `boost` (higher first), then alphabetically. An empty query
 * returns all items ordered by `boost`, then alphabetically.
 */
export function rank<T>(
	query: string,
	items: readonly T[],
	label: (item: T) => string,
	boost?: (item: T) => number
): T[] {
	const q = normalizeSearch(query);

	if (!q) {
		const entries = items.map((item) => ({
			item,
			raw: label(item),
			score: boost ? boost(item) : 0
		}));
		entries.sort((a, b) => {
			if (b.score !== a.score) return b.score - a.score;
			return compareLabels(a.raw, b.raw);
		});
		return entries.map((e) => e.item);
	}

	const qTokens = q.split(' ').filter(Boolean);
	const matched: { item: T; raw: string; tier: number; score: number }[] = [];

	for (const item of items) {
		const raw = label(item);
		const text = normalizeSearch(raw);
		const tier = matchTier(q, qTokens, text);
		if (tier === -1) continue;
		matched.push({
			item,
			raw,
			tier,
			score: boost ? boost(item) : 0
		});
	}

	matched.sort((a, b) => {
		if (a.tier !== b.tier) return a.tier - b.tier;
		if (b.score !== a.score) return b.score - a.score;
		return compareLabels(a.raw, b.raw);
	});

	return matched.map((e) => e.item);
}
