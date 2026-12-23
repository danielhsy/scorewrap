import { fromHtml } from 'hast-util-from-html';
import { toText } from 'hast-util-to-text';
import { SKIP, visit } from 'unist-util-visit';
import type { Element, ElementContent, Properties, Text } from 'hast';
import {
	endingsIn,
	findMei,
	onsetsIn,
	gracesIn,
	readAbc,
	readTempo,
	startsIn,
	writeMei,
	type Ending,
	type Mei,
	type Tempo
} from './abc.js';
import { describeMusic, type Bar } from './words/describe.js';
import { enGB } from './words/en-gb.js';
import type { Language } from './words/language.js';

// Draws music as SVG in the page: no script and no music font (the symbols are drawn as shapes), in
// the colour of the text around it. At build time, or on a server.
//
// Verovio sets each tune on one long line, which is then cut up so that it wraps like text
// (scorewrap.css):
// - each bar is a box, and the boxes wrap. In a bar, each note (or notes of several voices that
//   overlap) is a drawing of its own, with gaps between that stretch, over staff lines that stretch
//   too, so lines come out full. They stretch as they're apart, as if the music were drawn wider;
// - a beamed group is in a box of its own, its beams drawn once and stretched with it, so they stay
//   straight and at its stems;
// - a line needs a clef and key at its start, and CSS can't tell which bar starts one. So they're in
//   a column beside the bars, once for each line there could be, and those not needed are cut off.
//   Where the clef, key or time changes, the column changes too: see column();
// - what goes over several of these (ties, slurs, hairpins, an ending's bracket) is drawn over each
//   piece and gap it covers, so it stretches and wraps with them. Only a slur where it's steep would
//   show the joins, so the notes there stay together, up to the bar line;
// Everything is sized in em. Screen readers get the music in words instead (words/), each bar's in the
// bar: a screen reader goes through the tune's bars.

// What the classes it draws with start with, as are the ids of what it defines.
const CLASS = 'scorewrap-';

// The music's size: this many of Verovio's units to one em. Its staff is 720 high, so 1.6em here.
const EM = 450;
// Around a line of music: above, and below the words (their descenders, and the next line).
const ABOVE = 60;
const BELOW = 330;
// A line may be squeezed to fit another bar: the room after each note, to this much of it.
const SHRINK = 0.6;
// What a note keeps after it, past what's drawn, however much it's squeezed.
const CLEAR = 30;
// The staff's lines, a little thicker than Verovio's 13, which fade at this size.
const STAFF_LINE = 18;
// Words are measured in Verovio's own Times and drawn in the page's serif, which runs a little wider.
const WORD_SIZE = 0.92;
// The size symbols are drawn at, but for a few, like grace notes.
const SYMBOL_SIZE = '0.72';
// An ending's bracket: its line, how far it stops short of the bar at each end, and its number.
const BRACKET = { line: 18, inset: 30, size: 380, indent: 80, drop: 330 };
// About how wide a gap is, stretched: for whether a slur is too steep to go over one.
const GAP = 120;
// How much the line is taken to stretch, for how much of what goes over a gap (a beam, a slur, a
// hairpin) is drawn in it: as a share of what's before the gap, which grows that much more.
const STRETCH = 0.3;
// How far what goes over a join is drawn past it, so that it leaves no seam.
const OVERLAP = 20;
// Two stems further apart than this, held together, can't both stay at a beam that stretches.
const STEMS_APART = 120;
// Steeper than this, a slur doesn't go over a gap.
const STEEP = 1 / 4;
// The room at the start of a bar for the end of a tie from the last one, in case it starts a line.
const TIE_ROOM = 120;
// How far the staff goes on past a change of time shown at the end of a line.
const WARNING_END = 90;
// The note in a metronome mark: its size, the space around it, and how far its middle is above the line.
const BEAT = { size: 0.6, space: 110, rise: 55, height: 700 };
// How far a spread chord's line reaches left of where Verovio says it is, and the width of the sign
// that lets the pedal go.
const SPREAD = 150;
const PEDAL_UP = 310;
// How far a finger moves away from a stem that goes past it.
const FINGER = 45;

// How close the notes are, and in a tune with words, which need more room.
const SPACING = { notes: 0.2, words: 0.25 };

type Toolkit = import('verovio/esm').VerovioToolkit;
let toolkit: Promise<Toolkit> | undefined;

// Loaded only when a page has music.
function loadToolkit(): Promise<Toolkit> {
	toolkit ??= (async () => {
		const { default: createModule } = await import('verovio/wasm');
		const { VerovioToolkit } = await import('verovio/esm');
		const module = await createModule();
		module.cwrap('enableLog', null, ['number'])(0);
		const tk = new VerovioToolkit(module);
		tk.setOptions({
			adjustPageWidth: true,
			adjustPageHeight: true,
			pageHeight: 60000,
			noJustification: true,
			pageMarginTop: 0,
			pageMarginBottom: 0,
			pageMarginLeft: 0,
			pageMarginRight: 0,
			header: 'none',
			footer: 'none',
			svgViewBox: true,
			// As close as it reads well; the gaps open up from there.
			spacingNonLinear: 0.6,
			lyricWordSpace: 2.4,
			lyricSize: 4,
			// Which note each of these is on.
			svgAdditionalAttribute: [
				'arpeg',
				'dynam',
				'fermata',
				'fing',
				'harm',
				'mordent',
				'pedal',
				'repeatMark',
				'slur',
				'tie',
				'trill',
				'turn'
			]
				.map((mark) => `${mark}@startid`)
				.concat('slur@endid', 'tie@endid')
		});
		return tk;
	})();
	return toolkit;
}

const isElement = (n: ElementContent): n is Element => n.type === 'element';
/** Every element of one kind, at any depth. */
function findAll(root: Element, kind: string): Element[] {
	const found: Element[] = [];
	visit(root, 'element', (e) => {
		if (isKind(e, kind)) found.push(e);
	});
	return found;
}
const findNote = (node: Element, id: string): Element[] =>
	node.properties.id === id ? [node] : elementsOf(node).flatMap((e) => findNote(e, id));
const hasId = (node: Element, id: string): boolean =>
	node.properties.id === id || elementsOf(node).some((e) => hasId(e, id));
const elementsOf = (n: Element) => n.children.filter(isElement);
const classesOf = (n: Element) => ([] as unknown[]).concat(n.properties.className ?? []).join(' ');
const isKind = (n: Element, ...names: string[]) =>
	names.some((name) => classesOf(n).split(' ').includes(name));
const el = (tagName: string, properties: Properties, children: ElementContent[] = []): Element => ({
	type: 'element',
	tagName,
	properties,
	children
});
const em = (units: number) => `${Math.round((units / EM) * 1000) / 1000}em`;

/** The shapes of the symbols, by their codes, and those the page uses, at each size, by their ids. */
interface Symbols {
	shapes: Map<string, string>;
	used: Map<string, Element>;
}

/** A symbol where it's used. It's defined, at its size, once in the page. */
function symbolAt({ xLinkHref, transform }: Properties, { shapes, used }: Symbols): Element {
	const code = String(xLinkHref).slice(1).split('-')[0];
	const [x, y, size] = String(transform).match(/-?[\d.]+/g)!;
	const id = `scorewrap-${code}${size === SYMBOL_SIZE ? '' : `-${size.replace('.', '')}`}`;
	if (!used.has(id)) {
		const transform = `scale(${size},-${size})`;
		used.set(id, el('path', { id, transform, d: shapes.get(code)! }));
	}
	return el('use', { xLinkHref: `#${id}`, x, y });
}

/** Moves a drawing. In place, with whole numbers: notes that look the same are then written the same. */
function move(node: Element, dx: number, dy: number): Element {
	const p = node.properties;
	const by = (n: string, d: number) => String(Math.round(Number(n) + d));
	/** Numbers that go x, y, x, y. */
	const pairs = (list: string) => {
		let i = 0;
		return list.replace(/-?[\d.]+/g, (n) => by(n, i++ % 2 ? dy : dx));
	};
	for (const name of ['x', 'cx']) if (name in p) p[name] = by(String(p[name]), dx);
	for (const name of ['y', 'cy']) if (name in p) p[name] = by(String(p[name]), dy);
	if (p.points) p.points = pairs(String(p.points));
	if (p.d)
		p.d = String(p.d)
			.replace(/([A-Z])([^A-Z]*)/g, (_, command: string, list: string) => {
				if (command === 'H') return `H${by(list, dx)}`;
				if (command === 'V') return `V${by(list, dy)}`;
				return command + pairs(list.trim());
			})
			.trim();
	if (p.transform)
		p.transform = String(p.transform).replace(
			/translate\(([^)]*)\)/,
			(_, at) => `translate(${pairs(at)})`
		);
	// What's turned is turned around its own place.
	if (/^rotate/.test(String(p.transform)))
		p.transform = String(p.transform).replace(/ (.*)\)/, (_, at) => ` ${pairs(at)})`);
	if (!/translate/.test(String(p.transform)))
		elementsOf(node).forEach((child) => move(child, dx, dy));
	return node;
}

