import { countBars, elementsIn, endingsIn, findMei, readTempo, type Mei } from '../abc.js';
import { SLOT } from '../slot.js';
import type { Accidental, Clef, Heading, Language, Length, Mark } from './language.js';

// Music as words, for screen readers, worked out from the notes (as MathJax does for maths). It says
// what the staff shows: the clef, key and time, then each bar's words, lengths and notes. The length
// comes first, so that a run of notes needn't be remembered until it's known. An octave is given for a
// voice's first note in each bar, so that a bar makes sense by itself, and again when it changes. A
// note is named as it sounds, whether its flat or sharp comes from the key, from earlier in the bar,
// from a note tied to it, or is its own; "natural" is said where the sign is shown. What's worked out
// here has no language in it: a language (language.ts) says it.

const SIGNS: Record<string, Accidental> = {
	f: 'flat',
	n: 'natural',
	s: 'sharp',
	x: 'double sharp',
	ss: 'double sharp',
	ff: 'double flat'
};

const clefOf = ({ attrs }: Mei): Clef => ({
	shape: attrs.shape,
	line: attrs.line,
	...(attrs.dis ? { octave: attrs['dis.place'] as Clef['octave'] } : {})
});

/** What a <scoreDef> sets: its key, its time, and the notes its key alters. */
function readSetting({ attrs, children }: Mei, language: Language) {
	const meter = findMei({ name: '', attrs: {}, children }, 'meterSig')[0]?.attrs;
	const [count, unit] = [meter?.count ?? attrs['meter.count'], meter?.unit ?? attrs['meter.unit']];
	const [, n, kind] = /^(\d)([fs]?)$/.exec(attrs.keysig ?? '') ?? [];
	const altered = (kind === 'f' ? 'beadgcf' : 'fcgdaeb').slice(0, Number(n ?? 0));
	const key = new Map<string, Accidental>(
		[...altered].map((note) => [note, kind === 'f' ? 'flat' : 'sharp'])
	);
	const [tonic, mode] = [attrs['key.pname'], attrs['key.mode']];
	const said = [
		...(tonic && mode
			? [language.key({ step: tonic.toUpperCase(), accidental: key.get(tonic) }, mode)]
			: []),
		...(attrs.keysig === '0' && !tonic ? [language.key()] : []),
		...(count && unit ? [language.time(count, unit)] : [])
	];
	return { said, key: 'keysig' in attrs || tonic ? key : null };
}

/** A note, chord or rest by itself, and its id in the drawing. */
export interface Event {
	id: string;
	said: string;
}

