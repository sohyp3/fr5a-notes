import type { ExtAgentInfo } from '../../../../src/shared/extApi';
import type {
	AgentArchetype,
	AgentBlueprint,
	AgentBlueprintPatch,
	AuraStyle,
	BlueprintSource,
	DeskProp,
	DeskStyle,
	HeadwearStyle,
	MonitorSetup,
	OutfitStyle,
	ScreenStyle
} from './types';

export const AGENT_PROFILE_MARKER = '<!-- fr5a-pixel-hq-agent: 1 -->';

export const OUTFIT_PALETTE = [
	'#151c28',
	'#2d4b8e',
	'#3658a8',
	'#2f8564',
	'#6d50a8',
	'#c94b7c',
	'#b8543d',
	'#1f5c6b',
	'#3a6b5c',
	'#475569',
	'#dfe6ee'
] as const;

export const ACCENT_PALETTE = [
	'#00e676',
	'#22d3ee',
	'#ff4d6d',
	'#58a6ff',
	'#ffd43b',
	'#c084fc',
	'#ff6b9d',
	'#fb923c',
	'#38d9a9'
] as const;

export const SKIN_PALETTE = ['#ffd5b8', '#f2bd94', '#d89b6e', '#b6784d', '#8c5535'] as const;

export const ARCHETYPES: readonly { id: AgentArchetype; label: string; badge: string }[] = [
	{ id: 'security', label: 'Cyber Sec', badge: 'CYBER SEC' },
	{ id: 'coder', label: 'Coder', badge: 'DEV' },
	{ id: 'researcher', label: 'Research', badge: 'RESEARCH' },
	{ id: 'data', label: 'Data / Quant', badge: 'QUANT' },
	{ id: 'designer', label: 'Design', badge: 'DESIGN' },
	{ id: 'writer', label: 'Writer', badge: 'WRITER' },
	{ id: 'ops', label: 'Ops / SRE', badge: 'OPS' },
	{ id: 'lead', label: 'Lead', badge: 'LEAD' },
	{ id: 'science', label: 'Lab / Bio', badge: 'LAB' },
	{ id: 'support', label: 'General', badge: 'AGENT' }
];

export const OUTFIT_STYLES: readonly { id: OutfitStyle; label: string }[] = [
	{ id: 'hoodie', label: 'Hoodie' },
	{ id: 'blazer', label: 'Blazer' },
	{ id: 'vest', label: 'Tech Vest' },
	{ id: 'coat', label: 'Lab Coat' },
	{ id: 'cardigan', label: 'Cardigan' },
	{ id: 'tee', label: 'Tee' }
];

export const HEADWEAR_STYLES: readonly { id: HeadwearStyle; label: string }[] = [
	{ id: 'hood', label: 'Stealth Hood' },
	{ id: 'visor', label: 'Cyber Helmet' },
	{ id: 'headset', label: 'Headset' },
	{ id: 'crown', label: 'Lead Crown' },
	{ id: 'beret', label: 'Beret' },
	{ id: 'beanie', label: 'Beanie' },
	{ id: 'cap', label: 'Cap' },
	{ id: 'spiky', label: 'Spiky' },
	{ id: 'bob', label: 'Bob' },
	{ id: 'bun', label: 'Bun' }
];

export const DESK_STYLES: readonly { id: DeskStyle; label: string }[] = [
	{ id: 'stealth', label: 'Stealth' },
	{ id: 'tech', label: 'Tech' },
	{ id: 'industrial', label: 'Industrial' },
	{ id: 'studio', label: 'Studio' },
	{ id: 'wood', label: 'Wood' },
	{ id: 'lab', label: 'Lab' }
];

export const MONITOR_SETUPS: readonly { id: MonitorSetup; label: string }[] = [
	{ id: 'triple', label: 'Triple' },
	{ id: 'dual', label: 'Dual' },
	{ id: 'ultrawide', label: 'Ultrawide' },
	{ id: 'single', label: 'Single' }
];