/** The words, for screen readers: what the tune's set in, and those of the bars in each box. */
interface Words {
	start: ElementContent[];
	bars: (bars: number[]) => ElementContent[];
}
/**
 * Where each note, chord and rest is in the words (its bar, voice, and place: "3.1.2"), and what it
 * is; and which bar each clef, key and time is for. By their ids in the drawing.
 */
type Labels = Map<string, { at: string; said: string } | { sign: string }>;

/**
 * Verovio's drawing without what only an editor needs: its ids, classes and groups. But what's
 * labelled is kept together, and labelled.
 */
function tidy(nodes: ElementContent[], symbols: Symbols, labels?: Labels): ElementContent[] {
	return nodes.filter(isElement).flatMap((node): ElementContent[] => {
		const { tagName, properties: p } = node;
		const label = labels?.get(String(p.id));
		if (label) {
			const children = tidy([{ ...node, properties: { ...p, id: undefined } }], symbols, labels);
			const data =
				'sign' in label ? { dataSign: label.sign } : { dataAt: label.at, dataSaid: label.said };
			return [el('g', data, children)];
		}

		// A word: one line of text in nested <tspan>s, each with its own size.
		if (tagName === 'text') {
			const word = toText(node).trim();
			let size = 0;
			visit(node, 'element', (e) => {
				size = parseFloat(String(e.properties.fontSize ?? '')) || size;
			});
			const { x, y, textAnchor } = p;
			const fontSize = String(Math.round(size * WORD_SIZE));
			const text: Text = { type: 'text', value: word };
			return word ? [el('text', { x, y, textAnchor, fontSize, stroke: 'none' }, [text])] : [];
		}

		const properties = Object.fromEntries(
			Object.entries(p).filter(([k]) => k !== 'id' && k !== 'className' && !k.startsWith('data'))
		);
		if (tagName === 'use') return [symbolAt(p, symbols)];
		const children = tidy(node.children, symbols, labels);
		if (tagName === 'g' && !properties.transform) return children;
		return [el(tagName, properties, children)];
	});
}

/** Where a drawing starts and ends, across; words only count for where they start. */
function reach(node: Element, skip?: (e: Element) => boolean): [number, number] {
	let left = Infinity;
	let right = -Infinity;
	visit(node, 'element', (e) => {
		if (skip?.(e)) return SKIP;
		const p = e.properties;
		const xs: number[] = [];
		if (e.tagName === 'use') xs.push(parseFloat(String(p.transform).replace('translate(', '')));
		else if (e.tagName === 'ellipse')
			xs.push(Number(p.cx) - Number(p.rx), Number(p.cx) + Number(p.rx));
		else if (e.tagName === 'rect') xs.push(Number(p.x), Number(p.x) + Number(p.width));
		else if (e.tagName === 'path' || e.tagName === 'polygon') {
			const numbers = String(p.d ?? p.points).match(/-?[\d.]+/g) ?? [];
			xs.push(...numbers.filter((_, i) => i % 2 === 0).map(Number));
		} else if (e.tagName === 'text' && p.textAnchor !== 'middle')
			left = Math.min(left, Number(p.x));
		left = Math.min(left, ...xs);
		right = Math.max(right, ...xs);
	});
	return [left, right];
}

/** How far right a drawing goes, its symbols' shapes included. */
function rightOf(node: Element, { shapes }: Symbols): number {
	let right = reach(node)[1];
	visit(node, 'element', (e) => {
		if (e.tagName !== 'use') return;
		const code = String(e.properties.xLinkHref).slice(1).split('-')[0];
		const [x, , size] = String(e.properties.transform)
			.match(/-?[\d.]+/g)!
			.map(Number);
		const xs = (shapes.get(code)?.match(/-?[\d.]+/g) ?? []).filter((_, i) => i % 2 === 0);
		right = Math.max(right, x + Math.max(0, ...xs.map(Number)) * size);
	});
	return right;
}

/** A stretch of the line, drawn whole: a note, a beamed group, a bar line. */
interface Piece {
	bar: number;
	kind: 'note' | 'sign' | 'barline';
	from: number;
	nodes: Element[];
	/** When it starts, in its bar. */
	onset?: number;
}

/** What's at the start of a line from one bar on: its clefs and keys, and where they end. */
interface Start {
	bar: number;
	drawing: Element;
}

/** The hyphens after a syllable, taken out of its note to sit midway to the next one. */
function takeHyphens(item: Element, before: number): Element[] {
	const [, right] = reach(item);
	const isAfter = (e: ElementContent) =>
		e.type === 'element' &&
		e.tagName === 'text' &&
		e.properties.textAnchor === 'middle' &&
		toText(e).trim() === '-' &&
		Number(e.properties.x) > right &&
		Number(e.properties.x) + 15 < before;
	const found: Element[] = [];
	visit(item, 'element', (e) => {
		found.push(...(e.children.filter(isAfter) as Element[]));
		e.children = e.children.filter((child) => !isAfter(child));
	});
	return found;
}

/** What goes over several notes: a tie, a slur, a hairpin. `draw` draws a part of it, in fractions, from x to x. */
interface Span {
	left: number;
	right: number;
	draw: (part: [number, number], from: number, to: number) => Element;
	/** Whether it's too steep, at one place in the line, for a gap. */
	isSteep?: (x: number) => boolean;
	isTie?: boolean;
}

const isPolygon = (node: ElementContent) => node.type === 'element' && node.tagName === 'polygon';
const numbersIn = (value: unknown) => (String(value).match(/-?[\d.]+/g) ?? []).map(Number);
const line = (d: string) => el('path', { d, fill: 'none', strokeWidth: String(BRACKET.line) });
const point = (x: number, y: number) => `${Math.round(x)} ${Math.round(y)}`;

/** A beamed group: its beams, its notes, and where each note's stem is (or a rest starts). */
interface Beamed {
	beams: Element[];
	notes: Element[];
	stems: number[];
}

function readBeams(beam: Element): Beamed {
	const notes = elementsOf(beam).filter((n) => !isPolygon(n));
	const stems = notes.map((note) => {
		const [stem] = findAll(note, 'stem').flatMap(elementsOf);
		return stem ? numbersIn(stem.properties.d)[0] : reach(note)[0];
	});
	return { beams: elementsOf(beam).filter(isPolygon), notes, stems };
}

/** A tuplet's bracket: a line over its notes, a hook at each end, and a gap in the middle for its number. */
function readBracket(bracket: Element): Span {
	const [x0, hook, , y, x1] = numbersIn(elementsOf(bracket)[0].properties.points);
	const [x3, , , , x2] = numbersIn(elementsOf(bracket)[1].properties.points);
	const [left, right] = [Math.min(x0, x3), Math.max(x0, x3)];
	const gap = [Math.min(x1, x2), Math.max(x1, x2)].map((x) => (x - left) / (right - left));
	return {
		left,
		right,
		draw([t0, t1], from, to) {
			const at = (t: number) => Math.round(from + ((t - t0) / (t1 - t0 || 1)) * (to - from));
			const parts = [
				[t0, Math.min(t1, gap[0])],
				[Math.max(t0, gap[1]), t1]
			].filter(([a, b]) => b > a);
			const d = [
				t0 === 0 ? `M${at(0)} ${Math.round(hook)}V${Math.round(y)}` : '',
				...parts.map(([a, b]) => `M${at(a)} ${Math.round(y)}H${at(b)}`),
				t1 === 1 ? `M${at(1)} ${Math.round(y)}V${Math.round(hook)}` : ''
			].join('');
			return d ? line(d) : el('g', {}, []);
		}
	};
}

function readHairpin(hairpin: Element): Span {
	const [x, y0, tip, y, , y1] = numbersIn(elementsOf(hairpin)[0].properties.points);
	const wide = Math.abs(y1 - y0) / 2;
	const opens = tip < x;
	return {
		left: Math.min(x, tip),
		right: Math.max(x, tip),
		draw([t0, t1], from, to) {
			const [open0, open1] = [t0, t1].map((t) => wide * (opens ? t : 1 - t));
			// Each line on from the last: at the point, they're one.
			const [near, far] = opens ? [from, to] : [to, from];
			const [small, big] = opens ? [open0, open1] : [open1, open0];
			return line(
				`M${point(far, y - big)}L${point(near, y - small)}` +
					`${small ? 'M' : 'L'}${point(near, y + small)}L${point(far, y + big)}`
			);
		}
	};
}

type Curve = [number, number][];
/** The part of a Bézier curve between two places along it. */
function slice(curve: Curve, u0: number, u1: number): Curve {
	const split = (points: Curve, u: number): [Curve, Curve] => {
		const [first, last]: [Curve, Curve] = [[], []];
		for (let left = points; left.length;) {
			first.push(left[0]);
			last.unshift(left.at(-1)!);
			left = left
				.slice(1)
				.map(([x, y], i) => [left[i][0] + (x - left[i][0]) * u, left[i][1] + (y - left[i][1]) * u]);
		}
		return [first, last];
	};
	const [, after] = split(curve, u0);
	return split(after, u0 < 1 ? (u1 - u0) / (1 - u0) : 0)[0];
}

