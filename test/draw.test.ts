import { describe, it, expect } from 'vitest';
import { toHtml } from 'hast-util-to-html';
import { scorewrap } from '../src/index.js';

// What scorewrap draws of a tune in ABC.

/** Tunes drawn on one page, and the shapes they share. */
async function render(...tunes: string[]): Promise<string> {
	const page = await scorewrap();
	const drawn = tunes.map((tune) => page.draw(tune));
	return toHtml({ type: 'root', children: [page.shapes(), ...drawn] });
}
const startOfLine = (html: string, n: number) =>
	html.split(`-start${n}">`)[1].split(/<g id=|<\/defs>/)[0];
const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;
const tune = 'M:3/4\nL:1/4\nK:C\nC D E | F G A | G3 |]\nw: one two three four five six end';

// Two staves, the lower with two voices.
const STAVES = `M:4/4
L:1/8
%%score {1 | (2 3)}
V:1
V:2 clef=bass
V:3 clef=bass
K:C
[V:1] cdef gfed | c2e2 g4 |
[V:2] E,2G,2 F,2A,2 | G,4- G,4 |
[V:3] C,4 D,4 | C,8 |`;
const CHANGE = 'M:3/4\nL:1/4\nK:Bb\nB,DF | F3 |[K:G][M:4/4] FFGA |]';

