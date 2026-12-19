import type { HttpRequest, HttpResponse } from './types';

export type Fetch = (req: HttpRequest) => Promise<HttpResponse>;
export type Pgp = typeof import('openpgp');

/** The text at `url`, always fresh. `what` names it in a message to show ("the updates"). */
export async function getText(
	fetch: Fetch,
	url: string,
	what: string,
	timeoutMs = 15_000
): Promise<string> {
	let res: HttpResponse;
	try {
		res = await fetch({ url, timeoutMs, headers: { 'Cache-Control': 'no-cache' } });
	} catch {
		throw new Error(`Can’t reach ${what}. Check your connection and try again.`);
	}
	if (res.status !== 200) throw unavailable(what);
	return res.body;
}

export const unavailable = (what: string) =>
	new Error(`T${what.slice(1)} aren’t available now. Try again later.`);

/**
 * Whether `signature` (armored, on its own, as `gpg --armor --detach-sign` makes it) is `key`'s
 * over exactly this text.
 */
export async function isSigned(
	pgp: Pgp,
	text: string,
	signature: string,
	key: string
): Promise<boolean> {
	try {
		const { signatures } = await pgp.verify({
			message: await pgp.createMessage({ binary: new TextEncoder().encode(text) }),
			signature: await pgp.readSignature({ armoredSignature: signature }),
			verificationKeys: await pgp.readKey({ armoredKey: key }),
			// No clock check: a phone with a wrong date would refuse every signature.
			date: null as unknown as Date
		});
		await Promise.any(signatures.map((s) => s.verified));
		return true;
	} catch {
		return false;
	}
}

/** The text at `url`, once `<url>.asc` proves that the owner of `key` signed it. */
export async function getSigned(
	fetch: Fetch,
	url: string,
	what: string,
	key: string,
	pgp: () => Promise<Pgp>
): Promise<string> {
	const [text, signature] = await Promise.all([
		getText(fetch, url, what),
		getText(fetch, `${url}.asc`, what)
	]);
	// A web app's host answers an unknown address with its start page, not with 404.
	if (!signature.startsWith('-----BEGIN PGP SIGNATURE-----')) throw unavailable(what);
	if (!(await isSigned(await pgp(), text, signature, key)))
		throw new Error(`T${what.slice(1)} aren’t signed by fr5a, so nothing was installed.`);
	return text;
}