/** A tie or slur, from one place to another: two curves, there and back. */
function readSlur(slur: Element, left: number, right: number): Span {
	const { d, ...drawn } = elementsOf(slur)[0].properties;
	const n = numbersIn(d);
	const points = Array.from({ length: 7 }, (_, i): [number, number] => [n[i * 2], n[i * 2 + 1]]);
	const sides: Curve[] = [points.slice(0, 4), points.slice(3).reverse()];
	const [start, end] = [points[0][0], points[3][0]];
	/** How far along a side the curve has gone, a part of the way across. */
	const along = (side: Curve, part: number) => {
		if (part <= 0 || part >= 1) return part <= 0 ? 0 : 1;
		let [low, high] = [0, 1];
		for (let i = 0; i < 24; i++) {
			const middle = (low + high) / 2;
			if (slice(side, 0, middle)[3][0] < start + (end - start) * part) low = middle;
			else high = middle;
		}
		return low;
	};
	const heightAt = (x: number) =>
		slice(sides[0], 0, along(sides[0], (x - start) / (end - start)))[3][1];
	return {
		left,
		right,
		isSteep: (x) => Math.abs(heightAt(x + GAP / 2) - heightAt(x - GAP / 2)) > STEEP * GAP,
		isTie: isKind(slur, 'tie'),
		draw([t0, t1], from, to) {
			const x0 = start + (end - start) * t0;
			const scale = (to - from) / ((end - start) * (t1 - t0));
			const [there, back] = sides.map((side) => {
				const [u0, u1] = [along(side, t0), along(side, t1)];
				return slice(side, u0, u1).map(([x, y]) => point(from + (x - x0) * scale, y));
			});
			const [a, b, c, e] = back;
			return el('path', {
				...drawn,
				d: `M${there[0]}C${there.slice(1).join(' ')}L${e}C${c} ${b} ${a}Z`
			});
		}
	};
}

/** The note a mark is on, by its id. */
const startOf = (mark: Element) => String(mark.properties.dataStartid ?? '').replace('#', '');
const endOfMark = (mark: Element) => String(mark.properties.dataEndid ?? '').replace('#', '');

/** A metronome mark's note, drawn, and how wide the words before it are. */
interface Beat extends Tempo {
	width: number;
	note: Element[];
}

/** A tempo with its metronome mark: the words, the note, and how many a minute. */
function withBeat(tempo: Element, { words, beat, width, note }: Beat): Element {
	const [text] = elementsOf(tempo);
	const [x, y] = [Number(text.properties.x), Number(text.properties.y)];
	let fontSize: unknown;
	visit(text, 'element', (e) => {
		fontSize = e.properties.fontSize ?? fontSize;
	});
	const say = (value: string, x: number) =>
		el('text', { x: String(x), y: String(y) }, [
			el('tspan', { fontSize: String(fontSize) }, [{ type: 'text', value }])
		]);
	const at = words ? x + width + BEAT.space : x;
	const [, right] = reach(el('g', {}, note));
	// A symbol only counts for where it starts, and a dot or a stem for all of it.
	const end = at + Math.max(right, 220) * BEAT.size + BEAT.space;
	const transform = `translate(${Math.round(at)}, ${y - BEAT.rise}) scale(${BEAT.size})`;
	return el('g', {}, [
		...(words ? [say(words, x)] : []),
		el('g', { transform }, note),
		say(`= ${beat!.perMinute}`, Math.round(end))
	]);
}

