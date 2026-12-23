import { describe, expect, it } from 'vitest';
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { visit } from 'unist-util-visit';
import type { Element } from 'hast';
import { scorewrap } from '../src/index.js';
import { readAbc } from '../src/abc.js';
import { describeMusic } from '../src/words/describe.js';
import { enGB } from '../src/words/en-gb.js';
import { enUS } from '../src/words/en-us.js';
import { capitalize, halves, list, plural, type Language } from '../src/words/language.js';

const toolkit = (async () => {
	const { default: createModule } = await import('verovio/wasm');
	const { VerovioToolkit } = await import('verovio/esm');
	const module = await createModule();
	module.cwrap('enableLog', null, ['number'])(0);
	return new VerovioToolkit(module);
})();

/** What a tune says, a line for each part: its label, what it's set in, each bar and change. */
async function say(abc: string, language: Language = enGB): Promise<string[]> {
	const tk = await toolkit;
	const mei = readAbc((voice) => {
		tk.setOptions({ inputFrom: 'abc' });
		tk.loadData(voice);
		return tk.getMEI();
	}, abc);
	const { label, bars } = describeMusic(mei, language);
	return [label, ...bars.flatMap(({ said, voices }) => [said, ...voices])];
}

const CHANGES =
	'M:3/4\nL:1/8\nK:G\n(3GAB c2 B2 | A4- AG | (FG A)B c>d | e6 |[K:F][M:6/8] F2A c2A | B3- B2G | F6 |]';
const HEADINGS =
	'M:3/4\nL:1/4\nK:D\nA | d2 c | B3 |: A2 F :|1 G3 :|2 E3 || Z2 | !p!D>E (F/G/) | .A !fermata!d2 |]';

describe('music in British English', () => {
	it('says what a tune is set in, each bar, and a change', async () => {
		expect(await say(CHANGES)).toEqual([
			'Music, 7 bars.',
			'Treble clef, G major, 3 4 time.',
			'Bar 1. Triplet quavers G 4, A, B, crotchets C 5, B 4.',
			'Bar 2. Minim A 4 tied to quaver A, quaver G.',
			'Bar 3. Quavers F sharp 4 (slur starts), G, A (slur ends), B, dotted quaver C 5, semiquaver D.',
			'Bar 4. Dotted minim E 5.',
			'Change: F major, 6 8 time.',
			'Bar 5. Crotchet F 4, quaver A, crotchet C 5, quaver A 4.',
			'Bar 6. Dotted crotchet B flat 4 tied to crotchet B flat, quaver G.',
			'Bar 7. Dotted minim F 4.'
		]);
	});

	it('heads a bar with how it’s counted, its ending and repeats, and says its marks', async () => {
		expect((await say(HEADINGS)).slice(2)).toEqual([
			'Upbeat, 1 beat. Crotchet A 4.',
			'Bar 1. Minim D 5, crotchet C sharp.',
			'Bar 2. Dotted minim B 4.',
			'Bar 3, repeat from here, repeat at the end. Minim A 4, crotchet F sharp.',
			'Bar 4, first time, repeat at the end. Dotted minim G 4.',
			'Bar 5, second time, double bar at the end. Dotted minim E 4.',
			'Bars 6 to 7. Rest.',
			'Bar 8. Dotted crotchet D 4 (piano), quavers E, F sharp (slur starts), G (slur ends).',
			'Bar 9. Crotchet A 4 (staccato), minim D 5 (pause).'
		]);
	});

	it('says a chord’s notes as a list, and the words sung', async () => {
		expect((await say('M:2/4\nL:1/8\nK:C\n[CEG]2 z2 | c4 |]\nw: Oh~my love')).slice(2)).toEqual([
			'Bar 1. “Oh my”: crotchet chord C 4, E and G, crotchet rest.',
			'Bar 2. “love”: minim C 5.'
		]);
	});
});