export const SCREEN_STYLES: readonly { id: ScreenStyle; label: string }[] = [
	{ id: 'matrix', label: 'Matrix' },
	{ id: 'radar', label: 'Radar' },
	{ id: 'code', label: 'Code IDE' },
	{ id: 'charts', label: 'Charts' },
	{ id: 'telemetry', label: 'Telemetry' },
	{ id: 'globe', label: 'Intel Map' },
	{ id: 'canvas', label: 'RGB Canvas' },
	{ id: 'docs', label: 'Docs' }
];

export const DESK_PROPS: readonly { id: DeskProp; label: string }[] = [
	{ id: 'shield', label: 'Firewall Shield' },
	{ id: 'radar', label: 'Packet Radar' },
	{ id: 'skull', label: 'Red-Team Skull' },
	{ id: 'lock', label: 'Hardware Key' },
	{ id: 'terminal', label: 'Mini Terminal' },
	{ id: 'duck', label: 'Rubber Duck' },
	{ id: 'books', label: 'Dossiers' },
	{ id: 'ticker', label: 'Live Ticker' },
	{ id: 'rack', label: 'Mini Rack' },
	{ id: 'palette', label: 'Color Pad' },
	{ id: 'camera', label: 'Video Rig' },
	{ id: 'notepad', label: 'Notepad' },
	{ id: 'flask', label: 'Lab Flask' },
	{ id: 'trophy', label: 'Trophy Mug' },
	{ id: 'lamp', label: 'Desk Lamp' },
	{ id: 'plant', label: 'Succulent' }
];

export const AURA_STYLES: readonly { id: AuraStyle; label: string }[] = [
	{ id: 'none', label: 'None' },
	{ id: 'matrix', label: 'Matrix' },
	{ id: 'cyber', label: 'Cyber' },
	{ id: 'crimson', label: 'Crimson' },
	{ id: 'emerald', label: 'Emerald' },
	{ id: 'violet', label: 'Violet' },
	{ id: 'warm', label: 'Warm' }
];

const VALID_ARCHETYPES = new Set<string>(ARCHETYPES.map((a) => a.id));
const VALID_OUTFITS = new Set<string>(OUTFIT_STYLES.map((a) => a.id));
const VALID_HEADWEAR = new Set<string>(HEADWEAR_STYLES.map((a) => a.id));
const VALID_DESKS = new Set<string>(DESK_STYLES.map((a) => a.id));
const VALID_MONITORS = new Set<string>(MONITOR_SETUPS.map((a) => a.id));
const VALID_SCREENS = new Set<string>(SCREEN_STYLES.map((a) => a.id));
const VALID_PROPS = new Set<string>(DESK_PROPS.map((a) => a.id));
const VALID_AURAS = new Set<string>(AURA_STYLES.map((a) => a.id));
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const LEGACY_HAIR_MAP: readonly HeadwearStyle[] = [
	'spiky',
	'bob',
	'bun',
	'beanie',
	'cap',
	'headset'
];

