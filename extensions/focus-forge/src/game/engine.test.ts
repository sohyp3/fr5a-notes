import { describe, expect, it } from 'vitest';
import {
	ForgeEngine,
	defaultSave,
	levelFromXp,
	parseForgeMarkdown,
	parseNoteCheckboxes,
	serializeForgeMarkdown,
	toggleMarkdownCheckbox
} from './engine';

describe('Focus Forge engine', () => {
	it('parses and toggles Markdown checkboxes while skipping fenced code blocks', () => {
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

		const toggled = toggleMarkdownCheckbox(md, 1, true)!;
		expect(toggled).toContain('- [x] Ship extension side tabs');
		expect(toggled).toContain('- [ ] Ignore fenced example');
	});

	it('battles bosses during focus sprints and deals crit damage on quest completion', () => {
		const engine = new ForgeEngine();
		const startHp = engine.boss.hp;
		const startSparks = engine.save.sparks;

		engine.startSprint(60, '1m Test');
		expect(engine.sprint.active).toBe(true);
		expect(engine.save.streakDays).toBe(1);

		// Completing a quest crits the boss & increments combo.
		const res = engine.rewardTaskCompleted('Write unit tests', true);
		expect(res.dmg).toBeGreaterThan(20);
		expect(engine.boss.hp).toBeLessThan(startHp);
		expect(engine.sprint.combo).toBe(1);
		expect(engine.save.sparks).toBeGreaterThan(startSparks);

		// Completing the sprint awards ore and finishes the raid.
		const oreBefore = engine.save.ore;
		engine.completeSprint();
		expect(engine.sprint.active).toBe(false);
		expect(engine.save.sprintsCompleted).toBe(1);
		expect(engine.save.ore).toBeGreaterThanOrEqual(oreBefore + 1);
	});

	it('forges legendary relics on 3 perfect anvil strikes and unlocks camp upgrades', () => {
		const engine = new ForgeEngine();
		expect(engine.startAnvil()).toBe(true);

		// Aim dead-center on all 3 strikes for a Legendary relic.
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

		// Camp upgrade purchase deducts sparks and records unlock.
		engine.save.sparks = 100;
		expect(engine.buyUpgrade('cat')).toBe(true);
		expect(engine.hasUpgrade('cat')).toBe(true);
		expect(engine.save.sparks).toBe(65);
		expect(engine.buyUpgrade('cat')).toBe(false);
	});

	it('computes hero levels and round-trips chronicle Markdown cleanly', () => {
		expect(levelFromXp(0)).toEqual({ level: 1, into: 0, needed: 80 });
		expect(levelFromXp(95)).toEqual({ level: 2, into: 15, needed: 125 });

		const save = defaultSave();
		save.xp = 240;
		save.sparks = 88;
		save.ore = 3;
		save.streakDays = 4;
		save.upgrades = ['campfire', 'cat'];
		save.bossesDefeated = 2;

		const md = serializeForgeMarkdown(save);
		const parsed = parseForgeMarkdown(md);
		expect(parsed.xp).toBe(240);
		expect(parsed.sparks).toBe(88);
		expect(parsed.ore).toBe(3);
		expect(parsed.streakDays).toBe(4);
		expect(parsed.upgrades).toEqual(['campfire', 'cat']);
		expect(parsed.bossesDefeated).toBe(2);
	});
});