describe('music in several parts', () => {
	it('heads a bar, then says each voice by itself, each as a sentence', async () => {
		const staves =
			'M:4/4\nL:1/8\n%%score {1 | (2 3)}\nV:1\nV:2 clef=bass\nV:3 clef=bass\nK:C\n' +
			'[V:1] cdef gfed |\n[V:2] E,2G,2 F,2A,2 |\n[V:3] C,4 D,4 |';
		expect((await say(staves)).slice(1)).toEqual([
			'Upper staff treble clef, lower staff bass clef, C major, 4 4 time.',
			'Bar 1.',
			'Upper staff: quavers C 5, D, E, F, G, F, E, D.',
			'Lower staff, voice 1: crotchets E 3, G, F, A.',
			'Lower staff, voice 2: minims C 3, D.'
		]);
	});
});

describe('music in American English', () => {
	it('says lengths and bars as Americans do, and the rest as in British English', async () => {
		expect(await say(CHANGES, enUS)).toEqual([
			'Music, 7 measures.',
			'Treble clef, G major, 3 4 time.',
			'Measure 1. Triplet eighth notes G 4, A, B, quarter notes C 5, B 4.',
			'Measure 2. Half note A 4 tied to eighth note A, eighth note G.',
			'Measure 3. Eighth notes F sharp 4 (slur starts), G, A (slur ends), B, dotted eighth note C 5, sixteenth note D.',
			'Measure 4. Dotted half note E 5.',
			'Change: F major, 6 8 time.',
			'Measure 5. Quarter note F 4, eighth note A, quarter note C 5, eighth note A 4.',
			'Measure 6. Dotted quarter note B flat 4 tied to quarter note B flat, eighth note G.',
			'Measure 7. Dotted half note F 4.'
		]);
	});

	it('says a pickup, a fermata, a quarter rest, and a list with a comma before “and”', async () => {
		const headings = await say(HEADINGS, enUS);
		expect(headings[2]).toBe('Pickup, 1 beat. Quarter note A 4.');
		expect(headings.at(-1)).toBe(
			'Measure 9. Quarter note A 4 (staccato), half note D 5 (fermata).'
		);
		expect((await say('M:2/4\nL:1/8\nK:C\n[CEG]2 z2 | c4 |]', enUS))[2]).toBe(
			'Measure 1. Quarter note chord C 4, E, and G, quarter rest.'
		);
	});
});

describe('what languages share', () => {
	it('lists, plurals, capitals and halves, as each language has them', () => {
		expect(list('en-GB', ['A', 'B', 'C'])).toBe('A, B and C');
		expect(list('en-US', ['A', 'B', 'C'])).toBe('A, B, and C');
		expect(plural('en', 1, { one: 'bar', other: 'bars' })).toBe('bar');
		expect(plural('en', 2, { one: 'bar', other: 'bars' })).toBe('bars');
		expect(plural('en', 22, { one: 'st', two: 'nd', few: 'rd', other: 'th' }, 'ordinal')).toBe(
			'nd'
		);
		expect(capitalize('en', 'upper staff')).toBe('Upper staff');
		expect(halves(2.5)).toEqual({ whole: 2, half: true });
	});
});

