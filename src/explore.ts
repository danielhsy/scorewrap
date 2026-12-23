// Moving through a tune as through a formula, the way MathJax's explorer does: Down goes into what's
// focused, Up comes out, Left and Right go to the one before or after, Home goes back to the whole
// tune, and Escape stops. A tune is its bars (with what it's set in first); a bar is its notes, or,
// with several staves or voices, each of those, then their notes. Among notes, Left and Right go on into
// the bar before or after. What's reached is read out, and highlighted.
//
// It's all in the page already (draw.ts): each bar's words in the bar, and each note's on its drawing,
// with where it is; and what the explorer says that the words don't, in the tune's language. Nothing is
// drawn again, and no words are made here. While a tune is explored, it has one more element, focused,
// whose label is what's read out, as MathJax has.
//
// This is fetched when it's first needed (interactive.ts).
import { SLOT } from './slot.js';

/** How the classes on what's drawn are named, as they were drawn: given "bar", say. */
export type ClassName = (name: string) => string;
const DEFAULT: ClassName = (name) => `scorewrap-${name}`;

/** Something in a tune that can be reached: what's said of it, what's highlighted, what's in it. */
interface Part {
	said: string;
	/** As it's said reached from another bar, with which bar it's in. */
	across?: string;
	shows: Element[];
	/** Or where it is, worked out when it's shown. */
	box?: () => DOMRect;
	parts: Part[];
	/** A bar's number in the tune, and whether its parts are voices; or which bar a change is for. */
	bar?: number;
	voiced?: boolean;
	change?: number;
}

interface Exploring {
	/** Where it is: which part, at each level down. */
	path: number[];
	score: Part;
	label: string;
	role: string;
	tabIndex: number;
	/** What's been read out, and isn't gone yet: the last is what's focused. */
	spoken: HTMLElement[];
	highlights: HTMLElement[];
	name: ClassName;
	stop: () => void;
}
const exploring = new WeakMap<HTMLElement, Exploring>();

// As MathJax does: what screen readers on each system take as something whose label is read out, and
// moved through with keys of its own. Its role isn't announced.
const SYSTEM = /Win/.test(navigator.platform)
	? 'Windows'
	: /Mac|iP/.test(navigator.platform)
		? 'Mac'
		: 'Unix';
const NONE = '\u0091';

const textOf = (item: Element | null) => item?.textContent?.trim() ?? '';
const itemsOf = (list: Element | null | undefined) =>
	[...(list?.children ?? [])].filter((e): e is HTMLElement => e.tagName === 'LI');

/** The tune and its parts, from the words in it, and the notes on its drawing. */
function read(tune: HTMLElement, label: string, name: ClassName): Part {
	const notesAt = (bar: string, voice: number, across?: string): Part[] =>
		[...tune.querySelectorAll<SVGElement>(`[data-at^="${bar}.${voice}."]`)]
			.sort((a, b) => Number(a.dataset.at!.split('.')[2]) - Number(b.dataset.at!.split('.')[2]))
			.map((note) => ({
				said: note.dataset.said ?? '',
				// (Not with replace(), which would take a "$" in the words as its own.)
				across: across?.split(SLOT).join(note.dataset.said ?? ''),
				shows: [note],
				parts: []
			}));
	const items = tune.querySelectorAll<HTMLElement>('[data-change], [data-bar]');
	const bars = [...items].map((item): Part => {
		const bar = item.dataset.bar;
		const said = textOf(bar === undefined ? item : item.querySelector('p'));
		if (bar === undefined) {
			// What it's set in, or a change: its clefs, keys and time, where it happens (not again at
			// the start of the next line). Those it starts in are at the start of its first line.
			const change = item.dataset.change;
			const signs = [...tune.querySelectorAll(`[data-sign="${change}"]`)].filter(
				(sign) => change && !sign.closest(`.${name('clefs')}`)
			);
			const first = tune.querySelector('[data-sign="start"]');
			const start = change === '0' && first ? [first.querySelector('use') ?? first] : [];
			return {
				said,
				shows: [...start, ...signs].filter(Boolean),
				parts: [],
				change: Number(change)
			};
		}
		const voices = itemsOf(item.querySelector('ul'));
		const across = item.dataset.across;
		const parts = voices.length
			? voices.map((voice, v) => {
					const notes = notesAt(bar, v, across);
					// Said with which of how many it is, so that one landed on is known not to be all.
					return {
						said: voice.dataset.said ?? textOf(voice),
						shows: notes.flatMap((n) => n.shows),
						parts: notes
					};
				})
			: notesAt(bar, 0, across);
		const box = item.closest(`.${name('bar')}`);
		return {
			said,
			shows: [],
			box: box ? () => barBox(box, bar, name) : undefined,
			parts,
			bar: Number(bar),
			voiced: voices.length > 0
		};
	});
	// The whole tune, as MathJax highlights a whole formula.
	return { said: label, shows: [], box: () => tune.getBoundingClientRect(), parts: bars };
}

