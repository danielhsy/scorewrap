// @vitest-environment jsdom
// Exploring a tune with the keyboard, or a click (interactive.ts, explore.ts), on what's drawn of it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toHtml } from 'hast-util-to-html';
import { scorewrap } from '../src/index.js';
import { press, type ClassName } from '../src/explore.js';
import { explorable } from '../src/interactive.js';

async function render(abc: string, className?: ClassName): Promise<string> {
	return toHtml((await scorewrap({ className })).draw(abc));
}
const TUNE = await render('M:2/4\nL:1/4\nK:C\nC (D | E) F |]');
const VOICES = await render(
	'M:2/4\nL:1/4\n%%score {1 | 2}\nV:1\nV:2 clef=bass\nK:C\n[V:1] c d | e2 |]\n[V:2] C,2 | z G, |]'
);

function page(html: string) {
	document.body.innerHTML = html;
	const tune = document.querySelector<HTMLElement>('[role="figure"]')!;
	tune.tabIndex = 0;
	tune.focus();
	return tune;
}
const heard = () => document.activeElement?.getAttribute('aria-label');
const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const keys = { D: 'ArrowDown', U: 'ArrowUp', L: 'ArrowLeft', R: 'ArrowRight', H: 'Home' };
/** What's read out after each of some keys: "D R" is Down, then Right. */
function walk(tune: HTMLElement, steps: string) {
	return steps.split(' ').map((step) => {
		press(tune, keys[step as keyof typeof keys]);
		return heard();
	});
}
const keydown = (key: string) =>
	document.activeElement!.dispatchEvent(
		new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
	);
/** A plain click, as a browser makes one: its press, the focus it gives, and the click. */
function click(on: Element, times = 1) {
	const tune = on.closest<HTMLElement>('[tabindex]')!;
	for (let detail = 1; detail <= times; detail++) {
		const at = { bubbles: true, cancelable: true, button: 0, detail };
		on.dispatchEvent(new MouseEvent('mousedown', at));
		tune.focus();
		on.dispatchEvent(new MouseEvent('mouseup', at));
		on.dispatchEvent(new MouseEvent('click', at));
	}
	if (times === 2) on.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
}

afterEach(() => {
	document.body.innerHTML = '';
});

describe('a tune explored with the keyboard', () => {
	it('goes into what it’s set in and its bars, then a bar’s notes, saying each', () => {
		expect(walk(page(TUNE), 'D R D R')).toEqual([
			'Treble clef, C major, 2 4 time.',
			'Bar 1. Crotchets C 4, D (slur starts).',
			'Crotchet C 4.',
			'Crotchet D 4, slur starts.'
		]);
	});

	it('goes on from note to note into the next bar, or the one before, and says which', () => {
		expect(walk(page(TUNE), 'D R D R R R L L')).toEqual([
			'Treble clef, C major, 2 4 time.',
			'Bar 1. Crotchets C 4, D (slur starts).',
			'Crotchet C 4.',
			'Crotchet D 4, slur starts.',
			'Bar 2. Crotchet E 4, slur ends.',
			'Crotchet F 4.',
			'Crotchet E 4, slur ends.',
			'Bar 1. Crotchet D 4, slur starts.'
		]);
	});

	it('goes into a bar’s staves, saying which of how many, and on in the same staff', () => {
		expect(walk(page(VOICES), 'D R D R D R R U')).toEqual([
			'Upper staff treble clef, lower staff bass clef, C major, 2 4 time.',
			'Bar 1.',
			'Upper staff, 1 of 2: crotchets C 5, D.',
			'Lower staff, 2 of 2: minim C 3.',
			'Minim C 3.',
			'Bar 2. Crotchet rest.',
			'Crotchet G 3.',
			'Lower staff, 2 of 2: crotchet rest, crotchet G 3.'
		]);
	});

	it('says where it is again where there’s nowhere to go, and Home is the whole tune', () => {
		expect(walk(page(TUNE), 'D L U U H')).toEqual([
			'Treble clef, C major, 2 4 time.',
			'Treble clef, C major, 2 4 time.',
			'Music, 2 bars.',
			'Music, 2 bars.',
			'Music, 2 bars.'
		]);
	});

	it('reads out one element at a time, focused, then gives the tune back as it was', async () => {
		const tune = page(TUNE);
		const before = tune.innerHTML;
		walk(tune, 'D R D');
		// The one before goes once the new one is read.
		await settle(150);
		const read = tune.querySelectorAll('[aria-label]');
		expect(read).toHaveLength(1);
		expect(read[0]).toBe(document.activeElement);
		// The tune isn't a figure meanwhile, nor in the Tab order: what's in it is.
		expect(tune.getAttribute('role')).toBeNull();
		expect(tune.tabIndex).toBe(-1);
		expect('exploring' in tune.dataset).toBe(true);

		press(tune, 'Escape');
		expect(document.activeElement).toBe(tune);
		expect(tune.innerHTML).toBe(before);
		expect(tune.getAttribute('role')).toBe('figure');
		expect(tune.getAttribute('aria-label')).toBe('Music, 2 bars.');
		expect(tune.tabIndex).toBe(0);
		expect('exploring' in tune.dataset).toBe(false);
	});

	it('stops when focus leaves the tune', () => {
		const tune = page(TUNE + '<button>Next</button>');
		walk(tune, 'D R');
		document.querySelector('button')!.focus();
		expect(tune.getAttribute('role')).toBe('figure');
		expect(tune.querySelector('[aria-label]')).toBeNull();
	});

	it('works with the classes named as they were drawn', async () => {
		const named: ClassName = (name) => `music-${name}`;
		const tune = page(await render('M:2/4\nL:1/4\nK:C\nC D | E F |]', named));
		const stop = explorable({ className: named });
		tune.blur();
		tune.focus();
		await vi.waitFor(() => expect(heard()).toBe('Music, 2 bars.'));
		keydown('ArrowDown');
		keydown('ArrowRight');
		await vi.waitFor(() => expect(heard()).toBe('Bar 1. Crotchets C 4, D.'));
		stop();
	});
});