/** One line of Verovio's, cut up. */
function cut(
	drawing: Element,
	prefix: string,
	symbols: Symbols,
	starts: Start[],
	endings: Ending[],
	onsets: Map<string, number>,
	graces: Set<string>,
	beats: Map<string, Beat>,
	labels: Labels,
	words: Words,
	ends: Map<string, number>
): Element {
	const [, , width, height] = String(drawing.properties.viewBox).split(' ').map(Number);
	const measures = findAll(drawing, 'measure');
	// What joins the staves at the start: a line, and a brace.
	const [system] = findAll(drawing, 'system');
	const brace = elementsOf(system).filter((e) => e.tagName === 'path' || isKind(e, 'grpSym'));
	const start = Math.min(0, ...brace.map((e) => reach(e)[0]));

	// The line in pieces, each running to where the next begins.
	const pieces: Piece[] = [];
	const joins: { node: Element; bar: number }[] = [];
	const across: Span[] = [];
	const beamed: Beamed[] = [];
	// Beamed groups that a slur goes from one to the other of, in a bar: drawn in one box, with it.
	const slurred = new Map<Beamed['beams'], Beamed['beams']>();
	const ledgers: Element[] = [];
	// A tuplet's number: with the note it's over.
	const numbers: Element[] = [];
	/** A layer's notes, and those in its tuplets: a tuplet's bracket goes over them, as a slur does. */
	const notesIn = (node: Element): Element[] => {
		if (!isKind(node, 'tuplet')) return [node];
		return elementsOf(node).flatMap((part) => {
			if (isKind(part, 'tupletNum')) numbers.push(part);
			else if (isKind(part, 'tupletBracket')) across.push(readBracket(part));
			else return notesIn(part);
			return [];
		});
	};
	const times = new Map<number, Piece>();
	const staff: Element[] = [];
	/** When a note, or the first of a group, starts. */
	const onsetOf = (node: Element): number | undefined =>
		onsets.get(String(node.properties.id)) ??
		elementsOf(node)
			.map(onsetOf)
			.find((at) => at !== undefined);
	let clefEnd = 0;
	for (const [bar, measure] of measures.entries()) {
		const items: Piece[] = [];
		const spread = elementsOf(measure).filter((e) => isKind(e, 'arpeg'));
		const add = (kind: Piece['kind'], node: Element, space = 40, onset?: number) => {
			const before = spread.find((e) => hasId(node, startOf(e)));
			const left = Math.min(reach(node)[0], before ? reach(before)[0] - SPREAD : Infinity);
			const from = left - space;
			if (Number.isFinite(from)) items.push({ bar, kind, from, nodes: [node], onset });
		};
		for (const part of findAll(measure, 'staff')) {
			for (const e of elementsOf(part)) {
				if (e.tagName === 'path') {
					if (bar === 0) staff.push(e);
				} else if (isKind(e, 'ledgerLines')) ledgers.push(...elementsOf(e));
				else if (isKind(e, 'layer')) {
					const notes = elementsOf(e).flatMap(notesIn);
					for (const note of notes) {
						// A beamed group's notes are each a piece, with the beams over them.
						const isBeamed = isKind(note, 'beam') && note.children.some(isPolygon);
						if (isBeamed) beamed.push(readBeams(note));
						for (const one of isBeamed ? elementsOf(note).filter((n) => !isPolygon(n)) : [note]) {
							// A clef that ends a bar is for the next.
							const isNext = one === notes.at(-1);
							if (isKind(one, 'clef'))
								labels.set(String(one.properties.id), { sign: String(isNext ? bar + 1 : bar) });
							add(isKind(one, 'clef') ? 'sign' : 'note', one, 40, onsetOf(one));
						}
					}
				}
				// Those of the first line are in the column.
				else if (bar === 0 && isKind(e, 'clef', 'keySig')) continue;
				else if (isKind(e, 'clef', 'keySig', 'meterSig')) {
					labels.set(String(e.properties.id), { sign: String(bar) });
					add('sign', e);
				}
			}
		}
		const lastNote = Math.max(0, ...items.filter((i) => i.kind === 'note').map((i) => i.from));
		for (const e of elementsOf(measure)) {
			// A repeat's bar line can start the bar; it's a sign there.
			if (isKind(e, 'barLine')) {
				if (reach(e)[0] > lastNote) add('barline', e, 27);
				else add('sign', e);
			} else if (isKind(e, 'hairpin')) {
				across.push(readHairpin(e));
			} else if (!isKind(e, 'staff')) joins.push({ node: e, bar });
		}
		items.sort((a, b) => a.from - b.from);
		// What starts together, in several voices or staves, is one piece, even if it's drawn side by side
		// for want of room.
		const together: Piece[] = [];
		for (const item of items) {
			const last = together.at(-1);
			const isTogether =
				last?.kind === item.kind &&
				(item.from - last.from < 60 || (item.onset !== undefined && item.onset === last.onset));
			if (isTogether) last.nodes.push(...item.nodes);
			else together.push(item);
		}
		if (bar === 0) clefEnd = together[0]?.from ?? 0;
		else if (together.length && pieces.length) {
			// A bar begins where its staff does, just after the last one's bar line, even if a word reaches
			// back past it.
			const lines = findAll(measure, 'staff').flatMap(elementsOf);
			together[0].from = reach(lines[0])[0];
			// A change is shown at the end of the bar before, so that it ends the line if this bar wraps.
			const isChange = (i: Piece) => i.nodes.every((e) => isKind(e, 'keySig', 'meterSig'));
			const shown = together.slice(
				0,
				together.findIndex((i) => !isChange(i))
			);
			for (const sign of shown) sign.bar = bar - 1;
			const time = shown.find((i) => isKind(i.nodes[0], 'meterSig'));
			if (time) times.set(bar, time);
		}
		pieces.push(...together);
	}
	const endOf = (i: number) => pieces[i + 1]?.from ?? width;
	const pieceAt = (x: number) =>
		Math.max(
			0,
			pieces.findIndex((_, i) => endOf(i) > x)
		);

	// Marks belong to the piece they start in.
	const held = new Set<number>();
	// Grace notes stay by the note they lead to.
	const isGrace = (node: Element) => {
		const notes: Element[] = [];
		visit(node, 'element', (e) => {
			if (isKind(e, 'note')) notes.push(e);
		});
		return notes.length > 0 && notes.every((n) => graces.has(String(n.properties.id)));
	};
	pieces.forEach((piece, i) => {
		if (piece.kind === 'note' && piece.nodes.every(isGrace) && pieces[i + 1]?.bar === piece.bar)
			held.add(i + 1);
	});
	const holding = new Map(pieces.map((p) => [p, [...p.nodes]]));
	let top = -ABOVE;
	for (const { node: join, bar } of joins) {
		let [left, right] = reach(join);
		// Words centred on a note.
		if (left === Infinity)
			visit(join, 'element', (e) => {
				if (e.tagName === 'text') left = right = Number(e.properties.x);
			});
		if (!Number.isFinite(left)) continue;
		const note = startOf(join);
		const pieceOf = (id: string) => pieces.find((p) => p.nodes.some((n) => hasId(n, id)));
		let on = note ? pieceOf(note) : undefined;
		if (isKind(join, 'slur', 'tie')) {
			// A slur from a beamed group, to it or another in the bar, is drawn with its beams, and
			// stretches as they do, so the notes needn't be held together where it's steep.
			const [starts, ends] = [note, endOfMark(join)].map((id) =>
				beamed.find((g) => id && g.notes.some((n) => hasId(n, id)))
			);
			const isInBar = starts && ends && pieceOf(note!)?.bar === pieceOf(endOfMark(join))?.bar;
			if (isKind(join, 'slur') && starts && ends && isInBar) {
				starts.beams.push(...(tidy([join], symbols) as Element[]));
				if (starts !== ends) slurred.set(starts.beams, ends.beams);
				continue;
			}
			// From in the one piece to in the other, so that it goes over the gaps between.
			const last = pieceOf(endOfMark(join));
			const from = on ? Math.min(left, endOf(pieces.indexOf(on)) - 1) : left;
			across.push(readSlur(join, from, last ? Math.max(right, last.from + 1) : right));
			continue;
		}
		// The pedal is let go just before a note, and any new pedal there; or before a bar line, so that at
		// the start of a line it's at the end of the one before.
		if (isKind(join, 'pedal') && JSON.stringify(join).includes('#E655')) {
			const first = pieces.find((p) => p.bar === bar && p.kind === 'note');
			const before = !on ? bar : on === first && bar ? bar - 1 : null;
			const again = joins.find(
				(j) => j.node !== join && note && startOf(j.node) === note && isKind(j.node, 'pedal')
			);
			if (before !== null)
				on = pieces.findLast((p) => p.bar === before && p.kind === 'barline') ?? on;
			const at =
				before === null && again
					? Math.min(reach(again.node)[0], on?.from ?? Infinity)
					: on && on.from;
			if (at) move(join, at - PEDAL_UP - left, 0);
		}
		if (isKind(join, 'fing') && on) {
			const [stem] = on.nodes.flatMap((n) => findNote(n, note)).flatMap((n) => findAll(n, 'stem'));
			const [path] = stem ? elementsOf(stem) : [];
			const [x, y0, , y1] = (String(path?.properties.d).match(/-?[\d.]+/g) ?? []).map(Number);
			const y = Number(elementsOf(join)[0].properties.y);
			const isPast = path && Math.min(y0, y1) < y && Math.max(y0, y1) > y - 250;
			if (isPast) move(join, x > left ? -FINGER : FINGER, 0);
		}
		const beat = isKind(join, 'tempo') && beats.get(toText(join).trim());
		holding.get(on || pieces[pieceAt(left)])!.push(beat ? withBeat(join, beat) : join);
		if (beat)
			top = Math.min(
				top,
				Number(elementsOf(join)[0].properties.y) - BEAT.rise - BEAT.height * BEAT.size
			);
	}
	for (const ledger of [...ledgers, ...numbers]) {
		const [left, right] = reach(ledger);
		holding.get(pieces[pieceAt((left + right) / 2)])!.push(ledger);
	}
	// A note that others start beside, or the line after a syllable held over several notes, holds its
	// piece to those it reaches. Not its flag or dots: they stay by it, however far the next moves.
	const isLoose = (e: Element) => isKind(e, 'flag', 'dots');
	pieces.forEach((piece, at) => {
		const right = Math.max(...piece.nodes.map((node) => reach(node, isLoose)[1]));
		for (let i = at + 1; i < pieces.length && pieces[i].from < right - 60; i++)
			if (pieces[i].from > piece.from + 60) held.add(i);
	});

	// So does the steep part of a slur, as far as the bar line. Not a tie's: it's short enough not to
	// show the join.
	for (const { left, right, isSteep } of across.filter((span) => !span.isTie))
		pieces.forEach((p, i) => {
			if (i && p.bar === pieces[i - 1].bar && p.from > left && p.from < right && isSteep?.(p.from))
				held.add(i);
		});

	const tall = height - top + BELOW;
	// Each piece is drawn from its own left edge, and from the top line of the staff.
	const [, line0] = String(staff[0].properties.d)
		.match(/-?[\d.]+/g)!
		.map(Number);
	const box = (width: number) =>
		`0 ${Math.round(top - line0)} ${Math.round(width)} ${Math.round(tall)}`;
	const draw = (from: number, to: number, nodes: Element[], added: Element[] = []) =>
		el(
			'svg',
			{ viewBox: box(to - from), width: em(to - from), height: em(tall) },
			[...(tidy(nodes, symbols, labels) as Element[]), ...added].map((node) =>
				move(node, -from, -line0)
			)
		);
	const staffLines = (from: number, to: number) =>
		el(
			'g',
			{ className: ['scorewrap-lines'] },
			staff.map((line) => {
				const y = String(line.properties.d).match(/-?[\d.]+/g)![1];
				return el('path', { d: `M${from} ${y}H${to}`, strokeWidth: String(STAFF_LINE) });
			})
		);
	// The staff's lines, over any width.
	const stretched = (nodes: Element[]) =>
		el(
			'svg',
			{
				className: ['scorewrap-staff'],
				viewBox: box(100),
				height: em(tall),
				preserveAspectRatio: 'none'
			},
			nodes
		);
	// What's drawn again and again is defined once, and used.
	const shared: Element[] = [];
	const share = (name: string, nodes: Element[]) => {
		const id = `${prefix}${name}`;
		shared.push(el('g', { id }, nodes));
		return () => el('use', { xLinkHref: `#${id}` });
	};
	// A bar's reach a little back, under the bar before, so that there's no seam; but not past its end,
	// where they'd show past the last bar line.
	const staffOf = share('staff', [move(staffLines(-1, 100), 0, -line0)]);
	const lines = () => stretched([staffOf()]);
	// The gaps that stretch, and the room for a change of time, each with how much of a span is in it.
	const gaps = new Map<number, number>();
	// Added up once they're all known, in order, so that a place is found by halving.
	let sums: { at: number[]; before: number[] } | undefined;
	const along = (x: number, past = false) => {
		if (!sums) {
			const sorted = [...gaps].sort(([a], [b]) => a - b);
			let sum = 0;
			sums = { at: sorted.map(([at]) => at), before: [0] };
			for (const [, share] of sorted) sums.before.push((sum += share));
		}
		// How many gaps are before x, or at it too.
		let [low, high] = [0, sums.at.length];
		while (low < high) {
			const mid = (low + high) >> 1;
			if (sums.at[mid] < x || (past && sums.at[mid] === x)) low = mid + 1;
			else high = mid;
		}
		return x + sums.before[low];
	};
	/** How far along a span a place in the line is, before or past any gap there. */
	const partOf = ({ left, right }: Span, x: number, past = false) =>
		(along(x, past) - along(left, true)) / (along(right) - along(left, true));
	/** What a stretch of the line has of the spans on it. */
	const spansOver = (from: number, to: number): Element[] =>
		across
			.filter(({ left, right }) => left < to && right > from)
			.map((span) => {
				const start = Math.max(span.left, from - OVERLAP);
				const end = Math.min(span.right, to + OVERLAP);
				const [t0, t1] = [Math.max(start, from), Math.min(end, to)];
				const [part0, part1] = [partOf(span, t0, true), partOf(span, t1)];
				// Past a join, it goes on the same way.
				const slope = (part1 - part0) / (t1 - t0 || 1);
				return span.draw(
					[Math.max(0, part0 - slope * (t0 - start)), Math.min(1, part1 + slope * (end - t1))],
					start,
					end
				);
			});
	/**
	 * The brackets and spans that go on over a stretch of the line up to a gap, and the gap's own (or
	 * over a place in the line, the gap's only), drawn this wide.
	 */
	const goingOn = (x0: number, x1: number, from: number, to: number): Element[] => {
		const isOver = ({ left, right }: { left: number; right: number }) => left < x1 && right > x0;
		// Where in it a place is, as it's stretched: a span may start or end on the way.
		const [start, end] = [along(x0), along(x1, true)];
		const at = (x: number, past = false) =>
			from + ((to - from) * (along(x, past) - start)) / (end - start || 1);
		return [
			...brackets.filter(isOver).map(({ y }) => line(`M${from} ${y}H${to}`)),
			...across.filter(isOver).map((span) => {
				const [a, b] = [Math.max(x0, span.left), Math.min(x1, span.right)];
				const isEnd = b === x1;
				return span.draw([partOf(span, a), partOf(span, b, isEnd)], at(a), at(b, isEnd));
			})
		];
	};
	/** A gap: the room after a note, from where it's drawn to up to the next. Any hyphens are halfway along. */
	const gap = (from: number, at: number, grow: number, basis: number, hyphens: Element[]) => {
		const drawn = goingOn(from, at, -1, 101).map((e) => stretched([move(e, 0, -line0)]));
		if (hyphens.length) {
			const middle = draw(at, at + 45, hyphens);
			middle.properties.className = ['scorewrap-hyphen'];
			// Sized by its height: rounding so small a width would shrink it.
			middle.properties.preserveAspectRatio = 'xMinYMin slice';
			drawn.push(middle);
		}
		const style = `flex-grow:${grow}${basis ? `;flex-basis:${em(basis)}` : ''}`;
		return el('span', { className: ['scorewrap-gap'], style }, drawn);
	};
	/** Where the next note's head is, past any accidental or clef; or the bar line before it. */
	const headAfter = (i: number): number => {
		const next = pieces[i + 1];
		if (next.kind === 'sign' && pieces[i + 2]?.bar === next.bar) return headAfter(i + 1);
		const heads = next.nodes.flatMap((n) => findAll(n, 'notehead')).map((h) => reach(h)[0]);
		return heads.length ? Math.min(...heads) : next.from;
	};

	// The clefs and keys, moved to this drawing's staves. Naturals that cancel a key aren't repeated.
	let room = clefEnd;
	const besides = starts.map((from) => {
		const [measure] = findAll(from.drawing, 'measure');
		const lineAt = (line: Element) => Number(String(line.properties.d).match(/-?[\d.]+/g)![1]);
		const [time] = findAll(measure, 'meterSig');
		const own = Math.max(from.bar ? -Infinity : clefEnd, reach(time)[0] - 40);
		room = Math.max(room, own);
		const nodes = findAll(measure, 'staff').map((part, s) => {
			const top = elementsOf(part).find((e) => e.tagName === 'path')!;
			const move = lineAt(staff[s * 5]) - lineAt(top);
			const signs = elementsOf(part).filter((e) => isKind(e, 'clef', 'keySig'));
			return move ? el('g', { transform: `translate(0, ${move})` }, signs) : el('g', {}, signs);
		});
		return { bar: from.bar, room: own, nodes: [...brace, ...nodes] };
	});
	// PROTOTYPE: each line starts after its own clef and key. The column is as wide as the narrowest;
	// a bar in a wider key has room before it that only a line's first bar keeps (see roomBefore).
	const narrow = Math.min(...besides.map((b) => b.room));
	// (Not for a hair's difference, as between one sharp and one flat.)
	const indentAt = (bar: number) => {
		const indent = besides.findLast((b) => b.bar <= bar)!.room - narrow;
		return indent < 15 ? 0 : indent;
	};
	const changes = [...new Set([...besides.slice(1).map((b) => b.bar), ...times.keys()])].sort(
		(a, b) => a - b
	);

	// The brackets: from where their first bar starts to its last one's bar line.
	const brackets = endings.map(({ n, from, to, closed }, i) => {
		const lines = findAll(findAll(drawing, 'ending')[i], 'voltaBracket')[0];
		const [, y] = String(elementsOf(lines).find((e) => e.tagName === 'path')!.properties.d)
			.match(/-?[\d.]+/g)!
			.map(Number);
		const last = pieces.findLastIndex((p) => p.bar === to && p.kind === 'barline');
		return {
			label: `${n.replace(/-/g, '–').replace(/,/g, ', ')}.`,
			y,
			left: pieces.find((p) => p.bar === from)!.from + BRACKET.inset,
			right: endOf(last) - BRACKET.inset,
			closed
		};
	});
	/** What a stretch of the line has of the brackets over it. */
	const bracketsOver = (from: number, to: number): Element[] =>
		brackets
			.filter(({ left, right }) => left < to && right > from)
			.flatMap(({ label, y, left, right, closed }) => {
				const starts = left >= from;
				const ends = right <= to;
				const hook = y + BRACKET.drop;
				// A little too long where it goes on, so neighbours leave no seam.
				const d = `${starts ? `M${left} ${hook}V${y}` : `M${from - OVERLAP} ${y}`}H${ends ? right : to + OVERLAP}`;
				const [x, y1, fontSize] = [left + BRACKET.indent, hook, BRACKET.size].map(String);
				return [
					line(ends && closed ? `${d}V${hook}` : d),
					...(starts
						? [el('text', { x, y: y1, fontSize, stroke: 'none' }, [{ type: 'text', value: label }])]
						: [])
				];
			});

	const bars: Element[] = [];
	const widths: number[] = [];
	// How fast all the bars grow, together.
	let grows = 0;
	// The box each of the tune's bars is in: bars that a tie joins share one.
	const boxOf: number[] = [];
	// A change of time is drawn in room at the start of its bar. It's shown at the end of the bar before
	// as well, taking no room there: where that bar ends a line, it goes on past it, into a margin kept
	// for it; where it doesn't, it's over the same time in the next bar, and is the one time.
	const widthOf = (sign: Piece) => endOf(pieces.indexOf(sign)) - sign.from;
	const warnings = new Map(
		[...times.values()].map((time) => {
			const right = Math.max(...holding.get(time)!.map((n) => rightOf(n, symbols))) + WARNING_END;
			return [time, right - time.from] as const;
		})
	);
	const blank = (width: number) => el('svg', { width: em(width), height: em(tall) });
	// What gives a bar its least width, and the line its height: a letter, spaced that wide, on a line
	// that tall. Text, so that a line breaks only where the text may: at an image it might anywhere.
	const strut = (width: number) =>
		el(
			'span',
			{
				className: ['scorewrap-strut'],
				style: `letter-spacing:${em(width)};line-height:${em(tall)}`
			},
			[el('span', {}, [{ type: 'text', value: 'z' }])]
		);
	const NBSP = '\u00a0';
	const ZWSP = '\u200b';
	// The least the room before a bar leaves mid-line: Chrome breaks inside a piece of text only if
	// it's wider than 1px. The bar takes it back, starting that much before its span.
	const EPS = 70;
	// Room before a bar that is there only when the bar starts a line: a space of minus `cancel`, which
	// a line break after it removes, then a letter `cancel + more` wide; mid-line they net `more`. (One
	// piece of text: Chrome takes a piece that comes to less than nothing as nothing.) Mid-line the
	// space has what justifying the line gives every space, so the staff is drawn over that, up to
	// where the bar's music starts. Where the line breaks, the span is in two, its start after its end,
	// and that staff has no width: the column draws the staff there.
	const roomBefore = (
		cancel: number,
		more: number,
		inset: number,
		from: number,
		at: number,
		lent: number
	) =>
		el(
			'span',
			{
				className: ['scorewrap-room'],
				style: `letter-spacing:${em(cancel + more)};word-spacing:${em(-(2 * cancel + more))}`
			},
			[
				el('span', {}, [{ type: 'text', value: lent ? 'y x' : ' x' }]),
				el(
					'span',
					{
						className: ['scorewrap-seam'],
						// (From 0.06em under the bar before, so that there's no seam.)
						style: `left:${em(lent - 27)};right:${em(-inset)}`
					},
					// With what goes on over the bar line there, as a gap has.
					[
						lines(),
						...[
							...brackets
								.filter(({ left, right }) => left < at && right > from)
								.map(({ y }) => line(`M-1 ${y}H101`)),
							...across
								.filter(({ left, right }) => left < at && right > from)
								.map((span) => {
									// Where no room is kept there, a sliver of it, as it is at the bar line.
									const [a, b] = [partOf(span, from), partOf(span, at, true)];
									return span.draw(b > a ? [a, b] : [Math.max(0, a - 0.002), Math.min(1, a + 0.002)], -1, 101);
								})
						].map((e) => stretched([move(e, 0, -line0)]))
					]
				)
			]
		);
	// For each box: what comes before it in the line, how wide its strut is, how much it grows; and for
	// a change of time, its bar's first box and the time as a line's start shows it.
	const before: (Element | undefined)[] = [];
	const struts: number[] = [];
	const growOf: number[] = [];
	const overs: { box: number; drawn: Element; indent: number }[] = [];
	// The head of the box being filled: its room at a line's start, and how much of it mid-line cancels.
	let head = { h: indentAt(0), c: 0, more: 0, from: 0, at: 0, lent: 0 };
	const lending: number[] = [];
	let children: Element[] = [lines()];
	const warned = new Set<Piece>();
	let wide = 0;
	let barGrows = 0;
	// Each beamed group over several runs is drawn in a box, its beams stretched as the box is: its gaps
	// grow as its stems are apart, so each stem stays at the beam. Groups that share a run share a box.
	// Two stems far apart in one run would come off the beam, so such groups are held together instead;
	// as is one over a bar line, and one in a single run. Those are drawn in their run.
	const pieceOf = new Map(pieces.flatMap((p, i) => p.nodes.map((node) => [node, i] as const)));
	const groups = beamed
		.map((group) => {
			const at = group.notes.map((note) => pieceOf.get(note)!);
			return { ...group, at, first: Math.min(...at), last: Math.max(...at) };
		})
		.sort((a, b) => a.first - b.first);
	const rigid = new Set(groups.filter((g) => pieces[g.first].bar !== pieces[g.last].bar));
	/** The last piece of a group, or of the one its slur goes to. */
	const endOfGroup = (group: (typeof groups)[number]) => {
		const to = slurred.get(group.beams);
		return Math.max(group.last, groups.find((g) => g.beams === to)?.last ?? 0);
	};
	const hold = (group: (typeof groups)[number]) => {
		rigid.add(group);
		for (let i = group.first + 1; i <= endOfGroup(group); i++) held.add(i);
	};
	rigid.forEach(hold);
	interface Box {
		from: number;
		to: number;
		groups: typeof groups;
		/** The last piece a slur from one of its groups goes to. */
		reach: number;
		/** Where each run with stems is, for the beams: at its stems. */
		at: Map<number, number>;
	}
	let runs: { i: number; next: number }[] = [];
	let runOf = new Map<number, number>();
	let boxes: Box[] = [];
	for (let again = true; again;) {
		runs = [];
		for (let i = 0; i < pieces.length; i = runs.at(-1)!.next) {
			let next = i + 1;
			while (held.has(next)) next++;
			runs.push({ i, next });
		}
		runOf = new Map(
			runs.flatMap(({ i, next }, n) => pieces.slice(i, next).map((_, k) => [i + k, n] as const))
		);
		boxes = [];
		for (const group of groups) {
			const [from, to] = [runOf.get(group.first)!, runOf.get(group.last)!];
			if (rigid.has(group) || from === to) continue;
			const last = boxes.at(-1);
			const reach = endOfGroup(group);
			if (last && (from <= last.to || group.first <= last.reach)) {
				last.to = Math.max(last.to, to);
				last.reach = Math.max(last.reach, reach);
				last.groups.push(group);
			} else boxes.push({ from, to, reach, groups: [group], at: new Map() });
		}
		again = false;
		for (const box of boxes) {
			const stems = new Map<number, number[]>();
			for (const group of box.groups)
				group.at.forEach((piece, n) => {
					const run = runOf.get(piece)!;
					stems.set(run, [...(stems.get(run) ?? []), group.stems[n]]);
				});
			const isApart = [...stems.values()].some(
				(xs) => Math.max(...xs) - Math.min(...xs) > STEMS_APART
			);
			if (isApart) {
				box.groups.forEach(hold);
				again = true;
			}
			for (const [run, xs] of stems) box.at.set(run, xs.reduce((a, b) => a + b) / xs.length);
		}
	}
	for (const group of groups)
		if (!boxes.some((box) => box.groups.includes(group)))
			holding.get(pieces[group.first])!.push(...group.beams);
	const boxAt = new Map(boxes.map((box) => [box.from, box]));
	/**
	 * Where what's drawn in some pieces ends: its shapes, and its words, as Verovio measured them. Not
	 * hyphens, or what goes over several notes: they're drawn in the gap after, as far as they go.
	 */
	const isHyphen = (e: Element) =>
		e.tagName === 'text' && e.properties.textAnchor === 'middle' && toText(e).trim() === '-';
	const drawnTo = (i: number, next: number): number => {
		let right = pieces[i].from;
		for (const node of pieces.slice(i, next).flatMap((p) => holding.get(p)!)) {
			right = Math.max(right, rightOf(node, symbols));
			visit(node, 'element', (e) => {
				if (isHyphen(e)) return SKIP;
				const end = ends.get(String(e.properties.id));
				if (end !== undefined) right = Math.max(right, end);
			});
		}
		return Math.min(endOf(next - 1), right + CLEAR);
	};
	/**
	 * Each gap, after the run it follows: where that's drawn to, its room up to the next, and how far
	 * apart the notes either side are (in a beamed group's box, their stems). A line is justified: it's
	 * stretched as if the music were drawn wider, each gap growing as its notes are apart, so a long
	 * note gets more room than a short one; and it's squeezed, to fit another bar, as space between
	 * words is, each gap giving up some of its room, so that close notes stay close. In a box, its gaps
	 * change as its stems are apart, so they stay at the beams; it's squeezed as much as all of them
	 * have room to.
	 */
	interface Gap {
		end: number;
		room: number;
		box?: Box;
		apart: number;
		/** How wide it is, squeezed, and how much it grows. */
		least: number;
		grow: number;
	}
	const gapAfter = new Map<number, Gap>();
	let inBox: Box | undefined;
	for (const [n, { i, next }] of runs.entries()) {
		inBox = boxAt.get(n) ?? (inBox && n <= inBox.to ? inBox : undefined);
		const [last, after] = [pieces[next - 1], pieces[next]];
		if (after?.bar === last.bar && last.kind === 'note') {
			// A run without a stem of the group's is taken where it starts.
			const at = (run: number) => inBox?.at.get(run) ?? pieces[runs[run].i].from;
			const box = inBox && n < inBox.to ? inBox : undefined;
			const end = drawnTo(i, next);
			const room = after.from - end;
			const apart = box ? at(n + 1) - at(n) : after.from - pieces[i].from;
			gapAfter.set(n, {
				end,
				room,
				box,
				apart,
				least: room * SHRINK,
				grow: Math.max(1, Math.round(apart))
			});
			gaps.set(after.from, apart * STRETCH);
		}
		const time = after?.bar !== last.bar && after && times.get(after.bar);
		const isTied = across.some(
			({ left, right, isSteep }) =>
				isSteep && after && left < after.from && right > after.from && right < after.from + 300
		);
		if (time) gaps.set(after.from, widthOf(time));
		else if (after?.bar !== last.bar && isTied) gaps.set(after.from, TIE_ROOM);
	}
	/** How much each box grows, as a whole. */
	const boxGrows = new Map<Box, number>();
	for (const box of boxes) {
		const inIt = [...gapAfter.values()].filter((g) => g.box === box);
		const [spare, apart] = [0, 0].map((_, k) =>
			inIt.reduce((sum, g) => sum + (k ? g.apart : g.room), 0)
		);
		const squeeze = Math.min(
			(1 - SHRINK) * spare,
			apart * Math.min(...inIt.map((g) => g.room / g.apart))
		);
		boxGrows.set(
			box,
			inIt.reduce((sum, g) => sum + g.grow, 0)
		);
		for (const g of inIt) g.least = g.room - (g.apart * squeeze) / apart;
	}
	// The box a beamed group is drawn in, while it's being filled.
	let open:
		{ box: Box; from: number; children: Element[]; grows: number; least: number } | undefined;
	// How narrow a bar can be: as it's drawn, with its gaps squeezed.
	let least = 0;
	for (const [n, { i, next }] of runs.entries()) {
		const starts = boxAt.get(n);
		if (starts)
			open = {
				box: starts,
				from: pieces[i].from,
				children: [],
				grows: boxGrows.get(starts) ?? 0,
				least: 0
			};
		for (const piece of pieces.slice(i, next)) boxOf[piece.bar] ??= bars.length;
		const last = pieces[next - 1];
		const after = pieces[next];
		const isGap = after?.bar === last.bar && gaps.has(after.from);
		const hyphens = isGap ? last.nodes.flatMap((n) => takeHyphens(n, headAfter(next - 1))) : [];
		const nodes = pieces.slice(i, next).flatMap((p) => holding.get(p)!);
		// Up to the next, or before a gap, as far as anything's drawn.
		const end = (isGap && gapAfter.get(n)?.end) || endOf(next - 1);
		const drawn = draw(pieces[i].from, end, nodes, [
			...bracketsOver(pieces[i].from, end),
			...spansOver(pieces[i].from, end)
		]);
		const warning = next === i + 1 && warnings.get(pieces[i]);
		if (warning) {
			const { from } = pieces[i];
			const shown = draw(from, from + warning, nodes, [
				...bracketsOver(from, from + warning),
				...spansOver(from, from + warning)
			]);
			(open ? open.children : children).push(shown);
			if (open) open.least += warning;
			else least += warning;
			warned.add(pieces[i]);
		} else {
			(open ? open.children : children).push(drawn);
			wide += endOf(next - 1) - pieces[i].from;
			if (open) open.least += end - pieces[i].from;
			else least += end - pieces[i].from;
		}
		if (open?.box.to === n) {
			// The beams, from the first stem to the last, wherever the box puts them.
			const [first, last] = [open.box.at.get(open.box.from)!, open.box.at.get(open.box.to)!];
			const beams = el(
				'svg',
				{
					viewBox: box(last - first),
					width: '100%',
					height: em(tall),
					preserveAspectRatio: 'none'
				},
				open.box.groups.flatMap((group) => group.beams).map((beam) => move(beam, -first, -line0))
			);
			// Physical, as music goes left to right whatever the page does; and a build can't flatten styles
			// written here.
			const style = `left:${em(first - open.from)};right:${em(end - last)}`;
			const beamsBox = el('span', { className: ['scorewrap-beams'], style }, [beams]);
			children.push(
				el(
					'span',
					{
						className: ['scorewrap-beamed'],
						style: `flex-grow:${open.grows};flex-basis:${em(open.least)}`
					},
					[...open.children, beamsBox]
				)
			);
			barGrows += open.grows;
			least += open.least;
			open = undefined;
		}
		if (after?.bar !== last.bar) {
			// It grows as its gaps do, so that all of a line's stretch alike.
			// Squeezed, it's as narrow as it can be, so that it wraps only when it can't fit so.
			grows += barGrows || 1;
			growOf.push(barGrows || 1);
			const inBox = boxOf.flatMap((box, bar) => (box === bars.length ? [bar] : []));
			// Where its music starts in its span: after the room it always has, less what the pair before
			// it leaves mid-line.
			const inset = head.h - head.c - head.more;
			// The head of the next box.
			let next: typeof head | undefined;
			let drawnFirst: Element | undefined;
			let roomFirst = 0;
			if (after) {
				const indent = indentAt(after.bar);
				let [h, c, from] = [indent, indent, after.from];
				const room = gaps.get(after.from);
				if (room) {
					const at = after.from;
					const time = times.get(after.bar);
					const start = time ? time.from : at;
					const added = goingOn(at, at, 0, room).map((e) => move(e, start, 0));
					if (time && warned.has(time)) {
						// The time is at the end of the bar before. Where this bar starts a line, it has room
						// for the time again, which the column draws there; mid-line, only as much more as
						// brings its notes to where they'd be after the time.
						overs.push({
							box: bars.length + 1,
							drawn: draw(start, start + room, holding.get(time)!, [
								staffLines(start - 1, start + room),
								...added
							]),
							indent
						});
						h += room;
						c += warnings.get(time)!;
						from = time.from + warnings.get(time)!;
					} else {
						roomFirst = room;
						drawnFirst = draw(start, start + room, time ? holding.get(time)! : [], added);
					}
				}
				// (At least 0.06em more than the room the bar always has, which the bar takes back: the
				// staff over the room starts that much early (scorewrap.css) and must stop that much short,
				// so that it comes to no width where the line breaks.)
				const more = c ? Math.max(EPS, h - c + 27) : 0;
				// The room's text starts with a letter as wide as the one that makes the room, which this
				// bar gives up the width for and draws over: Firefox takes the part of the text that ends a
				// line as no narrower than nothing, before it takes the space off. (A bar narrower than the
				// letter is then as wide as the letter.)
				const lent = c ? c + more : 0;
				next = { h, c, more, from, at: after.from, lent };
			}
			const lends = next?.lent ?? 0;
			before.push(head.c ? roomBefore(head.c, head.more, inset, head.from, head.at, head.lent) : undefined);
			const stiff = Math.max(0, least + inset - lends);
			struts.push(stiff);
			lending.push(lends);
			const style = [inset && `left:${em(inset)}`, lends && `right:${em(-lends)}`].filter(Boolean).join(';');
			bars.push(
				el('div', { className: ['scorewrap-bar'], dataHead: em(head.h), dataMid: em(head.h - head.c) }, [
					el('span', { className: ['scorewrap-stretch'] }, []),
					// (Neither first nor last in the bar: Firefox won't break a line before it, and Safari puts
					// it on the next line when this one is exactly full, so that the bar's span is in two.)
					el('div', { className: ['scorewrap-notes'], style: style || undefined }, children),
					el('div', { className: ['scorewrap-words'] }, words.bars(inBox)),
					strut(stiff)
				])
			);
			widths.push(least);
			children = [lines()];
			wide = 0;
			barGrows = 0;
			least = 0;
			if (next) head = next;
			if (drawnFirst) {
				wide = least = roomFirst;
				children.push(drawnFirst);
			}
		} else if (isGap) {
			const { grow, least: basis } = gapAfter.get(n)!;
			if (open) open.least += basis;
			else {
				barGrows += grow;
				least += basis;
			}
			(open ? open.children : children).push(gap(end, after.from, grow, basis, hyphens));
		}
	}

	/**
	 * The clefs and keys. Which line a change falls on depends on the page's width, so it's measured by
	 * copies of the bars, without their music: they wrap as the real ones do, so a copy of those up to
	 * the change is as tall as the lines that start in the old key. Each copy holds, and cuts off, what
	 * goes beside its lines; the next goes on below it.
	 */
	const column = (): Element => {
		// Up to the first change, then from each.
		const starts = besides.map(({ bar, nodes, room: own }, n) => {
			const drawn = [staffLines(0, own + 5), ...(tidy(nodes, symbols) as Element[])];
			drawn.forEach((node) => move(node, -start, -line0));
			return { bar, use: share(`start${n}`, drawn) };
		});
		const usesFrom = [0, ...changes].map((bar) => starts.findLast((s) => s.bar <= bar)!.use);
		const beside = (n: number) => {
			const drawn = draw(start, room, []);
			drawn.properties.dataSign = 'start';
			// Which bar what it shows is from: the tune's start, or a change.
			drawn.properties.dataFrom = String([0, ...changes][n]);
			drawn.children.push(usesFrom[n]());
			return drawn;
		};
		const clefs = (n: number, times: number) => Array.from({ length: times }, () => beside(n));
		const upTo = (box: number, inside: Element[]): Element[] => [
			el('div', { className: ['scorewrap-copy'] }, [
				blank(narrow - start),
				el(
					'div',
					{ className: ['scorewrap-bars'] },
					struts.slice(0, box).flatMap((w, b): ElementContent[] => {
						const room = before[b];
						// Wrapping as the real ones do: the same room before, held to the bar the same way.
						// The last has no room after it to give width up to: the letter alone, the same width.
						const bar: ElementContent[] =
							b === box - 1 && lending[b]
								? [
										strut(w),
										el(
											'span',
											{ className: ['scorewrap-room'], style: `letter-spacing:${em(lending[b])}` },
											[el('span', {}, [{ type: 'text', value: 'y' }])]
										)
									]
								: [strut(w)];
						if (room) return [el('span', room.properties, [room.children[0]]), ...bar];
						return b ? [{ type: 'text', value: ZWSP }, ...bar] : bar;
					})
				),
				el('div', { className: ['scorewrap-clefs'] }, inside)
			])
		];
		let shown: Element[] = [];
		let from = 0;
		for (const [n, bar] of changes.entries()) {
			// Past the box the change is in: the bar before's, or one that a tie makes of both.
			const box = boxOf[bar - 1] + 1;
			shown = upTo(box, [...shown, ...clefs(n, box - from)]);
			from = box;
		}
		// A change of time where its bar starts a line: the copy up to that bar is then a line taller
		// than the copy up to the bar before, and shows what's below that one.
		const timesAtStarts = overs.map(({ box, drawn, indent }) => {
			drawn.properties.style = `margin-left:${em(narrow - start + indent)}`;
			const [over] = upTo(box + 1, [...upTo(box, []), drawn]);
			over.properties.className = ['scorewrap-copy', 'scorewrap-over'];
			return over;
		});
		return el('div', { className: ['scorewrap-clefs'] }, [
			...shown,
			...clefs(changes.length, bars.length - from),
			...timesAtStarts
		]);
	};
	const clefs = column();
	// After the last bar, room that grows as an average bar does: so the last line is spaced as if
	// another bar followed it, and stops short of the edge, as the last line of a paragraph does.
	// PROTOTYPE: a bar grows as it has spaces, which the line's justifying stretches alike.
	const UNITS = 40;
	const unit = grows / bars.length / UNITS;
	bars.forEach((bar, b) => {
		const n = Math.max(1, Math.round(growOf[b] / unit));
		(bar.children[0] as Element).children = [{ type: 'text', value: NBSP.repeat(n) }];
	});
	const end = el('span', { className: ['scorewrap-stretch', 'scorewrap-end'] }, [
		{ type: 'text', value: NBSP.repeat(UNITS) }
	]);
	const inLine: ElementContent[] = bars.flatMap((bar, b): ElementContent[] => {
		const room = before[b];
		return room ? [room, bar] : b ? [{ type: 'text', value: ZWSP }, bar] : [bar];
	});
	inLine.push(end, { type: 'text', value: ZWSP }, el('span', { className: ['scorewrap-last'] }));
	return el('div', { className: ['scorewrap-tune'] }, [
		el('svg', { className: ['scorewrap-symbols'] }, [el('defs', {}, shared)]),
		blank(narrow - start),
		// What it's set in, before its bars.
		el('div', { className: ['scorewrap-words'] }, words.start),
		el('div', { className: ['scorewrap-bars'] }, inLine),
		clefs
	]);
}