/**
 * Where a bar is: across, from its start (past a clef, key or time there, which is what the tune's set
 * in) to its end, or to a change it shows for the next bar; down, its staff and whatever's drawn above
 * or below it.
 */
function barBox(box: Element, bar: string, name: ClassName): DOMRect {
	const staff = box.querySelector(`.${name('staff')} use`);
	const notes = [...box.querySelectorAll(`[data-at^="${bar}."]`)].map((e) =>
		e.getBoundingClientRect()
	);
	const inside = [...(staff ? [staff.getBoundingClientRect()] : []), ...notes];
	const first = Math.min(...notes.map((r) => r.left));
	const start = box.getBoundingClientRect().left;
	const [top, bottom] = [
		Math.min(...inside.map((r) => r.top)),
		Math.max(...inside.map((r) => r.bottom))
	];
	// Including one drawn from the column of clefs, in room the bar leaves for it at a line's start.
	const tune = box.closest(`.${name('tune')}`) ?? box;
	const before = [...tune.querySelectorAll('[data-sign]')]
		.map((sign) => sign.getBoundingClientRect())
		.filter((r) => r.right > start && r.right <= first && r.top < bottom && r.bottom > top)
		.map((r) => r.right);
	const left = Math.max(start, ...before);
	const { right } = box.getBoundingClientRect();
	const next = [...box.querySelectorAll<SVGElement>('[data-sign]')]
		.filter((sign) => Number(sign.dataset.sign) > Number(bar))
		.map((sign) => sign.getBoundingClientRect().left);
	const end = Math.min(right, ...next);
	return new DOMRect(left, top, end - left, bottom - top);
}

const partAt = (score: Part, path: number[]) => path.reduce((part, i) => part.parts[i], score);

/** Reads something out: a new element, focused, as MathJax does, so that it's read however it's reached. */
function speak(tune: HTMLElement, state: Exploring, said: string) {
	const speech = document.createElement('span');
	speech.className = state.name('speech');
	speech.tabIndex = 0;
	speech.setAttribute(
		'role',
		SYSTEM === 'Unix' ? 'tree' : SYSTEM === 'Windows' ? 'img' : 'application'
	);
	speech.setAttribute('aria-label', said);
	speech.setAttribute('aria-roledescription', NONE);
	let added = speech;
	if (SYSTEM === 'Windows') {
		added = document.createElement('span');
		added.setAttribute('role', 'application');
		added.setAttribute('aria-roledescription', NONE);
		added.append(speech);
	}
	tune.append(added);
	// Not scrolled to: it's as wide as the tune, at its start. What's highlighted is (mark()).
	speech.focus({ preventScroll: true });
	const old = state.spoken.at(-1);
	state.spoken.push(added);
	if (old)
		setTimeout(() => {
			old.remove();
			state.spoken = state.spoken.filter((e) => e !== old);
		}, 100);
}