describe('the explorer on a page', () => {
	it('puts tunes in the Tab order, and explores one reached by it, whole', async () => {
		document.body.innerHTML = TUNE;
		const stop = explorable();
		const tune = document.querySelector<HTMLElement>('[role="figure"]')!;
		expect(tune.tabIndex).toBe(0);
		tune.focus();
		await vi.waitFor(() => expect(heard()).toBe('Music, 2 bars.'));
		keydown('ArrowDown');
		await vi.waitFor(() => expect(heard()).toBe('Treble clef, C major, 2 4 time.'));
		stop();
	});

	it('keeps keys pressed while the explorer loads, in turn', async () => {
		document.body.innerHTML = TUNE;
		const stop = explorable();
		const tune = document.querySelector<HTMLElement>('[role="figure"]')!;
		tune.focus();
		for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown'])
			tune.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		await vi.waitFor(() => expect(heard()).toBe('Crotchet C 4.'));
		stop();
	});

	it('gives a tune focus back on Escape, without exploring it again', async () => {
		document.body.innerHTML = TUNE;
		const stop = explorable();
		const tune = document.querySelector<HTMLElement>('[role="figure"]')!;
		tune.focus();
		await vi.waitFor(() => expect(heard()).toBe('Music, 2 bars.'));
		keydown('Escape');
		await vi.waitFor(() => expect(document.activeElement).toBe(tune));
		await settle();
		expect(document.activeElement).toBe(tune);
		expect('exploring' in tune.dataset).toBe(false);
		stop();
	});

	it('only focuses a tune clicked, leaving the page’s keys alone, and a click stops exploring', async () => {
		document.body.innerHTML = TUNE;
		const stop = explorable();
		const tune = document.querySelector<HTMLElement>('[role="figure"]')!;
		click(tune.querySelector('[data-at="0.0.0"]')!);
		await settle();
		expect(document.activeElement).toBe(tune);
		expect('exploring' in tune.dataset).toBe(false);
		const key = new KeyboardEvent('keydown', {
			key: 'ArrowRight',
			bubbles: true,
			cancelable: true
		});
		tune.dispatchEvent(key);
		expect(key.defaultPrevented).toBe(false);

		keydown('ArrowDown');
		await vi.waitFor(() => expect('exploring' in tune.dataset).toBe(true));
		click(tune.querySelector('[data-at="1.0.0"]')!);
		await settle();
		expect('exploring' in tune.dataset).toBe(false);
		expect(document.activeElement).toBe(tune);
		stop();
	});

	it('explores from what’s clicked, if clicks are to: a note, a bar, or the whole', async () => {
		document.body.innerHTML = VOICES + TUNE;
		const stop = explorable({ click: true });
		const [voices, tune] = document.querySelectorAll<HTMLElement>('[role="figure"]');
		click(tune.querySelector('[data-at="1.0.1"]')!);
		await vi.waitFor(() => expect(heard()).toBe('Crotchet F 4.'));
		// And on from there.
		keydown('ArrowLeft');
		await vi.waitFor(() => expect(heard()).toBe('Crotchet E 4, slur ends.'));

		click(voices.querySelector('[data-at="1.1.1"]')!);
		await vi.waitFor(() => expect(heard()).toBe('Crotchet G 3.'));
		keydown('ArrowUp');
		await vi.waitFor(() =>
			expect(heard()).toBe('Lower staff, 2 of 2: crotchet rest, crotchet G 3.')
		);

		const [, second] = voices.querySelectorAll('.scorewrap-bar');
		click(second);
		await vi.waitFor(() => expect(heard()).toBe('Bar 2.'));
		click(second, 2);
		await vi.waitFor(() => expect(heard()).toBe('Music, 2 bars.'));
		stop();
	});
});
