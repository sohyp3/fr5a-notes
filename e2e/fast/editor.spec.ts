import { expect, test, type Page } from '@playwright/test';
import {
	bootFake,
	collectErrors,
	editorText,
	list,
	pm,
	settleFrames,
	sidebar
} from '../lib/helpers';

test.describe('@editor markdown, tasks, tags, highlights and find', () => {
	test('@editor @tasks checkboxes toggle and keyboard shortcuts work', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: { 'hello.md': '# Hello\n\n- [ ] milk\n- [x] eggs' }
		});
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await list(page).getByText('Hello', { exact: true }).click();

		const boxes = page.locator('.md-task-box');
		await expect(boxes).toHaveCount(2);
		await expect(boxes.nth(0)).toHaveAttribute('aria-checked', 'false');
		await expect(boxes.nth(1)).toHaveAttribute('aria-checked', 'true');

		await boxes.nth(0).click();
		await expect.poll(() => editorText(page)).toContain('- [x] milk');
		await boxes.nth(0).click();
		await expect.poll(() => editorText(page)).toContain('- [ ] milk');

		await page.keyboard.press('Control+End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('bread');
		await expect.poll(() => editorText(page)).toContain('- [x] eggs\n- [ ] bread');
		await page.keyboard.press('Control+Enter');
		await expect.poll(() => editorText(page)).toContain('- [x] bread');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await page.keyboard.type('after');
		await expect.poll(() => editorText(page)).toContain('- [x] bread\nafter');

		await page.keyboard.press('Control+Shift+T');
		await expect.poll(() => editorText(page)).toContain('\n- [ ] after');
		await page.keyboard.press('End');
		for (let i = 0; i < 'after'.length; i++) await page.keyboard.press('ArrowLeft');
		await settleFrames(page);
		await page.keyboard.press('Backspace');
		await expect.poll(() => editorText(page)).toContain('\n- after');

		errors.check();
	});

	test('@editor @tags tag filter isolates tagged notes and survives narrow viewport', async ({
		page
	}) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: { 'hello.md': '# Hello\n\nworld #focus' }
		});
		await sidebar(page)
			.locator('.tag-row')
			.getByRole('button', { name: /#\s*focus/ })
			.click();
		await expect(list(page)).toContainText('Hello');
		await expect(list(page)).not.toContainText('Plan');

		await page.setViewportSize({ width: 700, height: 800 });
		await expect(list(page)).toContainText('Hello');
		await page.getByRole('button', { name: 'Toggle sidebar' }).click();
		await expect(sidebar(page)).toBeVisible();
		await page.getByRole('button', { name: 'Toggle note list' }).click();
		await expect(list(page)).toContainText('#focus');

		errors.check();
	});

	test('@editor highlights and in-note find strip', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: { 'hello.md': '# Hello\n\nalpha beta alpha' }
		});
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await list(page).getByText('Hello', { exact: true }).click();
		await pm(page).getByText('alpha beta alpha').click();

		// Highlight current line with Mod+Shift+H.
		await page.keyboard.press('Control+Shift+H');
		await expect(page.locator('.ProseMirror .md-mark').first()).toBeVisible();

		// In-note find highlights matches.
		await page.keyboard.press('Control+f');
		const findInput = page.getByLabel('Find text');
		await expect(findInput).toBeVisible();
		await findInput.fill('alpha');
		await expect(page.locator('.note-search-hit')).toHaveCount(2);
		await page.keyboard.press('Escape');

		errors.check();
	});
});