function engrave(
	tk: Toolkit,
	abc: string,
	prefix: string,
	symbols: Symbols,
	language: Language
): Element {
	const load = (data: string, options: Record<string, string | number>) => {
		tk.setOptions(options);
		if (!tk.loadData(data) || !tk.getPageCount()) throw new Error('Verovio could not read it');
	};
	const drawn = (tune: Mei) => {
		const spacingLinear = findMei(tune, 'syl').length ? SPACING.words : SPACING.notes;
		load(writeMei(tune), { inputFrom: 'mei', breaks: 'none', spacingLinear });
		const page = fromHtml(tk.renderToSVG(1), { fragment: true });
		const svg = page.children.find(
			(n): n is Element => n.type === 'element' && n.tagName === 'svg'
		);
		const drawing = svg && elementsOf(svg).find((n) => n.tagName === 'svg');
		if (!drawing) throw new Error('Verovio drew nothing');
		for (const shape of elementsOf(svg)
			.filter((n) => n.tagName === 'defs')
			.flatMap(elementsOf)) {
			const [path] = shape.tagName === 'path' ? [shape] : elementsOf(shape);
			const code = String(shape.properties.id ?? path.properties.id).split('-')[0];
			symbols.shapes.set(code, String(path.properties.d).replace(/ (?=[A-Z-])|(?<=[A-Z]) /g, ''));
		}
		return drawing;
	};
	const mei = readAbc((voice) => {
		load(voice, { inputFrom: 'abc', breaks: 'none' });
		return tk.getMEI();
	}, abc);
	const drawing = drawn(mei);
	// Where each thing drawn ends, as Verovio measures it: words too, which the drawing doesn't say.
	tk.setOptions({ svgBoundingBoxes: true });
	const ends = new Map<string, number>();
	visit(fromHtml(tk.renderToSVG(1), { fragment: true }), 'element', (e: Element) => {
		const id = String(e.properties.id ?? '');
		const [rect] = elementsOf(e).filter((r) => r.tagName === 'rect');
		if (id.startsWith('bbox-') && rect)
			ends.set(id.slice(5), Number(rect.properties.x) + Number(rect.properties.width));
	});
	tk.setOptions({ svgBoundingBoxes: false });
	const starts = startsIn(mei).map(({ bar, mei }) => ({ bar, drawing: drawn(mei) }));
	// The note of each metronome mark, from a bar with nothing else in it but the words, measured.
	const beats = new Map<string, Beat>();
	for (const { children } of findMei(mei, 'tempo')) {
		const tempo = readTempo(children.join(''));
		if (!tempo.beat) continue;
		const { dur, dots } = tempo.beat;
		const node = (name: string, attrs: Mei['attrs'], ...children: (Mei | string)[]): Mei => ({
			name,
			attrs,
			children
		});
		const alone = structuredClone(mei);
		const [section] = findMei(alone, 'section');
		const note = node('note', { pname: 'a', oct: '4', dur, dots: `${dots}`, 'stem.dir': 'up' });
		const words = node('rend', { fontweight: 'normal' }, tempo.words || '-');
		section.children = [
			node(
				'measure',
				{ n: '1' },
				node('staff', { n: '1' }, node('layer', { n: '1' }, note)),
				node('tempo', { tstamp: '1', staff: '1' }, words)
			)
		];
		tk.setOptions({ svgBoundingBoxes: true });
		const [measured] = findAll(drawn(alone), 'tempo');
		tk.setOptions({ svgBoundingBoxes: false });
		const sizes = findAll(measured, 'bounding-box').flatMap(elementsOf);
		const [layer] = findAll(drawn(alone), 'layer');
		const [head] = findAll(layer, 'notehead').flatMap(elementsOf);
		const [x, y] = String(head.properties.transform)
			.match(/-?[\d.]+/g)!
			.map(Number);
		beats.set(children.join(''), {
			...tempo,
			width: Math.max(...sizes.map((e) => Number(e.properties.width))),
			note: elementsOf(layer).map((part) => move(part, -x, -y))
		});
	}
	const { label, bars } = describeMusic(mei, language);
	const labels: Labels = new Map();
	for (const { bar, events = [] } of bars)
		events.forEach((notes, voice) =>
			notes.forEach(({ id, said }, n) => labels.set(id, { at: `${bar}.${voice}.${n}`, said }))
		);
	// Each bar's words, and a change's before the bar it's for; each says which it is, for the explorer.
	// (In the language's own direction: the tune's is left to right.)
	const dir = language.dir;
	const text = (value: string): Text => ({ type: 'text', value });
	const saying = ({ said, voices, explored, across, bar, change }: Bar): Element[] =>
		bar === undefined
			? [el('p', { dataChange: String(change), dir }, [text(said)])]
			: [
					el('div', { dataBar: String(bar), dataAcross: across, dir }, [
						el('p', {}, [text(said)]),
						...(voices.length
							? [
									el(
										'ul',
										{},
										voices.map((voice, v) => el('li', { dataSaid: explored?.[v] }, [text(voice)]))
									)
								]
							: [])
					])
				];
	const [opening] = bars;
	const words: Words = {
		start: saying(opening),
		bars: (inBox) =>
			bars
				.slice(1)
				.filter(({ bar, change }) => inBox.includes(bar ?? change!))
				.flatMap(saying)
	};
	const [endings, onsets, graces] = [endingsIn(mei), onsetsIn(mei), gracesIn(mei)];
	const tune = cut(
		drawing,
		prefix,
		symbols,
		starts,
		endings,
		onsets,
		graces,
		beats,
		labels,
		words,
		ends
	);

	// A figure for screen readers, not hidden, as it can be reached with the keyboard where it scrolls,
	// and a list of its bars. What's drawn is hidden, as some would read its words out in pieces.
	Object.assign(tune.properties, { role: 'figure', ariaLabel: label, lang: language.lang });
	const isWords = (e: Element) => classesOf(e) === `${CLASS}words`;
	for (const part of elementsOf(tune)) {
		if (isWords(part)) continue;
		if (classesOf(part) !== `${CLASS}bars`) {
			part.properties.ariaHidden = 'true';
			continue;
		}
		part.properties.role = 'list';
		for (const bar of elementsOf(part)) {
			// The room after the last isn't a bar.
			if (classesOf(bar) !== `${CLASS}bar`) {
				bar.properties.ariaHidden = 'true';
				continue;
			}
			bar.properties.role = 'listitem';
			for (const drawn of elementsOf(bar))
				if (!isWords(drawn)) drawn.properties.ariaHidden = 'true';
		}
	}
	return tune;
}