/** A voice's part in a bar. `tied`: its notes held from the bar before, with their flats or sharps. */
function readLayer(
	layer: Mei,
	language: Language,
	key: Map<string, Accidental>,
	ties: Set<string>,
	marks: Map<string, string[]>,
	tied: Map<string, Accidental | ''>
): { said: string; tied: Map<string, Accidental | ''>; events: Event[] } {
	let octave = '';
	// Each note, chord and rest by itself, with its octave, for when it's heard alone.
	const events: Event[] = [];
	let alone: string[] = [];
	const inBar = new Map<string, Accidental | ''>();
	const tiedOver = new Map<string, Accidental | ''>();
	const nameOf = ({ attrs, children }: Mei): string => {
		const place = attrs.pname + attrs.oct;
		let sign = tied.get(place) ?? inBar.get(place) ?? key.get(attrs.pname) ?? '';
		tied.delete(place);
		// A tie to this note, from earlier in the bar, ends here.
		tiedOver.delete(place);
		const shown =
			attrs.accid ?? findMei({ name: '', attrs: {}, children }, 'accid')[0]?.attrs.accid ?? '';
		if (SIGNS[shown]) {
			sign = SIGNS[shown];
			inBar.set(place, shown === 'n' ? '' : sign);
		}
		if (ties.has(attrs['xml:id'])) tiedOver.set(place, sign === 'natural' ? '' : sign);
		const pitch = { step: attrs.pname.toUpperCase(), accidental: sign || undefined };
		alone.push(language.pitch({ ...pitch, octave: Number(attrs.oct) }));
		if (attrs.oct === octave) return language.pitch(pitch);
		octave = attrs.oct;
		return language.pitch({ ...pitch, octave: Number(attrs.oct) });
	};

	/** What's written at a note, chord or rest: "forte", "slur starts". */
	const marksAt = (node: Mei): string[] => {
		const all = [node, ...findMei(node, 'note')].flatMap((n) => marks.get(n.attrs['xml:id']) ?? []);
		for (const { attrs } of findMei(node, 'artic'))
			all.push(...attrs.artic.split(' ').map((name) => language.mark({ kind: 'artic', name })));
		return all;
	};
	const event = (node: Mei, ...said: string[]) =>
		events.push({ id: node.attrs['xml:id'], said: language.sentence([...said, ...marksAt(node)]) });

	// Each verse's syllables, and how many notes each is held over.
	const verses = new Map<string, { text: string; con?: string; notes: number }[]>();
	// Runs of notes of one length are said together: "crotchets D 4, F".
	const runs: {
		names: string[];
		/** What the run is of, which a note must be of too to join it. */
		of: string;
		/** What it's of, said for this many notes. */
		said: (count: number) => string;
		joins: boolean;
		held?: boolean;
		/** A change of clef between a note and the one it's tied to. */
		over?: Clef;
	}[] = [];
	const add = (name: string, said: (count: number) => string, joins = true) => {
		const last = runs.at(-1);
		const of = said(1);
		if (joins && last?.joins && last.of === of) last.names.push(name);
		else runs.push({ names: name ? [name] : [], of, said, joins });
	};
	const lengthOf = ({ attrs }: Mei, tuplet?: number): Length => ({
		dur: attrs.dur,
		dots: Number(attrs.dots ?? 0),
		...(tuplet ? { tuplet } : {}),
		...(attrs.grace ? { grace: true } : {})
	});

	const walk = (node: Mei, tuplet?: number) => {
		for (const child of elementsIn(node)) {
			if (child.name === 'note' || child.name === 'chord') {
				const isChord = child.name === 'chord';
				const notes = isChord ? findMei(child, 'note') : [child];
				const from = !runs.length && notes.some(({ attrs }) => tied.has(attrs.pname + attrs.oct));
				alone = [];
				const all = language.chord(notes.map(nameOf));
				const held = notes.some((n) => ties.has(n.attrs['xml:id']));
				const length = lengthOf(child, tuplet);
				add(
					(from ? language.heldFrom(all) : all) + language.marks(marksAt(child)),
					(count) => language.length(length, count, isChord),
					!(held || from || isChord || runs.at(-1)?.held)
				);
				if (held) runs.at(-1)!.held = true;
				const sung = new Map(findMei(child, 'verse').map((v) => [v.attrs.n, v]));
				const syllables = [...sung]
					.sort(([a], [b]) => Number(a) - Number(b))
					.map(([n, verse]) => {
						const text = findMei(verse, 'syl')
							.map(({ attrs, children }) => children.join('') + (attrs.con === 'd' ? '-' : ''))
							.join(' ');
						return language.sung(text, sung.size > 1 || n !== '1' ? Number(n) : undefined);
					});
				event(
					child,
					language.run(language.length(length, 1, isChord), [language.chord(alone)]),
					...(from ? [language.heldFrom()] : []),
					...syllables,
					...(held ? [language.tiedOn] : [])
				);
				if (!child.attrs.grace)
					for (const syllables of [...verses].filter(([n]) => !sung.has(n)).map(([, v]) => v))
						if (syllables.at(-1)?.con === 'u') syllables.at(-1)!.notes += 1;
				for (const [n, verse] of sung)
					for (const { attrs, children } of findMei(verse, 'syl')) {
						if (!verses.has(n)) verses.set(n, []);
						verses.get(n)!.push({ text: children.join(''), con: attrs.con, notes: 1 });
					}
			} else if (child.name === 'rest') {
				const rest = language.rest(lengthOf(child, tuplet));
				add('', () => rest + language.marks(marksAt(child)), false);
				event(child, rest);
			} else if (child.name === 'mRest' || child.name === 'multiRest') {
				add('', () => language.rest() + language.marks(marksAt(child)), false);
				event(
					child,
					language.rest(undefined, child.name === 'mRest' ? 1 : Number(child.attrs.num))
				);
			} else if (child.name === 'clef') {
				// One that ends the bar is for the next.
				if (child === layer.children.at(-1)) continue;
				if (runs.at(-1)?.held) runs.at(-1)!.over = clefOf(child);
				else add('', () => language.clefChange(clefOf(child)), false);
			} else if (child.name === 'tuplet') walk(child, Number(child.attrs.num));
			else walk(child, tuplet);
		}
	};
	walk(layer);

	const notes = language.runs(
		runs.map(({ names, said, held, over }) => ({
			said: language.run(said(names.length), names),
			...(held ? { tied: over ? { over } : {} } : {})
		}))
	);
	const sung = [...verses]
		.sort(([a], [b]) => Number(a) - Number(b))
		.map(([n, syllables]) => {
			const words = syllables
				// "ear-" and "ly" are one word; one that goes on in the next bar keeps its hyphen.
				.map(({ text, con, notes: k }, i) => {
					if (con === 'd') return i === syllables.length - 1 ? `${text}-` : text;
					return k > 1 ? `${language.held(text, k)} ` : `${text} `;
				})
				.join('')
				.trim();
			return language.sung(words, verses.size > 1 || n !== '1' ? Number(n) : undefined);
		});
	return { said: language.withWords(sung, notes), tied: tiedOver, events };
}