describe('the words in a tune, drawn', () => {
	const drawn = async (abc: string, options = {}) => toHtml((await scorewrap(options)).draw(abc));
	const TUNE = 'M:3/4\nL:1/4\nK:C\nC D E | F G A | G3 |]\nw: one two three four five six end';

	it('is a figure, its words for screen readers, each bar’s in the bar, and the drawing is not', async () => {
		const html = await drawn(TUNE);
		expect(html).toMatch(
			/^<div class="scorewrap-tune" role="figure" aria-label="Music, 3 bars\." lang="en-GB">/
		);
		expect(html).toMatch(
			/<div class="scorewrap-words"><p data-change="0">Treble clef, C major, 3 4 time\.<\/p><\/div><div class="scorewrap-bars"(?: style="[^"]*")? role="list">/
		);
		const [, music] = html.split('class="scorewrap-bars"');
		const bars = music.split('class="scorewrap-bar"').slice(1);
		expect(bars).toHaveLength(3);
		for (const [n, bar] of bars.entries()) {
			expect(bar).toMatch(/^ style="[^"]*" role="listitem">/);
			expect(bar).toContain(
				`<div class="scorewrap-words"><div data-bar="${n}" data-across="Bar ${n + 1}. {}"><p>Bar ${n + 1}.`
			);
		}
		expect(bars[2]).toContain('“end”');
		// All that's drawn is hidden: each of a bar's parts but its words.
		let list: Element | undefined;
		visit(fromHtml(html, { fragment: true }), 'element', (node: Element) => {
			if (node.properties.role === 'list') list = node;
		});
		for (const bar of list!.children.filter(
			(n): n is Element => n.type === 'element' && n.properties.role === 'listitem'
		)) {
			const parts = bar.children.filter(
				(n) => n.type === 'element' && String(n.properties.className) !== 'scorewrap-words'
			);
			expect(parts.length).toBeGreaterThan(0);
			for (const part of parts)
				expect(part.type === 'element' && part.properties.ariaHidden).toBe('true');
		}
		// Nothing else is said: the clefs beside the lines, and the shapes, are hidden.
		expect(html).toMatch(/<svg class="scorewrap-symbols" aria-hidden="true">/);
		expect(html).toMatch(/<div class="scorewrap-clefs" aria-hidden="true">/);
	});

	it('keeps each note, chord and rest together, with where it is and what it is', async () => {
		const html = await drawn('M:4/4\nL:1/4\nK:G\n[CEG]2 z F | G4 |]\nw: one two three');
		const marked = [...html.matchAll(/<g data-at="([^"]+)" data-said="([^"]+)">/g)].map(
			([, at, said]) => [at, said]
		);
		expect(marked.map(([at]) => at)).toEqual(['0.0.0', '0.0.1', '0.0.2', '1.0.0']);
		expect(marked[1][1]).toBe('Crotchet rest.');
		// Each bar's heading, once, with a slot for a note reached from another bar.
		expect(
			[...html.matchAll(/<div data-bar="\d" data-across="([^"]+)">/g)].map(([, a]) => a)
		).toEqual(['Bar 1. {}', 'Bar 2. {}']);
	});

	it('marks a change with the bar it’s for, and says it just before that bar', async () => {
		const html = await drawn('M:2/4\nL:1/4\nK:C\nC D | E F | [K:G] G A | B c |]');
		expect([...html.matchAll(/<p data-change="(\d)">/g)].map(([, n]) => n)).toEqual(['0', '2']);
		const bars = html.split('class="scorewrap-bars"')[1].split('class="scorewrap-bar"').slice(1);
		expect(bars[2]).toContain(
			'<div class="scorewrap-words"><p data-change="2">Change: G major.</p><div data-bar="2" data-across="Bar 3. {}">'
		);
		// The clef and key beside each line say which bar what they show is from.
		const column = html.split('class="scorewrap-clefs"').slice(1).join('');
		expect(new Set([...column.matchAll(/data-from="(\d)"/g)].map(([, n]) => n))).toEqual(
			new Set(['0', '2'])
		);
	});

	it('says which of how many a voice is, for the explorer, in its list', async () => {
		const html = await drawn(
			'M:2/4\nL:1/4\n%%score {1 | (2 3)}\nV:1\nV:2 clef=bass\nV:3 clef=bass\nK:C\n' +
				'[V:1] c d |\n[V:2] E, G, |\n[V:3] C,2 |'
		);
		expect([...html.matchAll(/<li data-said="([^"]+)">/g)].map(([, said]) => said)).toEqual([
			'Upper staff, 1 of 3: crotchets C 5, D.',
			'Lower staff, voice 1, 2 of 3: crotchets E 3, G.',
			'Lower staff, voice 2, 3 of 3: minim C 3.'
		]);
	});

	it('is in the language asked for, and in its direction', async () => {
		const html = await drawn(TUNE, { language: enUS });
		expect(html).toContain('aria-label="Music, 3 measures." lang="en-US"');
		expect(html).toContain('<p>Measure 1.');
		const rtl = await drawn(TUNE, { language: { ...enGB, lang: 'en-x-test', dir: 'rtl' } });
		expect(rtl).toContain('lang="en-x-test"');
		expect(rtl).toContain('<div data-bar="0" data-across="Bar 1. {}" dir="rtl">');
		expect(rtl).toContain('<p data-change="0" dir="rtl">');
	});
});