export const ARCHETYPE_PRESETS: Record<AgentArchetype, Omit<AgentBlueprint, 'skin'>> = {
	security: {
		archetype: 'security',
		badge: 'CYBER SEC',
		outfit: 'hoodie',
		outfitColor: '#151c28',
		headwear: 'hood',
		visor: true,
		glasses: false,
		accent: '#00e676',
		desk: 'stealth',
		monitors: 'triple',
		screen: 'matrix',
		props: ['shield', 'radar', 'lock'],
		aura: 'matrix',
		idleText: 'Scanning perimeter'
	},
	coder: {
		archetype: 'coder',
		badge: 'DEV',
		outfit: 'hoodie',
		outfitColor: '#3658a8',
		headwear: 'headset',
		visor: false,
		glasses: false,
		accent: '#58a6ff',
		desk: 'tech',
		monitors: 'dual',
		screen: 'code',
		props: ['terminal', 'duck'],
		aura: 'cyber',
		idleText: 'Ready to ship code'
	},
	researcher: {
		archetype: 'researcher',
		badge: 'RESEARCH',
		outfit: 'cardigan',
		outfitColor: '#6d50a8',
		headwear: 'bob',
		visor: false,
		glasses: true,
		accent: '#74c0fc',
		desk: 'wood',
		monitors: 'dual',
		screen: 'globe',
		props: ['books', 'lamp'],
		aura: 'none',
		idleText: 'Cross-checking sources'
	},
	data: {
		archetype: 'data',
		badge: 'QUANT',
		outfit: 'vest',
		outfitColor: '#1f5c6b',
		headwear: 'spiky',
		visor: false,
		glasses: true,
		accent: '#38d9a9',
		desk: 'tech',
		monitors: 'triple',
		screen: 'charts',
		props: ['ticker', 'rack'],
		aura: 'emerald',
		idleText: 'Crunching signals'
	},
	designer: {
		archetype: 'designer',
		badge: 'DESIGN',
		outfit: 'cardigan',
		outfitColor: '#c94b7c',
		headwear: 'beret',
		visor: false,
		glasses: false,
		accent: '#ff6b9d',
		desk: 'studio',
		monitors: 'ultrawide',
		screen: 'canvas',
		props: ['palette', 'plant'],
		aura: 'violet',
		idleText: 'Polishing pixels'
	},
	writer: {
		archetype: 'writer',
		badge: 'WRITER',
		outfit: 'cardigan',
		outfitColor: '#b8543d',
		headwear: 'bun',
		visor: false,
		glasses: true,
		accent: '#ffd43b',
		desk: 'wood',
		monitors: 'single',
		screen: 'docs',
		props: ['notepad', 'lamp'],
		aura: 'warm',
		idleText: 'Drafting copy'
	},
	ops: {
		archetype: 'ops',
		badge: 'OPS',
		outfit: 'vest',
		outfitColor: '#3a6b5c',
		headwear: 'headset',
		visor: false,
		glasses: false,
		accent: '#fb923c',
		desk: 'industrial',
		monitors: 'dual',
		screen: 'telemetry',
		props: ['rack', 'terminal'],
		aura: 'warm',
		idleText: 'Watching telemetry'
	},
	lead: {
		archetype: 'lead',
		badge: 'LEAD',
		outfit: 'blazer',
		outfitColor: '#2d4b8e',
		headwear: 'crown',
		visor: false,
		glasses: true,
		accent: '#ffd43b',
		desk: 'wood',
		monitors: 'ultrawide',
		screen: 'telemetry',
		props: ['trophy', 'plant'],
		aura: 'warm',
		idleText: 'Coordinating team'
	},
	science: {
		archetype: 'science',
		badge: 'LAB',
		outfit: 'coat',
		outfitColor: '#dfe6ee',
		headwear: 'spiky',
		visor: false,
		glasses: true,
		accent: '#38d9a9',
		desk: 'lab',
		monitors: 'dual',
		screen: 'charts',
		props: ['flask', 'books'],
		aura: 'emerald',
		idleText: 'Running experiments'
	},
	support: {
		archetype: 'support',
		badge: 'AGENT',
		outfit: 'tee',
		outfitColor: '#3658a8',
		headwear: 'spiky',
		visor: false,
		glasses: false,
		accent: '#58a6ff',
		desk: 'studio',
		monitors: 'single',
		screen: 'docs',
		props: ['plant', 'lamp'],
		aura: 'none',
		idleText: 'Standing by'
	}
};

export function hashStr(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	return h;
}