describe('a tune, drawn', () => {
	it('is a box for each bar, with as many clefs as there could be lines', async () => {
		const html = await render(tune);
		expect(count(html, /class="scorewrap-bar"/g)).toBe(3);
		const clefs = /class="scorewrap-clefs"[^>]*>(.*?)<\/div>/s.exec(html)![1];
		expect(count(clefs, /<svg/g)).toBe(3);
	});

	// The bars, each with its curves (ties and slurs) and lines (hairpins).
	const barsOf = (html: string) =>
		html
			.split('class="scorewrap-bars"')[1]
			.split('class="scorewrap-bar"')
			.slice(1)
			.map((bar) => ({
				gaps: count(bar, /class="scorewrap-gap/g),
				curves: count(bar, /<path[^>]*d="M[^"]*C[^"]*L[^"]*Z"/g),
				lines: count(bar, /<path d="M[^"]*" fill="none"/g)
			}));

	it('draws a tie in each bar it’s in, so that it can wrap between them', async () => {
		const bars = barsOf(await render('M:3/4\nL:1/4\nK:C\nC D E- | E F G | A3 |]'));
		expect(bars[0].curves).toBeGreaterThan(0);
		expect(bars[1].curves).toBeGreaterThan(0);
		expect(bars[2].curves).toBe(0);
	});

	it('draws a tie over the gap it crosses, so that a bar can stretch without a hole in it', async () => {
		const html = await render('M:4/4\nL:1/4\nK:C\nC4- | C2 D2 |]');
		const [, first] = html.split('class="scorewrap-bar"');
		const gaps = first.split('class="scorewrap-gap"').slice(1);
		expect(gaps.length).toBeGreaterThan(0);
		for (const gap of gaps) expect(gap.split('</span>')[0]).toMatch(/<path[^>]*d="M[^"]*C/);
	});

	it('draws each beamed group in a box that stretches its beams, its gaps growing as its stems are apart', async () => {
		const html = await render('M:4/4\nL:1/16\nK:C\nCDEF GABc z4 z4 |]');
		const boxes = html.split('class="scorewrap-beamed"').slice(1);
		expect(boxes).toHaveLength(2);
		for (const box of boxes) {
			const [, grow] = /^ style="flex-grow:(\d+)[;"]/.exec(box)!;
			const inner = [
				...box
					.split('class="scorewrap-beams"')[0]
					.matchAll(/class="scorewrap-gap" style="flex-grow:(\d+)[;"]/g)
			];
			// Three gaps between four notes, which add up to the box's.
			expect(inner).toHaveLength(3);
			expect(inner.reduce((sum, [, g]) => sum + Number(g), 0)).toBe(Number(grow));
			// The beams, drawn once, stretched to fit.
			expect(box.split('class="scorewrap-beams"')[1]).toMatch(
				/^[^>]*><svg[^>]*preserveAspectRatio="none"/
			);
		}
		// Every beam is in one of them.
		const inBoxes = boxes.map((box) => box.split('class="scorewrap-beams"')[1].split('</span>')[0]);
		expect(inBoxes.reduce((sum, beams) => sum + count(beams, /<polygon/g), 0)).toBe(
			count(html, /<polygon/g)
		);
	});

	it('squeezes a bar to fit another on its line: to its notes, as drawn, and part of the room after each', async () => {
		const page = await scorewrap();
		const drawn = page.draw(STAVES);
		type Node = { tagName?: string; properties?: Record<string, unknown>; children?: Node[] };
		const classOf = (n: Node) => String(n.properties?.className ?? '');
		const styleOf = (n: Node, name: string) =>
			Number(new RegExp(`${name}:([\\d.]+)em`).exec(String(n.properties?.style ?? ''))?.[1] ?? 0);
		const all = (n: Node, name: string): Node[] =>
			(n.children ?? []).flatMap((c) => [...(classOf(c) === name ? [c] : []), ...all(c, name)]);
		/** How narrow what's in a bar, or a beamed group's box, can be: its drawings, and its gaps squeezed. */
		const least = (box: Node): number =>
			(box.children ?? []).reduce((sum, c) => {
				if (c.tagName === 'svg' && !classOf(c))
					return sum + parseFloat(String(c.properties!.width));
				if (['scorewrap-gap', 'scorewrap-beamed'].includes(classOf(c)))
					return sum + styleOf(c, 'flex-basis');
				return sum;
			}, 0);
		const bars = all(drawn as Node, 'scorewrap-bar');
		expect(bars).toHaveLength(2);
		for (const box of [...bars, ...all(drawn as Node, 'scorewrap-beamed')])
			expect(Math.abs(least(box) - styleOf(box, 'flex-basis'))).toBeLessThan(0.02);
		// Each gap starts at part of its room, and grows from there.
		const gaps = all(drawn as Node, 'scorewrap-gap');
		expect(gaps.length).toBeGreaterThan(4);
		expect(gaps.every((gap) => styleOf(gap, 'flex-basis') > 0)).toBe(true);
	});

	it('stretches every line but the last to the edge, and the last as if another bar followed it', async () => {
		const html = await render(STAVES);
		// No bar stops growing, so none can leave its line short.
		expect(html).not.toContain('max-width');
		const grows = [...html.matchAll(/class="scorewrap-bar" style="flex-grow:(\d+)/g)].map(
			(m) => +m[1]
		);
		expect(grows).toHaveLength(2);
		// After the last, room that grows as an average bar does, which isn't read out as a bar.
		const end =
			/<div class="scorewrap-end" style="flex-grow:(\d+)" aria-hidden="true"><\/div><\/div>/.exec(
				html
			);
		expect(Number(end?.[1])).toBe(Math.round((grows[0] + grows[1]) / 2));
		expect(count(html, /role="listitem"/g)).toBe(2);
	});

	it('draws a beamed group in its own drawing, whole, where two of its notes are held together', async () => {
		// One syllable over all four, with its line under them, holds them together.
		const html = await render('M:4/4\nL:1/8\nK:C\ncdef g4 |]\nw: la___ go');
		expect(html).not.toContain('scorewrap-beamed');
		expect(count(html, /<polygon/g)).toBeGreaterThan(0);
	});

	it('draws a tuplet’s notes each in its piece, its number with the middle one, and its bracket over all', async () => {
		// Beamed: each note can move apart from the next, its beams stretching, and the number goes with them.
		const beamed = await render('M:4/4\nL:1/8\nK:C\n(3fga (3gfe d2B2 |]');
		expect(count(beamed, /class="scorewrap-gap"/g)).toBe(8);
		expect(count(beamed, /class="scorewrap-beams"/g)).toBe(2);
		expect(count(beamed, /href="#[^"]*-E883"/g)).toBe(2);
		// Not beamed: a gap between each note, and the bracket over each piece and gap, but its middle.
		const bracketed = await render('M:4/4\nL:1/4\nK:C\n(3CDE F2 |]');
		expect(count(bracketed, /class="scorewrap-gap"/g)).toBe(4);
		expect(count(bracketed, /href="#[^"]*-E883"/g)).toBe(1);
		const lines = [...bracketed.matchAll(/<path d="(M[^"]*)" fill="none"/g)].map((m) => m[1]);
		expect(lines).toHaveLength(5);
		expect(lines.filter((d) => /V/.test(d))).toHaveLength(2);
	});

	it('draws a slur within a beamed group with its beams, so its notes needn’t be held together', async () => {
		const html = await render('M:3/4\nL:1/8\nK:G\n(FGA) B c>d |]');
		const plain = await render('M:3/4\nL:1/8\nK:G\nFGA B c>d |]');
		expect(count(html, /class="scorewrap-gap"/g)).toBe(count(plain, /class="scorewrap-gap"/g));
		const [slurred] = html.split('class="scorewrap-beams"').slice(1);
		expect(count(slurred.split('</span>')[0], /d="M[^"]*C/g)).toBe(1);
	});

	it('draws a slur from one beamed group to another in one box, with their beams', async () => {
		const html = await render('M:3/4\nL:1/8\nK:G\n(FG A)B c>d |]');
		const plain = await render('M:3/4\nL:1/8\nK:G\nFG AB c>d |]');
		expect(count(html, /class="scorewrap-gap"/g)).toBe(count(plain, /class="scorewrap-gap"/g));
		expect(count(plain, /class="scorewrap-beamed"/g)).toBe(3);
		expect(count(html, /class="scorewrap-beamed"/g)).toBe(2);
		const [slurred] = html.split('class="scorewrap-beams"').slice(1);
		expect(count(slurred.split('</span>')[0], /d="M[^"]*C/g)).toBe(1);
	});

	it('draws grace notes apart from the beam beside them, and keeps them by the note they lead to', async () => {
		const html = await render('M:2/4\nL:1/8\nK:C\n{f}e>d cB | {ag}d4 |]');
		const plain = await render('M:2/4\nL:1/8\nK:C\ne>d cB | d4 |]');
		// The same gaps: none after a grace note.
		expect(count(html, /class="scorewrap-gap"/g)).toBe(count(plain, /class="scorewrap-gap"/g));
		// The first bar's beams are e>d's and cB's, as without the grace note; the two grace notes are
		// beamed, but in the drawing of the note they lead to, which doesn't stretch.
		expect(count(html, /class="scorewrap-beamed"/g)).toBe(
			count(plain, /class="scorewrap-beamed"/g)
		);
	});

	it('writes its styles as physical properties, which a build can’t flatten, and music goes left to right', async () => {
		const tunes = [CHANGE, 'M:3/4\nL:1/8\nK:G\n(FG A)B c>d |]', 'M:4/4\nL:1/8\nK:C\ncdef gfed |]'];
		const html = (await Promise.all(tunes.map((abc) => render(abc)))).join('');
		expect(html).toContain('style="left:');
		expect(html).not.toMatch(/style="[^"]*(inline|block|inset)/);
	});

	it('draws a long slur over every piece and gap, and holds the notes only where it’s steep', async () => {
		const plain = barsOf(await render('M:4/4\nL:1/4\nK:C\nCDEF | GABc | dcBA | G4 |]'));
		const slurred = barsOf(await render('M:4/4\nL:1/4\nK:C\n(CDEF | GABc | dcBA | G4) |]'));
		expect(slurred).toHaveLength(4);
		expect(slurred[1].gaps).toBe(plain[1].gaps);
		expect(slurred[1].curves).toBe(2 * plain[1].gaps + 1);
		const [short] = barsOf(await render('M:4/4\nL:1/4\nK:C\n(CD) EF |]'));
		expect(short.gaps).toBe(plain[0].gaps - 1);
	});

	it('draws a hairpin over every piece and gap to its last note, opening evenly', async () => {
		const html = await render('M:4/4\nL:1/4\nK:C\nC!<(!DEF | GABc!<)! | d4 |]');
		const bars = barsOf(html);
		expect(bars[1].lines).toBeGreaterThan(bars[1].gaps);
		expect(bars[2].lines).toBe(0);
		const opened = [...html.matchAll(/<path d="M[-\d]+ ([-\d]+)L[^"]* ([-\d]+)" fill="none"/g)].map(
			([, top, bottom]) => Number(bottom) - Number(top)
		);
		expect(opened.length).toBeGreaterThan(6);
		expect(opened).toEqual([...opened].sort((a, b) => a - b));
	});

	it('draws fingers, the pedal, spread chords and a metronome mark', async () => {
		const plain = 'M:4/4\nL:1/4\nK:C\n[CEG]2 D2 | E4 |]';
		const marked = await render(
			'M:4/4\nL:1/4\nQ:"Allegro" 3/8=60\nK:C\n!ped!!arpeggio![!1!C!3!E!5!G]2 D2 !ped-up!| E4 |]'
		);
		for (const finger of [1, 3, 5]) expect(marked).toContain(`>${finger}</text>`);
		expect(marked).toMatch(
			/id="scorewrap-E650"[\s\S]*id="scorewrap-E655"|id="scorewrap-E655"[\s\S]*id="scorewrap-E650"/
		);
		expect(marked).toMatch(/<g transform="rotate\(-90 /);
		expect(marked).toContain('>Allegro</text>');
		expect(marked).toContain('>= 60</text>');
		expect(count(marked, /<ellipse/g)).toBe(1);
		expect(count(await render(plain), /<ellipse|rotate|scorewrap-E65/g)).toBe(0);
	});

	it('draws a bar’s staff to its end, not past it, where it would show past the last bar line', async () => {
		const html = await render(tune);
		const staff = html.split('-staff">')[1].split('</g></g>')[0];
		for (const [, from, to] of staff.matchAll(/d="M(-?[\d.]+) [-\d.]+H(-?[\d.]+)"/g)) {
			expect(Number(from)).toBeLessThan(0);
			expect(Number(to)).toBe(100);
		}
	});

	it('draws every bar line, even where the next bar’s word reaches back past it', async () => {
		const html = await render(
			'M:4/4\nL:1/8\nK:F\nd4F2=B2 | c6 BA | G8 |]\nw: brook’s ov-er stones, Down to sea'
		);
		for (const [, w] of html.matchAll(/viewBox="[-\d.]+ [-\d.]+ ([-\d.]+) /g))
			expect(Number(w)).toBeGreaterThan(0);
	});

	it('keeps a last bar with no bar line, and draws none', async () => {
		const [closed, open] = await Promise.all(
			['C4 | D2 [EG]2 |', 'C4 | D2 [EG]2'].map((t) => render('M:4/4\nL:1/4\nK:C\n' + t))
		);
		const lines = (html: string) => count(html, /stroke-width="27"/g);
		expect(count(open, /class="scorewrap-bar"/g)).toBe(2);
		expect(lines(open)).toBe(lines(closed) - 1);
	});

	it('draws ledger lines, and a brace and both clefs for two staves', async () => {
		const one = await render('M:4/4\nL:1/1\nK:C\nB |]');
		const low = await render('M:4/4\nL:1/1\nK:C\nA, |]');
		// A below the staff has two ledger lines; B on it has none.
		expect(count(low, /<path/g) - count(one, /<path/g)).toBe(2);
		const two = await render(STAVES);
		const clefs = startOfLine(two, 0);
		expect(count(clefs, /<use/g)).toBe(2);
		expect(count(clefs, /stroke-linejoin/g)).toBeGreaterThan(0);
	});

	it('cuts a long tune at every bar', async () => {
		const bars = 'M:4/4\nL:1/16\nK:C\n' + 'CDEF GABc CDEF GABc | '.repeat(400);
		const html = await render(bars);
		expect(count(html, /class="scorewrap-bar"/g)).toBe(400);
		expect(count(html, /class="scorewrap-clefs"/g)).toBe(1);
	});

	it('shows a change after the bar line before it, wherever the line breaks', async () => {
		const html = await render(CHANGE);
		const [, music] = html.split('class="scorewrap-bars"');
		const bars = music.split('class="scorewrap-bar"').slice(1);
		expect(bars).toHaveLength(3);
		// The new key's sharp ends the second bar, after its bar line.
		expect(count(bars[1], /-E262"/g)).toBe(1);
		expect(count(bars[2], /-E262"/g)).toBe(0);
	});

	it('draws a change of time in its bar, and again, taking no room, at the end of the one before', async () => {
		const html = await render(CHANGE);
		const [, music] = html.split('class="scorewrap-bars"');
		const bars = music.split('class="scorewrap-bar"').slice(1);
		// The 4 of 4/4: twice in the warning, at the end of the second bar, and twice at the third's start.
		const [, warning] = bars[1].split('class="scorewrap-warning"');
		expect(count(warning, /-E084"/g)).toBe(2);
		const [, , first] = bars[2].split('<svg');
		expect(count(first, /-E084"/g)).toBe(2);
		// It goes on past a line's end into a margin as wide as it is.
		const [width] = warning.match(/width="[^"]*"/)!;
		const margin = html.match(/class="scorewrap-bars" style="padding-right:([^"]*)"/)![1];
		expect(width).toBe(`width="${margin}"`);
		// None for a tune without a change of time.
		expect(await render(STAVES)).not.toContain('padding-right');
	});

	it('has the old clef and key beside lines up to a change, and the new after it', async () => {
		const html = await render(CHANGE);
		// The column nests: a line's clef is inside a copy of the bars up to the change that ends it.
		const column = html.slice(html.indexOf('class="scorewrap-clefs"'));
		expect(startOfLine(html, 0)).toContain('-E260"');
		expect(startOfLine(html, 1)).toContain('-E262"');
		const old = column.lastIndexOf('-start0"');
		const now = column.indexOf('-start1"');
		expect(old).toBeGreaterThan(0);
		expect(now).toBeGreaterThan(old);
		// A copy of the two bars before it is what measures it.
		const copies = column.split('class="scorewrap-copy"').slice(1);
		expect(copies.map((c) => count(c, /class="scorewrap-bar"/g))).toEqual([2]);
	});

	it('keeps a mark in the drawing of its note, however far the line stretches', async () => {
		const html = await render('M:2/4\nL:1/4\nK:C\nc !trill!d |]');
		const notes = html.split('class="scorewrap-gap"');
		// The trill's sign is with the second note, not the first.
		expect(notes[0]).not.toMatch(/<use[^>]*-E566"/);
		expect(notes[1]).toMatch(/<use[^>]*-E566"/);
	});

	it('takes the text’s colour, with no styles, script or font of its own', async () => {
		const html = await render(tune);
		expect(html).not.toMatch(/<style|<script|<desc|black|Times|font-family/);
	});

	it('defines every symbol it draws, once, however many tunes there are', async () => {
		const html = await render(tune, tune, tune);
		const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
		expect(new Set(ids).size).toBe(ids.length);
		for (const [, id] of html.matchAll(/xlink:href="#([^"]+)"/g)) expect(ids).toContain(id);
	});

	it('has a new clef before the bar line, and beside the lines after it', async () => {
		const html = await render('M:4/4\nL:1/4\nK:C\nC4 | [K:clef=bass] C,4 |]');
		const [, music] = html.split('class="scorewrap-bars"');
		const bars = music.split('class="scorewrap-bar"').slice(1);
		// The small one in the first bar; the full one in the column.
		expect(count(bars[0], /-E07C"/g)).toBe(1);
		expect(count(bars[1], /-E07C"/g)).toBe(0);
		const column = html.slice(html.indexOf('class="scorewrap-clefs"'));
		expect(startOfLine(html, 0)).toContain('-E050"');
		expect(startOfLine(html, 1)).toContain('-E062"');
		expect(column.lastIndexOf('-start0"')).toBeLessThan(column.indexOf('-start1"'));
	});

	it('draws an ending’s bracket over all its bars, a tie into it and all', async () => {
		const html = await render('M:4/4\nL:1/4\nK:C\n|: C4- |1 C2 D2 | E4 :|2 C4 || D4 |]');
		expect([...html.matchAll(/>(\d\.)<\/text>/g)].map((m) => m[1])).toEqual(['1.', '2.']);
		// The first closes, where it repeats; the second is left open.
		const lines = [...html.matchAll(/ d="([^"]*)" fill="none"/g)].map((m) => m[1]);
		expect(lines.filter((d) => /^M\S+ -?[\d.]+V/.test(d))).toHaveLength(2);
		expect(lines.filter((d) => /H\S+V/.test(d))).toHaveLength(1);
	});

	it('draws a tempo once, over one staff or two', async () => {
		const one = 'M:4/4\nL:1/4\nQ:"Allegro"\nK:C\nC4 |]';
		const two =
			'M:4/4\nL:1/4\nQ:"Allegro"\n%%score {1 | 2}\nV:1\nV:2 clef=bass\nK:C\n[V:1] c4 |]\n[V:2] C,4 |]';
		for (const abc of [one, two]) expect(count(await render(abc), />Allegro<\/text>/g)).toBe(1);
	});

	it('keeps notes that start together in one piece, even side by side', async () => {
		const voices = 'M:4/4\nL:1/4\n%%score (1 2)\nV:1\nV:2\nK:C\n[V:1] CDEF |]\n[V:2] C4 |]';
		expect(count(await render(voices), /class="scorewrap-gap"/g)).toBe(4);
	});
	it('refuses what would be left out, or set wrongly', async () => {
		const start = 'M:4/4\nL:1/4\nK:C\n';
		const refuses = (abc: string, why: RegExp) => expect(render(abc), abc).rejects.toThrow(why);
		await refuses(start + 'C2 [K:G] D2 |]', /part-way/);
		await refuses(start + 'C4 | [K:D middle=d] D4 |]', /can’t be read/);
		await refuses('M:4/4\nL:1/4\nK:C clef=perc\nC4 |]', /the clef “perc”/);
		await refuses(start + '!fine!C4 |]', /the mark “!fine!”/);
		await refuses('M:4/4\nL:1/4\nQ:100\nK:C\nC4 |]', /the tempo 100/);
		await refuses('M:4/4\nL:1/4\nQ:5/16=100\nK:C\nC4 |]', /the tempo 5\/16/);
		await refuses(start + '!<(!C4 | D4 |]', /has no end/);
		await refuses(start + 'C4!>)! | D4 |]', /has no start/);
		await refuses(start + '!<(!C2!>(!D2!>)! |]', /before the last one ends/);
		await refuses(start + 'C4 !1!| D4 |]', /“!1!” has no note after it/);
		await refuses(start + '{!1!d}C4 |]', /grace note/);
		await refuses(start + 'C2 [Q:"Lento"] D2 |]', /part-way/);
		const voices = 'M:4/4\nL:1/4\n%%score (1 2)\nV:1\nV:2\nK:C\n';
		await refuses(voices + '[V:1] c4 | [K:clef=bass] C4 |]\n[V:2] C4 | C4 |]', /change clef/);
	});

	it('refuses a bar longer than its time', async () => {
		await expect(render('M:3/4\nL:1/4\nK:C\nCDE | CDEF |]')).rejects.toThrow(
			/bar 2 is longer than its time/
		);
		// An upbeat, and the rest of a bar a repeat splits, are short: those are fine.
		await expect(
			render('M:2/4\nL:1/8\nK:F\nC | FFAA | c2 c :: d | cBAG | F3 :|')
		).resolves.toBeTruthy();
	});

	it('names its classes as asked', async () => {
		const page = await scorewrap({ className: (name) => `music-${name}` });
		const html = toHtml({ type: 'root', children: [page.shapes(), page.draw(tune)] });
		expect(html).toContain('class="music-tune"');
		expect(html).toContain('class="music-bars"');
		expect(html).not.toContain('class="scorewrap-');
	});
});