test.describe('@editor @paste copied formatting', () => {
	/** Paste into the open note as a browser would, with both kinds of content. */
	const paste = (page: Page, html: string, text = '') =>
		pm(page).evaluate(
			(el, [html, text]) => {
				const data = new DataTransfer();
				if (html) data.setData('text/html', html);
				data.setData('text/plain', text);
				el.dispatchEvent(
					new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
				);
			},
			[html, text]
		);

	async function open(page: Page, note: string): Promise<void> {
		await bootFake(page, { files: { 'hello.md': note } });
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await list(page).getByText('Hello', { exact: true }).click();
		await pm(page).focus();
		await page.keyboard.press('Control+End');
	}

	test('@editor @paste a web page keeps headings, bold, lists, links, code and tables', async ({
		page
	}) => {
		const errors = collectErrors(page);
		await open(page, '# Hello\n\n');
		await paste(
			page,
			`<meta charset="utf-8"><!--StartFragment--><h2>The <b>plan</b></h2>
<p>Some <strong>bold </strong>and <em>italic</em>, <code>x = 1</code>,
<a href="https://a.test/b">a link</a> and <del>old</del>.<br>Next line</p>
<ol start="3"><li>three</li><li><p>four</p><ul><li>inner</li></ul></li></ol>
<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li></ul>
<blockquote><p>quoted</p></blockquote>
<pre><code class="language-js">if (a) {
  b();
}</code></pre>
<table><tr><th>Name</th><th>Age</th></tr><tr><td>Sara</td><td><b>31</b></td></tr></table>
<script>alert(1)</script><hr><p>end</p><!--EndFragment-->`,
			'ignored'
		);
		await expect.poll(() => editorText(page)).toBe(`# Hello

## The plan

Some **bold** and *italic*, \`x = 1\`, [a link](https://a.test/b) and ~~old~~.
Next line

3. three
4. four
  - inner

- [x] done
- [ ] open

> quoted

\`\`\`js
if (a) {
  b();
}
\`\`\`

| Name | Age    |
| ---- | ------ |
| Sara | **31** |

---

end`);
		await page.keyboard.press('Control+z');
		await expect.poll(() => editorText(page)).toBe('# Hello\n\n');
		errors.check();
	});

	test('@editor @paste Google Docs, inline styles and simple lines', async ({ page }) => {
		await open(page, '# Hello\n\n');
		await paste(
			page,
			`<b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr"><span style="font-weight:400">Title</span></h1><p dir="ltr"><span style="font-weight:700">Heavy</span><span style="font-weight:400"> light </span><span style="font-style:italic">slant</span></p><br><ol><li dir="ltr"><p role="presentation"><span>one</span></p></li><ul><li><p><span>deep</span></p></li></ul><li><p><span>two</span></p></li></ol></b>`
		);
		await expect
			.poll(() => editorText(page))
			.toBe('# Hello\n\n# Title\n\n**Heavy** light *slant*\n\n1. one\n  - deep\n2. two');
		await page.keyboard.press('Control+z');
		await paste(page, '<div>a</div><div>b</div><div><br></div><div>c</div>');
		await expect.poll(() => editorText(page)).toBe('# Hello\n\na\nb\n\nc');
	});

	test('@editor @paste fits the line it lands in', async ({ page }) => {
		await open(page, '# Hello\n\nsee ');
		await paste(page, '<h2>Heading</h2>', 'Heading');
		await expect.poll(() => editorText(page)).toBe('# Hello\n\nsee Heading');
		await page.keyboard.press('Enter');
		await page.keyboard.type('- ');
		await paste(page, '<ul><li>one</li><li>two</li></ul>', 'one\ntwo');
		await expect.poll(() => editorText(page)).toBe('# Hello\n\nsee Heading\n- one\n- two');
	});

	test('@editor @paste plain text keeps its blank lines; code stays plain', async ({ page }) => {
		await open(page, '# Hello\n\n');
		await paste(page, '', 'one\n\ntwo\r\n\r\n\r\nthree');
		await expect.poll(() => editorText(page)).toBe('# Hello\n\none\n\ntwo\n\n\nthree');
		await page.keyboard.press('Control+a');
		await page.keyboard.type('```');
		await page.keyboard.press('Enter');
		await paste(page, '<p><b>x</b></p><p>y</p>', 'x\ny');
		await expect.poll(() => editorText(page)).toBe('```\nx\ny');
	});

	test('@editor @paste copying out of a note adds no blank lines', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await open(page, '# Hello\n\none\ntwo');
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Control+c');
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('# Hello\n\none\ntwo');
		await page.keyboard.press('Control+End');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Control+v');
		await expect.poll(() => editorText(page)).toBe('# Hello\n\none\ntwo\n# Hello\n\none\ntwo');
	});
});