const ARCHETYPE_SIGNALS: readonly { archetype: AgentArchetype; re: RegExp; weight: number }[] = [
	{
		archetype: 'security',
		re: /\b(cyber\s*sec|cybersec|cybersecurity|infosec|secops|appsec|netsec|devsecops|pentest|pen[\s-]?test|red[\s-]?team|blue[\s-]?team|purple[\s-]?team|threat|vuln|vulnerabilit|exploit|malware|ransomware|phish|firewall|siem|soc\b|cve|owasp|osint|forensic|intrusion|zero[\s-]?day|ctf\b|burp|nmap|wireshark|metasploit|kali|hardening|audit\s+sec|security|hacker|bug\s*bounty|cryptograph)\w*/g,
		weight: 3.4
	},
	{
		archetype: 'coder',
		re: /\b(code|coder|coding|dev|developer|engineer|software|frontend|backend|fullstack|typescript|javascript|python|rust|golang|svelte|react|api|debug|refactor|compiler|git\b|github|repo|unittest|algorithm|program|script|cli|sdk|build)\w*/g,
		weight: 2.2
	},
	{
		archetype: 'researcher',
		re: /\b(research|scout|intel|investigat|fact[\s-]?check|source|citation|literature|paper|competitor|market\s+study|discovery|web\s+search|browse|summariz|briefing|dossier)\w*/g,
		weight: 2.3
	},
	{
		archetype: 'data',
		re: /\b(data|quant|finance|financial|trading|trader|stock|portfolio|budget|money|ledger|accounting|analytics|metric|forecast|sql|warehouse|ml\b|machine\s+learning|neural|statistics|spreadsheet|csv|pricing|econom)\w*/g,
		weight: 2.5
	},
	{
		archetype: 'designer',
		re: /\b(design|ui\b|ux\b|figma|pixel|art|artist|brand|visual|video|vido|film|reel|tiktok|motion|animation|illustrat|photo|creative|thumbnail|poster|typography|layout|aesthetic)\w*/g,
		weight: 2.5
	},
	{
		archetype: 'writer',
		re: /\b(writ|editor|editorial|copywrit|blog|article|newsletter|essay|story|journal|ghostwrit|social\s+media|tweet|instagram|linkedin|marketing|seo\b|comms|press|script|content|draft|prose|post)\w*/g,
		weight: 2.3
	},
	{
		archetype: 'ops',
		re: /\b(ops\b|devops|sre\b|infra|infrastructure|cloud|docker|k8s|kubernetes|server|deploy|terraform|linux|sysadmin|uptime|monitor|incident|pipeline|ci\/cd|workflow|automati|cron|schedule|inbox|email|calendar|admin)\w*/g,
		weight: 2.3
	},
	{
		archetype: 'lead',
		re: /\b(main|fr5a|chief|boss|lead|ceo|cto|ciso|founder|manager|director|orchestr|coordinator|pm\b|product\s+manager|planner|strategy|roadmap|executive|delegate|hand\s+work)\w*/g,
		weight: 2.4
	},
	{
		archetype: 'science',
		re: /\b(science|scientist|bio|biology|chem|chemistry|lab\b|medical|doctor|health|fitness|nutrition|clinic|pharma|physics|recipe|meal|dinner|cook|chef|kitchen)\w*/g,
		weight: 2.5
	},
	{
		archetype: 'support',
		re: /\b(support|helpdesk|customer|coach|tutor|mentor|teach|legal|law|contract|compliance|hr\b|recruit|sales|crm\b)\w*/g,
		weight: 1.9
	}
];

function scoreText(scores: Record<AgentArchetype, number>, text: string | undefined, mult: number) {
	if (!text) return;
	const lower = text.toLowerCase();
	for (const sig of ARCHETYPE_SIGNALS) {
		sig.re.lastIndex = 0;
		let matches = 0;
		while (sig.re.exec(lower) !== null && matches < 8) matches++;
		if (matches > 0) {
			// Diminishing returns so one repeated word in long instructions doesn't drown out explicit title/job.
			scores[sig.archetype] += sig.weight * mult * (1 + Math.log2(matches));
		}
	}
}