/** A mark's said: a fermata, trill, turn, mordent or chord name, with its text. */
const signOf = (name: string, { form }: Mei['attrs'], text: string): Mark => ({
	kind: 'sign',
	name,
	...(form ? { form } : {}),
	text
});

/**
 * What's written at notes, by their ids: slurs, hairpins, dynamics, ornaments, chord names, fingers,
 * the pedal, and signs to go to.
 */
function marksIn(section: Mei, language: Language): Map<string, string[]> {
	const marks = new Map<string, string[]>();
	const add = (id: string | undefined, mark: Mark) => {
		const key = (id ?? '').replace('#', '');
		marks.set(key, [...(marks.get(key) ?? []), language.mark(mark)]);
	};
	const kinds = 'harm dynam fermata trill turn mordent slur repeatMark hairpin pedal arpeg';
	for (const { name, attrs, children } of findMei(section, ...kinds.split(' '))) {
		const text = children.filter((c) => typeof c === 'string').join('');
		if (name === 'slur') {
			add(attrs.startid, { kind: 'slur', ends: false });
			add(attrs.endid, { kind: 'slur', ends: true });
		} else if (name === 'hairpin') {
			const kind = attrs.form === 'cres' ? 'crescendo' : 'diminuendo';
			add(attrs.startid, { kind, ends: false });
			add(attrs.corresp, { kind, ends: true });
		} else if (name === 'pedal')
			add(attrs.corresp, { kind: 'pedal', down: attrs.dir === 'down', atBarEnd: !attrs.startid });
		else if (name === 'arpeg') add(attrs.startid, { kind: 'spread' });
		else if (name === 'dynam') add(attrs.startid, { kind: 'dynam', text });
		else if (name === 'repeatMark') add(attrs.startid, { kind: 'repeatMark', func: attrs.func });
		else add(attrs.startid, signOf(name, attrs, text));
	}
	// From the lowest note up, wherever they're drawn.
	const fingers = new Map<string, string[]>();
	for (const { attrs, children } of findMei(section, 'fing')) {
		const others = fingers.get(attrs.startid) ?? [];
		const finger = children.join('');
		fingers.set(attrs.startid, attrs.place ? [finger, ...others] : [...others, finger]);
	}
	for (const [id, all] of fingers) add(id, { kind: 'fingers', fingers: all });
	return marks;
}

/**
 * A bar in words. With several voices, each is by itself. A bar of the music has its number in the
 * tune (from 0), and each voice's notes.
 */
export interface Bar {
	said: string;
	voices: string[];
	/** A note in it as the explorer says it, reached from another bar: its heading, with a slot for the note. */
	across?: string;
	/** Each voice as the explorer says it, with which of how many it is. */
	explored?: string[];
	bar?: number;
	events?: Event[][];
	/** What it's set in, or a change: the bar it's for. */
	change?: number;
}

