import { describe, expect, it } from 'vitest';
import {
	ForgeEngine,
	defaultSave,
	levelFromXp,
	parseForgeMarkdown,
	parseNoteCheckboxes,
	rarityForAnvilScore,
	serializeForgeMarkdown,
	toggleMarkdownCheckbox
} from './engine';

describe('Focus Forge engine', () => {
	it('parses and toggles Markdown checkboxes, skips code fences, and survives line shifts', () => {
		const md = [
			'# Today',
			'- [ ] Ship extension side tabs',
			'- [x] Fix overlay gap',
			'```md',
			'- [ ] Ignore fenced example',
			'```',
			'  * [ ] Polish pixel art'
		].join('\n');

		const tasks = parseNoteCheckboxes('today.md', 'Today', md);
		expect(tasks).toHaveLength(3);
		expect(tasks[0]).toMatchObject({ text: 'Ship extension side tabs', done: false, lineIndex: 1 });
		expect(tasks[1]).toMatchObject({ text: 'Fix overlay gap', done: true, lineIndex: 2 });
		expect(tasks[2]).toMatchObject({ text: 'Polish pixel art', done: false, lineIndex: 6 });

		const toggled = toggleMarkdownCheckbox(md, 1, true, 'Ship extension side tabs')!;
		expect(toggled).toContain('- [x] Ship extension side tabs');
		expect(toggled).toContain('- [ ] Ignore fenced example');

		// Inserting lines above shifts indices; passing expectedText still toggles the right item.
		const shifted = `\n\n${md}`;
		const shiftedToggle = toggleMarkdownCheckbox(shifted, 1, true, 'Ship extension side tabs')!;
		expect(shiftedToggle).toContain('- [x] Ship extension side tabs');
		expect(shiftedToggle).toContain('- [ ] Ignore fenced example');
	});

	it('battles bosses via wall-clock advance, deals task crits, and prevents check/uncheck farming', () => {
		const engine = new ForgeEngine();
		const startHp = engine.boss.hp;
		const startSparks = engine.save.sparks;

		engine.startSprint(60, '1m Test');
		expect(engine.sprint.active).toBe(true);
		expect(engine.save.streakDays).toBe(1);

		// Advancing 15 wall-clock seconds deals 5 DPS ticks even if hidden in background.
		const tickRes = engine.advanceSprintSeconds(15);
		expect(tickRes.changed).toBe(true);
		expect(engine.sprint.remainingSec).toBe(45);
		expect(engine.boss.hp).toBeLessThan(startHp);

		// Completing a quest crits the boss & increments combo.
		const res = engine.rewardTaskCompleted('Write unit tests', true);
		expect(res.dmg).toBeGreaterThan(20);
		expect(engine.sprint.combo).toBe(1);
		expect(engine.save.sparks).toBeGreaterThan(startSparks);

		// Custom quest only rewards once (toggling off & back on does not farm XP/Sparks).
		const q = engine.addCustomQuest('One-time quest')!;
		const xpBefore = engine.save.xp;
		expect(engine.toggleCustomQuest(q.id).rewarded).toBe(true);
		const xpAfterFirst = engine.save.xp;
		expect(xpAfterFirst).toBeGreaterThan(xpBefore);
		expect(engine.toggleCustomQuest(q.id).done).toBe(false);
		expect(engine.toggleCustomQuest(q.id).rewarded).toBe(false);
		expect(engine.save.xp).toBe(xpAfterFirst);

		// Finishing remaining wall-clock time auto-completes the sprint with full bonus & Ore.
		const oreBefore = engine.save.ore;
		const endRes = engine.advanceSprintSeconds(45);
		expect(endRes.completed).not.toBeNull();
		expect(engine.sprint.active).toBe(false);
		expect(engine.save.sprintsCompleted).toBe(1);
		expect(engine.save.ore).toBeGreaterThanOrEqual(oreBefore + 1);
	});

	it('forges rarity-scaled relics, upgrades lower rarities, and unlocks camp upgrades', () => {
		const engine = new ForgeEngine();
		const baseDps = engine.focusDps();
		expect(engine.startAnvil()).toBe(true);

		for (let i = 0; i < 3; i++) {
			engine.anvil.cursor = (engine.anvil.zoneStart + engine.anvil.zoneEnd) / 2;
			const out = engine.strikeAnvil()!;
			expect(out.quality).toBe('perfect');
			if (i === 2) {
				expect(out.forged?.rarity).toBe('legendary');
			}
		}
		expect(engine.anvil.active).toBe(false);
		expect(engine.save.relics).toHaveLength(1);

		// Higher rarity multiplies relic power (2x for legendary vs 1x for common).
		engine.save.relics = [
			{
				id: 'r-common',
				templateId: 'mech-keycap',
				name: 'Mechanical Keycap',
				perk: '+2 Focus DPS',
				rarity: 'common',
				forgedAt: 1
			}
		];
		const commonDps = engine.focusDps();
		expect(commonDps).toBe(baseDps + 2);

		engine.save.relics[0].rarity = 'legendary';
		expect(engine.focusDps()).toBe(baseDps + 4);

		// Camp upgrade purchase deducts sparks and records unlock.
		engine.save.sparks = 100;
		expect(engine.buyUpgrade('cat')).toBe(true);
		expect(engine.hasUpgrade('cat')).toBe(true);
		expect(engine.save.sparks).toBe(65);
		expect(engine.buyUpgrade('cat')).toBe(false);
	});

	it('computes hero levels, anvil rarity tiers, and round-trips chronicle Markdown including bossHp cleanly', () => {
		expect(levelFromXp(0)).toEqual({ level: 1, into: 0, needed: 80 });
		expect(levelFromXp(95)).toEqual({ level: 2, into: 15, needed: 125 });
		expect(rarityForAnvilScore(0)).toBe('common');
		expect(rarityForAnvilScore(150)).toBe('rare');
		expect(rarityForAnvilScore(220)).toBe('epic');
		expect(rarityForAnvilScore(285)).toBe('legendary');

		const save = defaultSave();
		save.xp = 240;
		save.sparks = 88;
		save.ore = 3;
		save.streakDays = 4;
		save.upgrades = ['campfire', 'cat'];
		save.bossesDefeated = 2;
		save.bossHp = 77;

		const md = serializeForgeMarkdown(save);
		const parsed = parseForgeMarkdown(md);
		expect(parsed.xp).toBe(240);
		expect(parsed.sparks).toBe(88);
		expect(parsed.ore).toBe(3);
		expect(parsed.streakDays).toBe(4);
		expect(parsed.upgrades).toEqual(['campfire', 'cat']);
		expect(parsed.bossesDefeated).toBe(2);
		expect(parsed.bossHp).toBe(77);

		const restored = new ForgeEngine(parsed);
		expect(restored.boss.hp).toBe(77);
	});
});