/** Infer a full, role-authentic `AgentBlueprint` from everything known about an agent. */
export function inferBlueprint(info: ExtAgentInfo): AgentBlueprint {
	const scores: Record<AgentArchetype, number> = {
		security: 0,
		coder: 0,
		researcher: 0,
		data: 0,
		designer: 0,
		writer: 0,
		ops: 0,
		lead: 0,
		science: 0,
		support: 0
	};

	// Strongest weight: agent id, title/name, and explicit job description.
	scoreText(scores, `${info.id} ${info.name}`, 4.5);
	scoreText(scores, info.role, 3.5);
	// Instructions (`AGENT.md`) carry huge signal about what the agent actually does.
	scoreText(scores, info.instructions?.slice(0, 6000), 2.0);
	// Connected apps, tools, and company context refine the specialty.
	scoreText(scores, `${info.company ?? ''} ${info.companyAbout ?? ''}`, 1.6);
	if (info.apps?.length) {
		const appsStr = info.apps.join(' ').toLowerCase();
		scoreText(scores, appsStr, 2.2);
		if (/\b(vido|figma|canva|adobe|blender)\b/.test(appsStr)) scores.designer += 5;
		if (/\b(github|gitlab|linear|sentry)\b/.test(appsStr)) scores.coder += 3;
		if (/\b(burp|shodan|virustotal|splunk|wazuh|crowdstrike|snyk|semgrep)\b/.test(appsStr))
			scores.security += 8;
		if (/\b(stripe|plaid|quickbooks|yahoo|bloomberg|binance|alpaca)\b/.test(appsStr))
			scores.data += 5;
	}
	if (info.tools?.length) {
		const toolsStr = info.tools.join(' ').toLowerCase();
		if (/\b(run_task|bash|shell|exec|terminal)\b/.test(toolsStr)) scores.coder += 2.2;
		if (/\b(fetch_url|web_search|exa|tavily|brave)\b/.test(toolsStr)) scores.researcher += 1.4;
		if (/\b(notes_create|notes_propose_edit|write_note|edit_note)\b/.test(toolsStr))
			scores.writer += 0.9;
	}
	if (info.id === 'main') scores.lead += 6;

	// Pick highest-scoring archetype; tie-break cleanly to 'support' when truly generic.
	let best: AgentArchetype = 'support';
	let bestScore = 0;
	for (const a of ARCHETYPES) {
		if (scores[a.id] > bestScore) {
			bestScore = scores[a.id];
			best = a.id;
		}
	}

	const preset = ARCHETYPE_PRESETS[best];
	const h = hashStr(info.id || info.name);
	const skin = SKIN_PALETTE[(h >>> 3) % SKIN_PALETTE.length];
	const combined =
		`${info.id} ${info.name} ${info.role ?? ''} ${info.instructions?.slice(0, 3000) ?? ''} ${(info.apps ?? []).join(' ')}`.toLowerCase();

	const bp: AgentBlueprint = {
		...preset,
		props: [...preset.props],
		skin
	};

	// Sub-flavoring so specialists within the same family look unmistakably distinct!
	if (best === 'security') {
		if (
			/\b(red[\s-]?team|pentest|pen[\s-]?test|exploit|offensive|attack|ctf|bug\s*bounty)\b/.test(
				combined
			)
		) {
			bp.badge = 'RED TEAM';
			bp.accent = '#ff4d6d';
			bp.aura = 'crimson';
			bp.props = ['skull', 'radar', 'terminal'];
			bp.idleText = 'Probing defenses';
		} else if (/\b(blue[\s-]?team|soc\b|siem|defen|incident\s+respon)\b/.test(combined)) {
			bp.badge = 'BLUE TEAM';
			bp.accent = '#22d3ee';
			bp.aura = 'cyber';
			bp.screen = 'radar';
			bp.props = ['shield', 'radar', 'lock'];
			bp.idleText = 'Guarding perimeter';
		} else if (/\b(blockchain|smart\s*contract|solidity|web3|defi)\b/.test(combined)) {
			bp.badge = 'SEC AUDIT';
			bp.accent = '#00e676';
			bp.props = ['lock', 'shield', 'terminal'];
			bp.idleText = 'Auditing contracts';
		}
	} else if (best === 'designer') {
		if (/\b(video|vido|film|reel|tiktok|youtube|motion)\b/.test(combined)) {
			bp.badge = 'VIDEO';
			bp.props = ['camera', 'palette'];
			bp.idleText = 'Cutting next reel';
		}
	} else if (best === 'writer') {
		if (/\b(social|tweet|instagram|tiktok|linkedin|marketing|growth|seo)\b/.test(combined)) {
			bp.badge = 'SOCIAL';
			bp.props = ['camera', 'notepad'];
			bp.accent = '#ff6b9d';
			bp.idleText = 'Planning posts';
		}
	} else if (best === 'data') {
		if (
			/\b(finance|money|budget|trading|stock|ledger|accounting|portfolio|crypto)\b/.test(combined)
		) {
			bp.badge = 'FINANCE';
			bp.props = ['ticker', 'notepad'];
			bp.idleText = 'Tracking markets';
		} else if (/\b(ml\b|machine\s+learning|neural|ai\b|model|train)\b/.test(combined)) {
			bp.badge = 'ML / AI';
			bp.accent = '#c084fc';
			bp.aura = 'violet';
			bp.props = ['rack', 'ticker'];
			bp.idleText = 'Evaluating models';
		}
	} else if (best === 'science') {
		if (/\b(meal|recipe|dinner|cook|chef|kitchen|food)\b/.test(combined)) {
			bp.badge = 'CHEF';
			bp.props = ['notepad', 'plant'];
			bp.screen = 'docs';
			bp.accent = '#fb923c';
			bp.aura = 'warm';
			bp.idleText = 'Planning menu';
		}
	} else if (best === 'lead') {
		if (/\b(planner|week|schedule|todo|goal)\b/.test(combined)) {
			bp.badge = 'PLANNER';
			bp.props = ['notepad', 'trophy'];
			bp.headwear = 'spiky';
			bp.idleText = 'Mapping the week';
		}
	} else if (best === 'coder') {
		// Distinct shirt/headwear nuance per dev so multiple coders don't look like clones.
		const devColors = ['#3658a8', '#2f8564', '#5b4b9e', '#1f5c6b', '#3a4a6b'];
		bp.outfitColor = devColors[h % devColors.length];
		const devHead: HeadwearStyle[] = ['headset', 'beanie', 'cap', 'spiky', 'hood'];
		bp.headwear = devHead[(h >>> 5) % devHead.length];
		bp.glasses = (h & 4) !== 0;
	} else if (best === 'support') {
		const colors = ['#3658a8', '#2f8564', '#6d50a8', '#b8543d', '#1f5c6b'];
		bp.outfitColor = colors[h % colors.length];
		const hair: HeadwearStyle[] = ['spiky', 'bob', 'bun', 'cap', 'beanie'];
		bp.headwear = hair[(h >>> 4) % hair.length];
		bp.glasses = (h & 8) !== 0;
	}

	return bp;
}