/** The whole tune: what it's called, then what it's set in, each bar, and each change, a line each. */
export function describeMusic(mei: Mei, language: Language): { label: string; bars: Bar[] } {
	const section = findMei(mei, 'section')[0];
	const score = findMei(mei, 'scoreDef')[0];
	const start = readSetting(score, language);
	let key = start.key ?? new Map<string, Accidental>();
	const staves = findMei(mei, 'staffDef').length;
	const clefOn = (s: number, clef: Mei) =>
		language.clefOn(language.staff(s, staves), language.clef(clefOf(clef)));
	const marks = marksIn(section, language);
	const tied = new Map<string, Map<string, Accidental | ''>>();
	const endings = endingsIn(mei);
	const counted = countBars(mei);
	let bar = 0;
	let repeats = false;
	const clefs = findMei(score, 'staffDef').map((def, s) => clefOn(s, findMei(def, 'clef')[0]));
	const tempoOf = (measure: Mei) =>
		findMei(measure, 'tempo').flatMap(({ children }) => {
			const { words, beat } = readTempo(children.join(''));
			const { dur, dots, perMinute } = beat ?? {};
			return language.tempo(
				words,
				beat ? { length: { dur: dur!, dots: dots! }, perMinute: perMinute! } : undefined
			);
		});
	const tempo = tempoOf(findMei(section, 'measure')[0]);
	const bars: Bar[] = [
		{ said: language.sentence([...tempo, ...clefs, ...start.said]), voices: [], change: 0 }
	];
	// What changes before the next bar.
	let changes: string[] = [];
	for (const [i, node] of findMei(section, 'scoreDef', 'measure').entries()) {
		if (node.name === 'scoreDef') {
			const now = readSetting(node, language);
			key = now.key ?? key;
			if (i) changes.push(...now.said);
			else bars[0].said = language.sentence([...tempo, ...clefs, ...now.said]);
			continue;
		}
		if (bar) changes.unshift(...tempoOf(node));
		if (changes.length) bars.push({ said: language.change(changes), voices: [], change: bar });
		changes = findMei(node, 'staff').flatMap((staff, s) => {
			const last = elementsIn(findMei(staff, 'layer')[0]).at(-1);
			return last?.name === 'clef' ? [clefOn(s, last)] : [];
		});
		const ties = new Set(findMei(node, 'tie').map((t) => (t.attrs.startid ?? '').replace('#', '')));
		const events: Event[][] = [];
		const wheres: string[][] = [];
		const saids: string[] = [];
		const parts = findMei(node, 'staff').flatMap((staff, s) => {
			const layers = findMei(staff, 'layer');
			return layers.map((layer, l) => {
				const id = `${s}.${l}`;
				const where = [language.staff(s, staves), layers.length > 1 ? language.voice(l + 1) : ''];
				const from = tied.get(id) ?? new Map<string, Accidental | ''>();
				const {
					said,
					tied: over,
					events: notes
				} = readLayer(layer, language, key, ties, marks, from);
				tied.set(id, over);
				events.push(notes);
				wheres.push(where);
				saids.push(said);
				return language.part(where, said);
			});
		});

		const ending = endings.findIndex((e) => e.from <= bar && bar <= e.to);
		const { number, to, upbeat, rest, short, unit } = counted[bar];
		bar += 1;
		const heading: Heading = {
			number,
			to,
			upbeat,
			rest,
			...(short === undefined ? {} : { short: { length: short, unit } }),
			...(ending === -1 ? {} : { ending: endings[ending].n }),
			repeatFrom: node.attrs.left === 'rptstart' || repeats,
			repeatEnd: node.attrs.right === 'rptend',
			doubleBar: node.attrs.right === 'dbl'
		};
		// A repeat's start can be the bar line of the bar before.
		repeats = node.attrs.right === 'rptstart';
		const alone = parts.length === 1;
		bars.push({
			said: alone ? language.bar(heading, parts[0]) : language.bar(heading),
			voices: alone ? [] : parts,
			...(alone
				? {}
				: {
						explored: saids.map((said, v) =>
							language.part([...wheres[v], language.among(v + 1, saids.length)], said)
						)
					}),
			bar: bar - 1,
			events,
			across: language.bar(heading, SLOT)
		});
	}
	return { label: language.tune(Math.max(0, ...counted.map((c) => c.to))), bars };
}
