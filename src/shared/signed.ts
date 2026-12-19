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
 * What `signed` says, if `key` signed it, else null. It's text with its signature around it, as
 * `gpg --clearsign` makes it.
 */
export async function openSigned(pgp: Pgp, signed: string, key: string): Promise<string | null> {
	try {
		const { data, signatures } = await pgp.verify({
			message: await pgp.readCleartextMessage({ cleartextMessage: signed }),
			verificationKeys: await pgp.readKey({ armoredKey: key }),
			// No clock check: a phone with a wrong date would refuse every signature.
			date: null as unknown as Date
		});
		await Promise.any(signatures.map((s) => s.verified));
		return data;
	} catch {
		return null;
	}
}

/**
 * The text signed by the owner of `key` in `<url>.asc`. The signature is in the same file as the
 * text: two files could be of different releases, and Capacitor's HTTP parses anything served as
 * JSON and writes it anew, which no signature survives.
 */
export async function getSigned(
	fetch: Fetch,
	url: string,
	what: string,
	key: string,
	pgp: () => Promise<Pgp>
): Promise<string> {
	const signed = await getText(fetch, `${url}.asc`, what);
	// A web app's host answers an unknown address with its start page, not with 404.
	if (!signed.startsWith('-----BEGIN PGP SIGNED MESSAGE-----')) throw unavailable(what);
	const text = await openSigned(await pgp(), signed, key);
	if (text === null)
		throw new Error(`T${what.slice(1)} aren’t signed by fr5a, so nothing was installed.`);
	return text;
}