/** Highlights what's reached: a box around it on each line it's on. */
function mark(tune: HTMLElement, state: Exploring) {
	for (const box of state.highlights) box.remove();
	const part = partAt(state.score, state.path);
	const rects = [
		...part.shows.map((e) => e.getBoundingClientRect()),
		...(part.box ? [part.box()] : [])
	]
		.filter((r) => r.width || r.height)
		.sort((a, b) => a.top - b.top);
	// Those side by side are one.
	const lines: { left: number; top: number; right: number; bottom: number }[] = [];
	for (const { left, top, right, bottom } of rects) {
		const line = lines.find((l) => top < l.bottom && bottom > l.top);
		if (!line) lines.push({ left, top, right, bottom });
		else
			Object.assign(line, {
				left: Math.min(line.left, left),
				top: Math.min(line.top, top),
				right: Math.max(line.right, right),
				bottom: Math.max(line.bottom, bottom)
			});
	}
	// In the tune's own place, which scrolls with it, and within it, so that a box at a line's end
	// doesn't make it scroll. (Measured on the screen, so set as it is there.)
	const at = tune.getBoundingClientRect();
	const [wide, tall] = [tune.scrollWidth, tune.scrollHeight];
	const boxes = lines.map((line) => ({
		left: Math.max(line.left - at.left + tune.scrollLeft - 2, 0),
		top: Math.max(line.top - at.top + tune.scrollTop - 2, 0),
		right: Math.min(line.right - at.left + tune.scrollLeft + 2, wide),
		bottom: Math.min(line.bottom - at.top + tune.scrollTop + 2, tall)
	}));
	state.highlights = boxes.map(({ left, top, right, bottom }) => {
		const box = document.createElement('span');
		box.className = state.name('highlight');
		box.setAttribute('aria-hidden', 'true');
		Object.assign(box.style, {
			left: `${left}px`,
			top: `${top}px`,
			width: `${right - left}px`,
			height: `${bottom - top}px`
		});
		tune.append(box);
		return box;
	});
	// A bar wider than the page scrolls: to what's highlighted, if it's out of sight. (By hand: the
	// tune, and not the page, which scrollIntoView() would move too, as older browsers do it.)
	const [first] = boxes;
	if (first) {
		const shown = tune.clientWidth;
		if (first.right > tune.scrollLeft + shown) tune.scrollLeft = first.right - shown;
		if (first.left < tune.scrollLeft) tune.scrollLeft = first.left;
	}
}

function start(tune: HTMLElement, name: ClassName): Exploring {
	const label = tune.getAttribute('aria-label') ?? '';
	const role = tune.getAttribute('role') ?? 'figure';
	const state: Exploring = {
		path: [],
		score: read(tune, label, name),
		label,
		role,
		tabIndex: tune.tabIndex,
		spoken: [],
		highlights: [],
		name,
		stop: () => {}
	};
	// The tune is no longer the figure: its parts are read out instead.
	tune.removeAttribute('role');
	tune.removeAttribute('aria-label');
	tune.tabIndex = -1;
	tune.dataset.exploring = '';

	const away = (event: FocusEvent) => {
		if (!(event.relatedTarget instanceof Node && tune.contains(event.relatedTarget))) stop(tune);
	};
	const resize = () => mark(tune, state);
	tune.addEventListener('focusout', away);
	addEventListener('resize', resize);
	state.stop = () => {
		tune.removeEventListener('focusout', away);
		removeEventListener('resize', resize);
	};
	exploring.set(tune, state);
	return state;
}

/** Stops exploring a tune, and gives it back focus if it's to keep it. */
export function stop(tune: HTMLElement, refocus = false) {
	const state = exploring.get(tune);
	if (!state) return;
	exploring.delete(tune);
	state.stop();
	for (const spoken of state.spoken) spoken.remove();
	for (const box of state.highlights) box.remove();
	tune.setAttribute('role', state.role);
	tune.setAttribute('aria-label', state.label);
	tune.tabIndex = state.tabIndex;
	delete tune.dataset.exploring;
	if (refocus) tune.focus({ preventScroll: true });
}

/** The next note on in the same voice, past the end of a bar: in the bar after (or before), first (or last). */
function across(score: Part, path: number[], by: 1 | -1): number[] | null {
	const [bar, ...rest] = path;
	for (let b = bar + by; b >= 0 && b < score.parts.length; b += by) {
		const next = score.parts[b];
		if (next.bar === undefined) continue;
		const voice = rest.length === 2 ? next.parts[rest[0]] : next;
		if (!voice?.parts.length) return null;
		const note = by === 1 ? 0 : voice.parts.length - 1;
		return rest.length === 2 ? [b, rest[0], note] : [b, note];
	}
	return null;
}