export interface Options {
	/** How the classes it puts on what it draws are named: given "bar", say. */
	className?: (name: string) => string;
	/** What the music's said in, for screen readers: British English if not given. */
	language?: Language;
}

/** A page's music: each tune, and the shapes they share, which go in the page once. */
export interface Page {
	/** A tune in ABC, drawn. */
	draw(abc: string): Element;
	/** The shapes the tunes drawn so far use, defined: to go in the page once, anywhere. */
	shapes(): Element;
}

/** Ready to draw a page's music. Every tune on a page must be drawn by the same one. */
export async function scorewrap(options: Options = {}): Promise<Page> {
	const tk = await loadToolkit();
	const symbols: Symbols = { shapes: new Map(), used: new Map() };
	const name = options.className ?? ((name: string) => `scorewrap-${name}`);
	const language = options.language ?? enGB;
	// Named as asked.
	const rename = (root: Element) => {
		visit(root, 'element', (e: Element) => {
			const classes = e.properties.className;
			if (Array.isArray(classes))
				e.properties.className = classes.map((c) =>
					typeof c === 'string' && c.startsWith(CLASS) ? name(c.slice(CLASS.length)) : c
				);
		});
		return root;
	};
	let tunes = 0;
	return {
		draw: (abc) => rename(engrave(tk, abc, `${CLASS}${tunes++}-`, symbols, language)),
		shapes: () =>
			rename(
				el('svg', { className: [`${CLASS}symbols`], ariaHidden: 'true' }, [
					el('defs', {}, [...symbols.used.values()])
				])
			)
	};
}
