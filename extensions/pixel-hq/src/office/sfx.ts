/**
 * Tiny zero-dependency Web Audio retro chiptune sound effects for Pixel HQ.
 * Silently no-ops when muted or when Web Audio is unavailable.
 */
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
	if (typeof window === 'undefined') return null;
	const Ctor =
		window.AudioContext ||
		(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!Ctor) return null;
	try {
		if (!audioCtx) audioCtx = new Ctor();
		if (audioCtx.state === 'suspended') void audioCtx.resume();
		return audioCtx;
	} catch {
		return null;
	}
}

function tone(
	ctx: AudioContext,
	freq: number,
	startOffset: number,
	dur: number,
	type: OscillatorType = 'triangle',
	peak = 0.06
): void {
	const t0 = ctx.currentTime + startOffset;
	const osc = ctx.createOscillator();
	const gain = ctx.createGain();
	osc.type = type;
	osc.frequency.setValueAtTime(freq, t0);
	gain.gain.setValueAtTime(0.0001, t0);
	gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
	gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
	osc.connect(gain);
	gain.connect(ctx.destination);
	osc.start(t0);
	osc.stop(t0 + dur + 0.02);
}

export type OfficeSfx = 'bell' | 'ship' | 'error' | 'purr';

export function playOfficeSfx(kind: OfficeSfx): void {
	const ctx = getCtx();
	if (!ctx) return;
	try {
		if (kind === 'bell') {
			tone(ctx, 880, 0, 0.14, 'sine', 0.07);
			tone(ctx, 1318.5, 0.08, 0.22, 'sine', 0.06);
		} else if (kind === 'ship') {
			tone(ctx, 523.25, 0, 0.11, 'triangle', 0.06);
			tone(ctx, 659.25, 0.09, 0.11, 'triangle', 0.06);
			tone(ctx, 783.99, 0.18, 0.14, 'triangle', 0.065);
			tone(ctx, 1046.5, 0.28, 0.22, 'triangle', 0.07);
		} else if (kind === 'error') {
			tone(ctx, 260, 0, 0.12, 'sawtooth', 0.045);
			tone(ctx, 196, 0.1, 0.18, 'sawtooth', 0.045);
		} else if (kind === 'purr') {
			tone(ctx, 440, 0, 0.07, 'sine', 0.045);
			tone(ctx, 587.33, 0.06, 0.1, 'sine', 0.045);
		}
	} catch {
		/* audio playback blocked */
	}
}