function show(tune: HTMLElement, state: Exploring, said: string) {
	speak(tune, state, said);
	mark(tune, state);
}

/** What a key does in a tune: Down, Up, Left, Right, Home or Escape. */
export function press(tune: HTMLElement, key: string, name: ClassName = DEFAULT) {
	if (key === 'Escape') return stop(tune, true);
	const state = exploring.get(tune) ?? start(tune, name);
	const { score, path } = state;
	const here = partAt(score, path);
	let next: number[] | null = null;
	let crossed = false;
	if (key === 'Home') next = [];
	else if (key === 'ArrowDown') next = here.parts.length ? [...path, 0] : null;
	else if (key === 'ArrowUp') next = path.length ? path.slice(0, -1) : null;
	else if (path.length) {
		const by = key === 'ArrowRight' ? 1 : -1;
		const i = path.at(-1)! + by;
		const siblings = partAt(score, path.slice(0, -1)).parts;
		if (i >= 0 && i < siblings.length) next = [...path.slice(0, -1), i];
		else if (!here.parts.length && path.length > 1) {
			next = across(score, path, by);
			crossed = next !== null;
		}
	}
	// Nowhere to go: it says where it is again.
	if (next) state.path = next;
	const part = partAt(score, state.path);
	show(tune, state, crossed ? (part.across ?? part.said) : part.said);
}

/** Whether a box has a point in it. (Not one that isn't drawn, which has no size.) */
const holds = (box: DOMRect, { x, y }: { x: number; y: number }) =>
	box.width > 0 &&
	box.height > 0 &&
	box.left <= x &&
	x <= box.right &&
	box.top <= y &&
	y <= box.bottom;

/**
 * Where something clicked is: a note, a bar, a clef, key or time where it changes; or the whole tune.
 * A note is the one clicked on, or, as MathJax finds a part, the smallest whose box the click is in.
 */
function pathTo(
	tune: HTMLElement,
	score: Part,
	target: Element,
	name: ClassName,
	point?: { x: number; y: number }
): number[] {
	const bars = score.parts;
	const around = point
		? [...tune.querySelectorAll<SVGElement>('[data-at]')]
				.map((note) => ({ note, box: note.getBoundingClientRect() }))
				.filter(({ box }) => holds(box, point))
				.sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)
		: [];
	const note = target.closest<SVGElement>('[data-at]') ?? around[0]?.note;
	if (note) {
		const [bar, voice, n] = note.dataset.at!.split('.').map(Number);
		const b = bars.findIndex((part) => part.bar === bar);
		if (b >= 0) return bars[b].voiced ? [b, voice, n] : [b, n];
	}
	// A clef, key or time where it changes; or at a line's start, from the column (which clicks go
	// through), what it's set in from there.
	const sign = target.closest<SVGElement>('[data-sign]')?.dataset.sign;
	const line = point
		? [...tune.querySelectorAll<SVGElement>('[data-from]')].find((clef) =>
				holds(clef.getBoundingClientRect(), point)
			)
		: undefined;
	const from = sign && sign !== 'start' ? sign : line?.dataset.from;
	if (from !== undefined) {
		const b = bars.findIndex((part) => part.change === Number(from));
		if (b >= 0) return [b];
	}
	const box = target.closest(`.${name('bar')}`);
	const words = box?.querySelector<HTMLElement>('[data-bar]');
	if (words) {
		const b = bars.findIndex((part) => part.bar === Number(words.dataset.bar));
		if (b >= 0) return [b];
	}
	return [];
}

/** Explores a tune from what's been clicked in it, and where. */
export function reach(
	tune: HTMLElement,
	target: Element,
	name: ClassName = DEFAULT,
	point?: { x: number; y: number }
) {
	const state = exploring.get(tune) ?? start(tune, name);
	state.path = pathTo(tune, state.score, target, name, point);
	show(tune, state, partAt(state.score, state.path).said);
}