/** Validate & normalize a raw JSON object into a safe `AgentBlueprintPatch` (also migrates v1 override keys). */
export function sanitizeBlueprintPatch(raw: unknown): AgentBlueprintPatch {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const obj = raw as Record<string, unknown>;
	const out: AgentBlueprintPatch = {};

	// Support both `archetype` and legacy/friendly `role` alias!
	const rawArch =
		typeof obj.archetype === 'string'
			? obj.archetype
			: typeof obj.role === 'string'
				? obj.role
				: null;
	if (rawArch) {
		const norm = rawArch.trim().toLowerCase();
		if (VALID_ARCHETYPES.has(norm)) {
			out.archetype = norm as AgentArchetype;
		} else if (/^(cyber|cybersec|sec|infosec|pentest|redteam|blueteam|hacker)$/.test(norm)) {
			out.archetype = 'security';
		}
	}

	if (typeof obj.badge === 'string' && obj.badge.trim()) {
		out.badge = obj.badge.trim().toUpperCase().slice(0, 14);
	}
	if (typeof obj.outfit === 'string' && VALID_OUTFITS.has(obj.outfit)) {
		out.outfit = obj.outfit as OutfitStyle;
	}
	// Support both `outfitColor` and legacy `shirt`.
	const rawColor =
		typeof obj.outfitColor === 'string'
			? obj.outfitColor
			: typeof obj.shirt === 'string'
				? obj.shirt
				: null;
	if (rawColor && HEX_COLOR_RE.test(rawColor.trim())) {
		out.outfitColor = rawColor.trim();
	}
	if (typeof obj.headwear === 'string' && VALID_HEADWEAR.has(obj.headwear)) {
		out.headwear = obj.headwear as HeadwearStyle;
	} else if (typeof obj.hair === 'number' && Number.isFinite(obj.hair)) {
		const idx =
			((Math.floor(obj.hair) % LEGACY_HAIR_MAP.length) + LEGACY_HAIR_MAP.length) %
			LEGACY_HAIR_MAP.length;
		out.headwear = LEGACY_HAIR_MAP[idx];
	}
	if (typeof obj.visor === 'boolean') out.visor = obj.visor;
	if (typeof obj.glasses === 'boolean') out.glasses = obj.glasses;
	if (typeof obj.skin === 'string' && HEX_COLOR_RE.test(obj.skin.trim())) {
		out.skin = obj.skin.trim();
	}
	if (typeof obj.accent === 'string' && HEX_COLOR_RE.test(obj.accent.trim())) {
		out.accent = obj.accent.trim();
	}
	if (typeof obj.desk === 'string' && VALID_DESKS.has(obj.desk)) {
		out.desk = obj.desk as DeskStyle;
	}
	if (typeof obj.monitors === 'string' && VALID_MONITORS.has(obj.monitors)) {
		out.monitors = obj.monitors as MonitorSetup;
	}
	if (typeof obj.screen === 'string' && VALID_SCREENS.has(obj.screen)) {
		out.screen = obj.screen as ScreenStyle;
	}
	if (Array.isArray(obj.props)) {
		const cleanProps = obj.props
			.filter((p): p is DeskProp => typeof p === 'string' && VALID_PROPS.has(p))
			.filter((p, i, arr) => arr.indexOf(p) === i)
			.slice(0, 3);
		out.props = cleanProps;
	}
	if (typeof obj.aura === 'string' && VALID_AURAS.has(obj.aura)) {
		out.aura = obj.aura as AuraStyle;
	}
	if (typeof obj.idleText === 'string') {
		const trimmed = obj.idleText.trim().slice(0, 32);
		out.idleText = trimmed || undefined;
	}
	if (Array.isArray(obj.emblem)) {
		const rows = obj.emblem
			.filter((r): r is string => typeof r === 'string')
			.slice(0, 8)
			.map((r) =>
				r
					.slice(0, 8)
					.padEnd(8, '.')
					.replace(/[^.#123456]/g, '.')
			);
		if (rows.length > 0) {
			while (rows.length < 8) rows.push('........');
			out.emblem = rows;
		}
	}

	return out;
}

/** Merge a patch onto a base blueprint. When `patch.archetype` changes, its preset becomes the new base before other patch fields apply. */
export function applyBlueprintPatch(
	base: AgentBlueprint,
	patch?: AgentBlueprintPatch | null
): AgentBlueprint {
	if (!patch) return { ...base, props: [...base.props] };
	let next: AgentBlueprint = { ...base, props: [...base.props] };
	if (patch.archetype && patch.archetype !== base.archetype) {
		const preset = ARCHETYPE_PRESETS[patch.archetype];
		if (preset) {
			next = {
				...preset,
				props: [...preset.props],
				skin: base.skin
			};
		}
	}
	if (patch.badge !== undefined) next.badge = patch.badge;
	if (patch.outfit !== undefined) next.outfit = patch.outfit;
	if (patch.outfitColor !== undefined) next.outfitColor = patch.outfitColor;
	if (patch.headwear !== undefined) next.headwear = patch.headwear;
	if (patch.visor !== undefined) next.visor = patch.visor;
	if (patch.glasses !== undefined) next.glasses = patch.glasses;
	if (patch.skin !== undefined) next.skin = patch.skin;
	if (patch.accent !== undefined) next.accent = patch.accent;
	if (patch.desk !== undefined) next.desk = patch.desk;
	if (patch.monitors !== undefined) next.monitors = patch.monitors;
	if (patch.screen !== undefined) next.screen = patch.screen;
	if (patch.props !== undefined) next.props = [...patch.props];
	if (patch.aura !== undefined) next.aura = patch.aura;
	if (patch.idleText !== undefined) next.idleText = patch.idleText;
	if (patch.emblem !== undefined) next.emblem = [...patch.emblem];
	return next;
}

function tryParseJsonObject(raw: string): AgentBlueprintPatch | null {
	try {
		const parsed = JSON.parse(raw.trim());
		const clean = sanitizeBlueprintPatch(parsed);
		return Object.keys(clean).length > 0 ? clean : null;
	} catch {
		return null;
	}
}

/**
 * Extract an inline visual blueprint written in code inside an agent's `AGENT.md` / `instructions`:
 * Supports either a fenced ```` ```pixel-hq ... ``` ```` JSON block or an HTML comment
 * `<!-- pixel-hq: { ... } -->`.
 */
export function extractInlineBlueprint(text?: string): AgentBlueprintPatch | null {
	if (!text) return null;
	const fenceMatch = /```pixel-hq\s*([\s\S]*?)```/i.exec(text);
	if (fenceMatch) {
		const parsed = tryParseJsonObject(fenceMatch[1]);
		if (parsed) return parsed;
	}
	const commentMatch = /<!--\s*pixel-hq\s*:\s*([\s\S]*?)\s*-->/i.exec(text);
	if (commentMatch) {
		const parsed = tryParseJsonObject(commentMatch[1]);
		if (parsed) return parsed;
	}
	return null;
}

/** Parse a per-agent profile note (`PixelHQ/agents/<id>.md`) written by the user or by an AI agent itself. */
export function parseAgentProfileMarkdown(text: string): AgentBlueprintPatch | null {
	const inline = extractInlineBlueprint(text);
	if (inline) return inline;
	const jsonFence = /```json\s*([\s\S]*?)```/i.exec(text);
	if (jsonFence) return tryParseJsonObject(jsonFence[1]);
	return null;
}

/** Serialize a per-agent visual blueprint note (`PixelHQ/agents/<id>.md`). */
export function serializeAgentProfileMarkdown(
	agentId: string,
	agentName: string,
	patch: AgentBlueprintPatch
): string {
	const clean = sanitizeBlueprintPatch(patch);
	return [
		AGENT_PROFILE_MARKER,
		`# ${agentName || agentId}`,
		'',
		`Custom Pixel HQ look and workstation blueprint for \`${agentId}\`.`,
		'',
		'```pixel-hq',
		JSON.stringify(clean, null, 2),
		'```',
		''
	].join('\n');
}

/** Format a compact single-line HTML comment snippet ready to paste into an agent's `AGENT.md` / instructions. */
export function formatInlineSnippet(patch: AgentBlueprintPatch): string {
	const clean = sanitizeBlueprintPatch(patch);
	return `<!-- pixel-hq: ${JSON.stringify(clean)} -->`;
}

/** Sanitize an agent id into a safe flat filename under `PixelHQ/agents/<slug>.md`. */
export function agentProfileFileName(agentId: string): string {
	const safe = agentId
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48);
	return `${safe || 'agent'}.md`;
}

/**
 * Resolve the final visual blueprint for a real agent, merging in priority order:
 * 1. Automatic inference from name, role, instructions, tools, apps, company
 * 2. Inline `pixel-hq` JSON block inside `agent.instructions` (`AGENT.md`)
 * 3. Per-agent file `PixelHQ/agents/<id>.md` (user or agent self-written!)
 * 4. Manual override in `PixelHQ/company.md`
 */
export function resolveAgentBlueprint(
	info: ExtAgentInfo,
	filePatch?: AgentBlueprintPatch | null,
	overridePatch?: AgentBlueprintPatch | null
): { blueprint: AgentBlueprint; source: BlueprintSource } {
	let bp = inferBlueprint(info);
	let source: BlueprintSource = 'auto';

	const inlinePatch = extractInlineBlueprint(info.instructions);
	if (inlinePatch && Object.keys(inlinePatch).length > 0) {
		bp = applyBlueprintPatch(bp, inlinePatch);
		source = 'instructions';
	}
	if (filePatch && Object.keys(filePatch).length > 0) {
		bp = applyBlueprintPatch(bp, filePatch);
		source = 'file';
	}
	if (overridePatch && Object.keys(overridePatch).length > 0) {
		bp = applyBlueprintPatch(bp, overridePatch);
		source = 'override';
	}
	return { blueprint: bp, source };
}
