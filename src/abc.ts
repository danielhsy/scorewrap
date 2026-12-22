// ABC music as MEI, the format Verovio draws from. Verovio reads ABC too, but one voice only, losing
// key changes, some clefs, endings, lengths after chords, some tuplets and repeats, words held over
// notes, metronome marks, hairpins, fingering, pedalling and spread chords. So each voice is given to it alone, and the results are put together here, with what it
// lost.

/** An MEI (XML) element. Text is kept as a child string. */
export interface Mei {
	name: string;
	attrs: Record<string, string>;
	children: (Mei | string)[];
}

const decode = (s: string) =>
	s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&');
const encode = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function parseMei(xml: string): Mei {
	const root: Mei = { name: '', attrs: {}, children: [] };
	const open = [root];
	for (const [, close, name, rest, text] of xml.matchAll(
		/<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|[^">])*)>|<[?!][^>]*>|([^<]+)/g
	)) {
		if (text !== undefined) {
			if (text.trim()) open.at(-1)!.children.push(decode(text));
		} else if (close) open.pop();
		else if (name) {
			const attrs = Object.fromEntries(
				[...rest.matchAll(/([\w:.-]+)="([^"]*)"/g)].map(([, k, v]) => [k, decode(v)])
			);
			const node: Mei = { name, attrs, children: [] };
			open.at(-1)!.children.push(node);
			if (!rest.trimEnd().endsWith('/')) open.push(node);
		}
	}
	return root;
}

export const writeMei = (node: Mei | string): string => {
	if (typeof node === 'string') return encode(node);
	const inside = node.children.map(writeMei).join('');
	if (!node.name) return inside;
	const attrs = Object.entries(node.attrs).map(([k, v]) => ` ${k}="${encode(v)}"`);
	return `<${node.name}${attrs.join('')}>${inside}</${node.name}>`;
};

export const elementsIn = (node: Mei) =>
	node.children.filter((c): c is Mei => typeof c !== 'string');
/** Every element called one of `names` under a node, in order. */
export const findMei = (node: Mei, ...names: string[]): Mei[] =>
	elementsIn(node).flatMap((c) => [
		...(names.includes(c.name) ? [c] : []),
		...findMei(c, ...names)
	]);

const FIFTHS: Record<string, number> = { f: -1, c: 0, g: 1, d: 2, a: 3, e: 4, b: 5 };
const MODES: Record<string, [string, number]> = {
	maj: ['major', 0],
	ion: ['major', 0],
	mix: ['mixolydian', -1],
	dor: ['dorian', -2],
	m: ['minor', -3],
	min: ['minor', -3],
	aeo: ['minor', -3],
	phr: ['phrygian', -4],
	loc: ['locrian', -5],
	lyd: ['lydian', 1]
};

/** An ABC key ("Bb", "F#m", "Ddor") as MEI's attributes. */
function keyOf(field: string): Record<string, string> {
	const [, tonic, sign, mode] = /^\s*([A-G])([b#]?)\s*([A-Za-z]*)/.exec(field) ?? [];
	if (!tonic) return { keysig: '0' };
	const named = MODES[mode.toLowerCase()] ?? MODES[mode.toLowerCase().slice(0, 3)] ?? MODES.maj;
	const n = FIFTHS[tonic.toLowerCase()] + (sign === 'b' ? -7 : sign === '#' ? 7 : 0) + named[1];
	return {
		'key.pname': tonic.toLowerCase(),
		'key.mode': named[0],
		keysig: n === 0 ? '0' : `${Math.abs(n)}${n < 0 ? 'f' : 's'}`
	};
}

const CLEFS: Record<string, [string, string]> = {
	treble: ['G', '2'],
	soprano: ['C', '1'],
	mezzosoprano: ['C', '2'],
	alto: ['C', '3'],
	tenor: ['C', '4'],
	baritone: ['F', '3'],
	bass: ['F', '4']
};

/** The clef an ABC field sets ("Bb clef=bass", "alto", "treble-8"), if any, and the rest of the field. */
function takeClef(field: string): { clef: Mei | null; rest: string } {
	let clef: Mei | null = null;
	const rest = field.replace(
		/(^|\s)(?:clef=)?([a-z]+)([+-]8)?(?=\s|$)/g,
		(all, _, name: string, octave = '') => {
			if (!CLEFS[name]) return all;
			const [shape, line] = CLEFS[name];
			const attrs: Record<string, string> = { shape, line };
			if (octave)
				Object.assign(attrs, { dis: '8', 'dis.place': octave[0] === '-' ? 'below' : 'above' });
			clef = { name: 'clef', attrs, children: [] };
			return '';
		}
	);
	const unknown = /clef=(\S*)/.exec(rest);
	if (unknown) throw new Error(`the clef “${unknown[1]}” can’t be set`);
	return { clef, rest: rest.trim() };
}
const isSame = (a: Mei, b: Mei) => JSON.stringify(a.attrs) === JSON.stringify(b.attrs);

interface Voice {
	id: string;
	fields: string;
	lines: string[];
}

/** A tune's header, and its voices: `V:` on a line of its own, or `[V:1]` at the start of one. */
function splitVoices(abc: string): { header: string[]; voices: Voice[]; score: string } {
	const lines = abc.split('\n').filter((l) => l.trim());
	const score = lines.find((l) => /^%%(score|staves)/.test(l))?.replace(/^%%\w+/, '') ?? '';
	const music = lines.filter((l) => !l.startsWith('%'));
	const key = music.findIndex((l) => l.startsWith('K:'));
	const header = music.slice(0, key + 1).filter((l) => !l.startsWith('V:'));
	const voices: Voice[] = [];
	const voice = (id: string, fields = ''): Voice => {
		let found = voices.find((v) => v.id === id);
		if (!found) voices.push((found = { id, fields: '', lines: [] }));
		found.fields += ' ' + fields;
		return found;
	};
	for (const line of music.slice(0, key + 1)) {
		const v = /^V:\s*(\S+)(.*)/.exec(line);
		if (v) voice(v[1], v[2]);
	}
	let current: Voice | null = null;
	for (const line of music.slice(key + 1)) {
		const v = /^V:\s*(\S+)(.*)/.exec(line);
		const inline = /^\[V:\s*(\S+?)([^\]]*)\]\s*(.*)/.exec(line);
		if (v) current = voice(v[1], v[2]);
		else if (inline) {
			current = voice(inline[1], inline[2]);
			current.lines.push(inline[3]);
		} else (current ??= voices[0] ?? voice('1')).lines.push(line);
	}
	return { header, voices: voices.filter((v) => v.lines.length), score };
}

/** `[CEG]2` as `[C2E2G2]`, which is what Verovio reads. */
const lengthenChords = (line: string) =>
	line.replace(/\[((?:[\^_=]*[A-Ga-g][,']*)+)\]([\d/]+)/g, (_, notes: string, length: string) => {
		return `[${notes.replace(/[A-Ga-g][,']*/g, (note) => note + length)}]`;
	});

/** A repeat's end and the next one's start in one (`::`) as two bar lines, and `||:` as `|:`, as Verovio skips both. */
const splitRepeats = (line: string) => line.replace(/:\|{0,2}:/g, ':| |:').replace(/\|\|:/g, '|:');

// The marks (`!trill!`) that Verovio reads; it skips the rest.
const MARKS = new Set(
	(
		'ppp pp p mp mf f ff fff sfz > accent emphasis tenuto marcato ^ staccato wedge snap open plus slide ' +
		'upbow downbow trill turn roll invertedturn mordent lowermordent uppermordent pralltriller ' +
		'fermata segno coda D.C. D.S.'
	).split(' ')
);
// Those that it doesn't, and are put in here: fingers, hairpins, the pedal and spread chords.
const OURS = /^([0-5]|[<>][()]|ped|ped-up|arpeggio)$/;
const LONG: Record<string, string> = {
	'crescendo(': '<(',
	'crescendo)': '<)',
	'diminuendo(': '>(',
	'diminuendo)': '>)'
};
// Letters for marks that it skips too, as marks.
const LETTERS: Record<string, string> = { L: '!accent!', O: '!coda!', S: '!segno!' };

/** Refuses what Verovio would leave out without a word, and writes what it can read another way. */
function checkMarks(line: string): string {
	const known = line.replace(
		/("[^"]*"|\[[A-Za-z]:[^\]]*\])|!([^!]*)!|([LOS])/g,
		(all, _, mark?: string, letter?: string) => {
			if (mark !== undefined && LONG[mark]) return `!${LONG[mark]}!`;
			if (mark !== undefined && !MARKS.has(mark) && !OURS.test(mark))
				throw new Error(`the mark “!${mark}!” can’t be set`);
			return letter ? LETTERS[letter] : all;
		}
	);
	if (/\{[^}]*![^!]*!/.test(known.replace(/"[^"]*"/g, '')))
		throw new Error('a mark on a grace note can’t be set');
	const tempos = line.replace(NOT_NOTES, (field) => (field.startsWith('[Q:') ? field : ''));
	if (/[A-Ga-gz][^|]*\[Q:/.test(tempos.replace(/\[Q:[^\]]*\](?=.*\[Q:)/g, '')))
		throw new Error('the tempo changes part-way through a bar');
	return known.replace(/\[Q:([^\]]*)\]/g, (_, tempo: string) => `[Q:${writeTempo(tempo)}]`);
}

const height = (note: string) =>
	'CDEFGABcdefgab'.indexOf(/[A-Ga-g]/.exec(note)![0]) +
	7 * ((note.match(/'/g)?.length ?? 0) - (note.match(/,/g)?.length ?? 0));
/** Fingers in a chord, on its notes (`[!1!C!5!G]`), as fingers on the chord, the highest note's first. */
const takeFingers = (line: string) =>
	line.replace(
		/\[((?:(?:![0-5]!)*[\^_=]*[A-Ga-g][,']*[\d/]*)+)\]/g,
		(all: string, notes: string) => {
			if (!notes.includes('!')) return all;
			const fingers = [...notes.matchAll(/((?:![0-5]!)+)([\^_=]*[A-Ga-g][,']*)/g)]
				.sort((a, b) => height(b[2]) - height(a[2]))
				.map((m) => m[1]);
			return `${fingers.join('')}[${notes.replace(/![0-5]!/g, '')}]`;
		}
	);

/** A tempo: its words, and its beat, as a note's length and dots, with how many there are a minute. */
export interface Tempo {
	words: string;
	beat?: { dur: string; dots: number; perMinute: string };
}
/** A tempo as it's kept in the MEI: "Allegro 1/4=120". */
export function readTempo(text: string): Tempo {
	const [, words, num, den, perMinute] = /^(.*?)\s*(\d+)\/(\d+)=(\d+)$/.exec(text) ?? [];
	if (!den) return { words: text };
	const [length, dotted] = [Number(den) / Number(num), Number(den) / (Number(num) / 3) / 2];
	const dots = Number.isInteger(Math.log2(length)) ? 0 : 1;
	return { words, beat: { dur: `${dots ? dotted : length}`, dots, perMinute } };
}
/**
 * A tempo field, in words, beats a minute, or both, all as words: Verovio leaves out the beats, which
 * are drawn later (draw.ts).
 */
function writeTempo(field: string): string {
	const [, words = '', beats = '', after = ''] =
		/^\s*(?:"([^"]+)")?\s*(\d+\/\d+\s*=\s*\d+)?\s*(?:"([^"]+)")?\s*$/.exec(field) ?? [];
	const text = [words || after, beats.replace(/\s/g, '')].filter(Boolean).join(' ');
	const { beat } = readTempo(text);
	const isNote = !beat || (Math.log2(Number(beat.dur)) % 1 === 0 && Number(beat.dur) <= 64);
	if (!text || (words && after) || !isNote)
		throw new Error(`the tempo ${field.trim()} can’t be set: write it like "Allegro" 1/4=120`);
	return `"${text}"`;
}

/** Endings (`|1`, `:|2`, `[1,3`) as fields of their own, `[e:1]`, so that `[1 A4 |]` isn't a chord. */
const markEndings = (line: string) =>
	line.replace(
		/\[\s*(\d+(?:[,-]\d+)*)|(\|\]?\s*)(\d+(?:[,-]\d+)*)/g,
		(_, bracketed?: string, bar = '', n = '') => `${bar}[e:${bracketed ?? n}]`
	);
const ENDING = /\[e:[^\]]*\]/g;

interface Tuplet {
	/** Its first note, counting the voice's notes, chords and rests. */
	at: number;
	num: number;
	/** How many notes' time it takes. */
	base: number;
	notes: number;
}
const BASES: Record<number, number> = { 2: 3, 3: 2, 4: 3, 6: 2, 8: 3 };

// What isn't a note: % comments, "chords", !marks!, {grace notes} and [K:fields].
const NOT_NOTES = /%.*|"[^"]*"|![^!]*!|\{[^}]*\}|\[[A-Za-z]:[^\]]*\]/g;
const isWords = (line: string) => line.startsWith('w:');

/** The tuplets in a voice (`(3CDE`, `(5:4:5`), and how many notes, chords and rests it has. */
function tupletsIn(body: string[], compound: boolean): { tuplets: Tuplet[]; events: number } {
	const music = body
		.filter((l) => !/^\w:/.test(l))
		.join('\n')
		.replace(NOT_NOTES, '');
	const tuplets: Tuplet[] = [];
	let events = 0;
	const token = /\((\d)(?::(\d*))?(?::(\d*))?|(\[[^\]]*\]|[A-Ga-gzxZ])/g;
	for (const [, num, base, notes, event] of music.matchAll(token)) {
		if (event) events += 1;
		else if (num) {
			const n = Number(num);
			const usual = BASES[n] ?? (compound ? 3 : 2);
			tuplets.push({ at: events, num: n, base: Number(base) || usual, notes: Number(notes) || n });
		}
	}
	return { tuplets, events };
}

/** An ending: its number, or numbers ("1,3", "1-3"), and the first and last of its bars. */
export interface Ending {
	n: string;
	from: number;
	to: number;
	/** Whether its bracket is closed, as it is where the music repeats or stops. */
	closed: boolean;
}

/** A voice's endings, each going on to the next, or to a repeat or a double bar. */
function readEndings(section: Mei, body: string[]): Ending[] {
	const music = body
		.filter((l) => !/^\w:/.test(l))
		.join('\n')
		.replace(NOT_NOTES, (field) => (field.startsWith('[e:') ? field : ''));
	const found: Ending[] = [];
	let events = 0;
	let open: Ending | null = null;
	const end = (closed: boolean) => {
		if (open) found.push({ ...open, to: events, closed });
		open = null;
	};
	const token = /\[e:([^\]]*)\]|(:?\|[|\]:]?|\[\|)|\[[^\]]*\]|[A-Ga-gzxZ]/g;
	for (const [, n, bar] of music.matchAll(token)) {
		if (n) {
			end(true);
			open = { n, from: events, to: events, closed: false };
		} else if (!bar) events += 1;
		else if (bar !== '|') end(/^:|\]$/.test(bar));
	}
	end(false);

	// Which bars those notes begin and end.
	const starts = [0];
	for (const measure of findMei(section, 'measure'))
		starts.push(starts.at(-1)! + eventsIn(measure).length);
	return found.map((ending) => {
		const [from, to] = [starts.indexOf(ending.from), starts.indexOf(ending.to) - 1];
		if (starts.at(-1) !== events || from === -1 || to < from)
			throw new Error(`ending ${ending.n} isn’t a bar, or several`);
		return { ...ending, from, to };
	});
}

interface Event {
	node: Mei;
	parent: Mei;
	inTuplet: boolean;
}
/** The notes, chords and rests under a node, in order, without grace notes; and clefs, if asked for. */
function eventsIn(root: Mei, clefs = false): Event[] {
	const found: Event[] = [];
	const walk = (parent: Mei, inTuplet: boolean) => {
		for (const node of elementsIn(parent)) {
			if (/^(note|chord|rest|mRest|multiRest|space)$/.test(node.name)) {
				if (!node.attrs.grace) found.push({ node, parent, inTuplet });
			} else if (node.name === 'clef') {
				if (clefs) found.push({ node, parent, inTuplet });
			} else walk(node, inTuplet || node.name === 'tuplet');
		}
	};
	walk(root, false);
	return found;
}

/**
 * Verovio beams grace notes with the notes beside them, as if they were some, and draws them so. Each
 * is taken out, and grace notes together beamed on their own.
 */
function beamGraces(root: Mei) {
	const isGrace = (n: Mei) => Boolean(n.attrs.grace);
	for (const node of elementsIn(root)) beamGraces(node);
	root.children = root.children.flatMap((child) => {
		if (typeof child === 'string' || child.name !== 'beam') return [child];
		const inside = elementsIn(child);
		if (inside.every(isGrace) || !inside.some(isGrace)) return [child];
		const runs: Mei[][] = [];
		for (const node of inside)
			if (runs.length && isGrace(runs.at(-1)![0]) === isGrace(node)) runs.at(-1)!.push(node);
			else runs.push([node]);
		let attrs = child.attrs;
		return runs.map((run) => {
			if (run.length === 1) return run[0];
			if (isGrace(run[0])) return { name: 'beam', attrs: {}, children: run };
			// The notes keep the beam's own attributes; there's one such run, or the first of several.
			const beam = { name: 'beam', attrs, children: run };
			attrs = {};
			return beam;
		});
	});
}

/** Verovio reads a tuplet only where its notes are beamed: puts back those of crotchets and longer. */
function addTuplets(section: Mei, { tuplets, events }: ReturnType<typeof tupletsIn>) {
	const found = eventsIn(section);
	if (tuplets.length && found.length !== events) throw new Error('its tuplets could not be read');
	for (const { at, num, base, notes } of tuplets) {
		const inside = found.slice(at, at + notes);
		if (inside.every((f) => f.inTuplet)) continue;
		const { parent } = inside[0];
		if (inside.length < notes || inside.some((f) => f.parent !== parent))
			throw new Error('a tuplet has some notes beamed and some not, which Verovio can’t set');
		const from = parent.children.indexOf(inside[0].node);
		const to = parent.children.indexOf(inside.at(-1)!.node) + 1;
		const attrs = { num: `${num}`, numbase: `${base}` };
		const tuplet: Mei = { name: 'tuplet', attrs, children: parent.children.slice(from, to) };
		parent.children.splice(from, to - from, tuplet);
	}
}

/**
 * The words, from each `w:` line, under the notes of the line of music above it; several are verses.
 * "-" joins syllables, "_" holds one over another note, "*" leaves a note without, "|" goes on to the
 * next bar, and "~" is a space in a syllable.
 */
function addWords(section: Mei, body: string[]) {
	const notes: { node: Mei; bar: number }[] = [];
	for (const [bar, measure] of findMei(section, 'measure').entries()) {
		const walk = (parent: Mei) => {
			for (const node of elementsIn(parent)) {
				if (node.name !== 'note' && node.name !== 'chord') walk(node);
				else if (!node.attrs.grace) notes.push({ node, bar });
			}
		};
		walk(measure);
	}
	let line: typeof notes = [];
	let from = 0;
	let verse = 0;
	for (const text of body) {
		if (!isWords(text)) {
			if (/^\w:/.test(text)) continue;
			const count = text.replace(NOT_NOTES, '').match(/\[[^\]]*\]|[A-Ga-g]/g)?.length ?? 0;
			line = notes.slice(from, (from += count));
			verse = 0;
			continue;
		}
		verse += 1;
		let at = 0;
		let last: Mei | null = null;
		for (const [token] of text.slice(2).matchAll(/[_*|]|-|(?:\\-|[^\s_*|-])+/g)) {
			if (token === '|') {
				const bar = line[at - 1]?.bar ?? line[0]?.bar;
				while (line[at]?.bar === bar) at += 1;
			} else if (token === '-') {
				// Verovio draws a hyphen only where it knows the syllable's place in its word.
				if (last) Object.assign(last.attrs, { con: 'd', wordpos: last.attrs.wordpos ? 'm' : 'i' });
			} else if (token === '_') {
				if (last && last.attrs.con !== 'd') last.attrs.con = 'u';
				at += 1;
			} else if (token === '*') at += 1;
			else {
				const note = line[at]?.node;
				if (!note) throw new Error(`there are more words than notes, from “${token}”`);
				const attrs: Record<string, string> = last?.attrs.con === 'd' ? { wordpos: 't' } : {};
				last = { name: 'syl', attrs, children: [token.replace(/~/g, ' ').replace('\\-', '-')] };
				note.children.push({ name: 'verse', attrs: { n: `${verse}` }, children: [last] });
				at += 1;
			}
		}
	}
}

/** How long a note or rest is, in crotchets. */
const crotchets = ({ dur, dots }: Mei['attrs']) =>
	(dur === 'breve' ? 8 : 4 / Number(dur)) * (2 - 0.5 ** Number(dots ?? 0));

/** When each note, chord and rest starts in its bar, in crotchets, by its id. */
export function onsetsIn(mei: Mei): Map<string, number> {
	const onsets = new Map<string, number>();
	const walk = (parent: Mei, start: number, scale: number): number => {
		let at = start;
		for (const node of elementsIn(parent)) {
			const { dur, grace, num, numbase } = node.attrs;
			if (grace) continue;
			if (node.name === 'tuplet') at = walk(node, at, (scale * Number(numbase)) / Number(num));
			else if (dur) {
				onsets.set(node.attrs['xml:id'], at);
				at += crotchets(node.attrs) * scale;
			} else at = walk(node, at, scale);
		}
		return at;
	};
	for (const layer of findMei(mei, 'layer')) walk(layer, 0, 1);
	return onsets;
}

/** The grace notes, and those of grace chords. */
export function gracesIn(mei: Mei): Set<string> {
	const graces = findMei(mei, 'note', 'chord').filter((n) => n.attrs.grace);
	return new Set(graces.flatMap((g) => [g, ...findMei(g, 'note')]).map((n) => n.attrs['xml:id']));
}

/** How long a voice's part is, in crotchets; Infinity if it's a rest as long as the bar. */
export function lengthIn(node: Mei): number {
	let total = 0;
	for (const child of elementsIn(node)) {
		const { dur, num, numbase, grace } = child.attrs;
		if (grace) continue;
		if (child.name === 'tuplet') total += (lengthIn(child) * Number(numbase)) / Number(num);
		else if (child.name === 'mRest' || child.name === 'multiRest') total = Infinity;
		else if (dur) total += crotchets(child.attrs);
		else total += lengthIn(child);
	}
	return total;
}

/** One of the marks put in here, and the note, chord or rest it's on. */
interface Mark {
	mark: string;
	at: number;
	/** At the end of that note's bar: a pedal let go before the bar line. */
	ends?: boolean;
}

/** The marks in a voice: each on the note after it, but a hairpin ends with the note before. */
function readMarks(body: string[]): Mark[] {
	const music = body
		.filter((l) => !/^\w:/.test(l))
		.join('\n')
		.replace(NOT_NOTES, (field) =>
			OURS.test(field.slice(1, -1)) && field.startsWith('!') ? field : ''
		);
	const marks: Mark[] = [];
	let waiting: string[] = [];
	let events = 0;
	const endBar = () => {
		for (const mark of waiting) {
			if (mark !== 'ped-up' || !events)
				throw new Error(`the mark “!${mark}!” has no note after it`);
			marks.push({ mark, at: events - 1, ends: true });
		}
		waiting = [];
	};
	for (const [token, mark] of music.matchAll(/!([^!]*)!|\[?\||\[[^\]]*\]|[A-Ga-gzxZ]/g)) {
		if (mark?.endsWith(')')) marks.push({ mark, at: events - 1 });
		else if (mark) waiting.push(mark);
		else if (token.endsWith('|')) endBar();
		else {
			marks.push(...waiting.map((mark) => ({ mark, at: events })));
			waiting = [];
			events += 1;
		}
	}
	endBar();
	return marks;
}

/** Marks that share a line, as a hairpin does with the dynamics it joins, are numbered in groups. */
interface Groups {
	last: number;
}

/** Puts in the marks that Verovio's ABC leaves out. `corresp` is the note they're read out with. */
function addMarks(mei: Mei, marks: Mark[], groups: Groups) {
	if (!marks.length) return;
	const [section] = findMei(mei, 'section');
	const onsets = onsetsIn(section);
	const events: { id: string; bar: number; from: number; to: number }[] = [];
	const measures: Mei[] = [];
	let meter = findMei(mei, 'scoreDef')[0];
	const meterOf = (name: string) =>
		Number(meter.attrs[`meter.${name}`] ?? findMei(meter, 'meterSig')[0]?.attrs[name] ?? 4);
	for (const node of findMei(section, 'scoreDef', 'measure')) {
		if (node.name === 'scoreDef') {
			if (node.attrs['meter.count'] || findMei(node, 'meterSig').length) meter = node;
			continue;
		}
		const inBar = eventsIn(node).map((e) => e.node.attrs['xml:id']);
		const length = lengthIn(findMei(node, 'layer')[0]);
		// In the bar's own beats, from 1.
		const beat = (at: number) => 1 + (at * meterOf('unit')) / 4;
		const end = Number.isFinite(length) ? beat(length) : 1 + meterOf('count');
		inBar.forEach((id, i) => {
			const next = onsets.get(inBar[i + 1]);
			const to = next === undefined ? end : beat(next);
			events.push({ id, bar: measures.length, from: beat(onsets.get(id) ?? 0), to });
		});
		measures.push(node);
	}
	const add = (name: string, bar: number, attrs: Mei['attrs'], children: string[] = []) => {
		const node: Mei = { name, attrs, children };
		measures[bar].children.push(node);
		return node;
	};
	const newGroup = () => `${(groups.last = (groups.last % 255) + 1)}`;
	const dynamics = findMei(section, 'dynam');
	const fingers = marks.filter(({ mark }) => /^\d$/.test(mark));
	// From the lowest finger up.
	for (const { mark, at } of fingers.reverse())
		add('fing', events[at].bar, { startid: `#${events[at].id}` }, [mark]);

	let hairpin: Mark | null = null;
	let pedal = { group: '', at: -1 };
	for (const { mark, at, ends } of marks) {
		const event = events[at];
		const startid = `#${event?.id}`;
		if (/^[<>]\($/.test(mark)) {
			if (hairpin) throw new Error('a hairpin starts before the last one ends');
			hairpin = { mark, at };
		} else if (/^[<>]\)$/.test(mark)) {
			if (!hairpin || hairpin.mark[0] !== mark[0] || at < hairpin.at)
				throw new Error(`the hairpin that ends at “!${mark}!” has no start`);
			const start = events[hairpin.at];
			const joined = [start.id, events[at + 1]?.id].flatMap((id) =>
				dynamics.filter((d) => id && d.attrs.startid === `#${id}`)
			);
			const vgrp = joined.find((d) => d.attrs.vgrp)?.attrs.vgrp ?? newGroup();
			for (const dynam of joined) dynam.attrs.vgrp = vgrp;
			add('hairpin', start.bar, {
				form: mark[0] === '<' ? 'cres' : 'dim',
				startid: `#${start.id}`,
				tstamp2: `${event.bar - start.bar}m+${event.to}`,
				corresp: startid,
				vgrp
			});
			hairpin = null;
		} else if (mark === 'arpeggio') add('arpeg', event.bar, { startid });
		else if (mark.startsWith('ped')) {
			const dir = mark === 'ped' ? 'down' : 'up';
			// Let go and put down again at once, the pedal stays on its line.
			const isNew = !pedal.group || (dir === 'down' && pedal.at !== at);
			pedal = { group: isNew ? newGroup() : pedal.group, at: ends ? at + 1 : at };
			const where: Mei['attrs'] = ends ? { tstamp: `${event.to}` } : { startid };
			add('pedal', event.bar, { dir, ...where, corresp: startid, vgrp: pedal.group });
		}
	}
	if (hairpin) throw new Error(`the hairpin that starts at “!${hairpin.mark}!” has no end`);
}

/** Fingers go below a lower staff or voice; and the pedal, below both of a piano's staves. */
function placeMarks(measures: Mei[], below: boolean, staff: number) {
	for (const measure of measures) {
		for (const pedal of findMei(measure, 'pedal')) pedal.attrs.staff = `${staff}`;
		const fingers = findMei(measure, 'fing');
		if (!below || !fingers.length) continue;
		for (const finger of fingers) finger.attrs.place = 'below';
		const others = measure.children.filter((c) => typeof c === 'string' || c.name !== 'fing');
		measure.children = [...others, ...fingers.reverse()];
	}
}

type Read = (abc: string) => string;

/** One voice as MEI, with its clefs, and its changes of key and clef, put back; and its endings. */
function readVoice(
	read: Read,
	header: string[],
	voice: Voice,
	groups: Groups
): { mei: Mei; endings: Ending[] } {
	const own = takeClef(voice.fields).clef;
	let clef = own ?? { name: 'clef', attrs: { shape: 'G', line: '2' }, children: [] };
	const top = header.map((l) => {
		if (l.startsWith('Q:')) return `Q:${writeTempo(l.slice(2))}`;
		if (!l.startsWith('K:')) return l;
		const key = takeClef(l.slice(2));
		clef = own ?? key.clef ?? clef;
		return `K:${key.rest || 'none'}`;
	});
	const start = top.some((l) => l.startsWith('X:')) ? [] : ['X:1', 'T:'];

	// Verovio reads each `[K:]` in a line as a clef where it stands, and leaves it at that; one on a
	// line of its own it can lose.
	const changes: { key: string; clef: Mei | null }[] = [];
	const takeChange = (_: string, field: string) => {
		const { clef, rest: key } = takeClef(field);
		if (!/^([A-G][b#]?\s*[A-Za-z]*|none|)$/.test(key))
			throw new Error(`the change of key “${key}” can’t be read`);
		changes.push({ key, clef });
		return '[K:clef=alto]';
	};
	const body = voice.lines.map((l) => {
		if (l.startsWith('K:')) return l.replace(/^K:([^%]*).*/, takeChange);
		if (/^\w:/.test(l)) return l;
		const marked = takeFingers(checkMarks(l.replace(/%.*/, '')));
		return markEndings(splitRepeats(lengthenChords(marked))).replace(/\[K:([^\]]*)\]/g, takeChange);
	});
	const music = body
		.filter((l) => !isWords(l))
		.map((l) => l.replace(ENDING, '').replace(/!([^!]*)!/g, (all, m) => (OURS.test(m) ? '' : all)));
	// Verovio leaves out a last bar with no bar line.
	const isOpen = music.length > 0 && !/\|[\]:]?\s*$/.test(music.at(-1)!);
	if (isOpen) music.push('|');
	const mei = parseMei(read([...start, ...top, ...music, ''].join('\n')));

	const section = findMei(mei, 'section')[0];
	if (!section) return { mei, endings: [] };
	if (isOpen) findMei(section, 'measure').at(-1)!.attrs.right = 'invis';
	const compound = header.some((l) => /^M:\s*(6|9|12)\//.test(l));
	beamGraces(section);
	addTuplets(section, tupletsIn(body, compound));
	addWords(section, body);
	addChanges(section, findMei(mei, 'staffDef')[0], clef, changes);
	addMarks(mei, readMarks(body), groups);
	// Over the top staff; with several and none named, Verovio draws no tempo.
	for (const tempo of findMei(section, 'tempo')) tempo.attrs.staff = '1';
	return { mei, endings: readEndings(section, body) };
}

const indexAfter = (parent: Mei, node: Mei) => parent.children.indexOf(node) + 1;

/** Puts a voice's clef on its staff, and its changes of key and clef where Verovio left their mark. */
function addChanges(
	section: Mei,
	staff: Mei,
	first: Mei,
	changes: { key: string; clef: Mei | null }[]
) {
	let clef = first;
	let before: Mei | null = null;
	for (const measure of findMei(section, 'measure')) {
		const [layer] = findMei(measure, 'layer');
		const events = eventsIn(layer, true);
		for (const [i, { node, parent }] of events.entries()) {
			if (node.name !== 'clef') {
				// The note is written as if in the plain clef, and is an octave from it.
				const octave = { below: -1, above: 1 }[clef.attrs['dis.place']] ?? 0;
				for (const n of node.name === 'chord' ? findMei(node, 'note') : [node])
					if (n.attrs.oct) n.attrs.oct = `${Number(n.attrs.oct) + octave}`;
				continue;
			}
			const change = changes.shift();
			if (!change) throw new Error('its changes of key could not be read');
			parent.children.splice(parent.children.indexOf(node), 1);
			const isNew = change.clef && !isSame(change.clef, clef);
			const starts = events.slice(0, i).every((e) => e.node.name === 'clef');
			const ends = events.slice(i).every((e) => e.node.name === 'clef');
			if (change.key || !change.clef) {
				if (!starts && !ends) throw new Error('the key changes part-way through a bar');
				const def: Mei = { name: 'scoreDef', attrs: keyOf(change.key), children: [] };
				section.children.splice(section.children.indexOf(measure) + (starts ? 0 : 1), 0, def);
			}
			if (!isNew) continue;
			clef = change.clef!;
			// A new clef goes before the bar line, at the end of the bar before.
			if (!starts) parent.children.splice(indexAfter(parent, events[i - 1].node), 0, clef);
			else if (before) before.children.push(clef);
			else first = clef;
		}
		before = layer;
	}
	if (changes.length) throw new Error('its changes of key could not be read');
	staff.children = [
		first,
		...staff.children.filter((c) => typeof c === 'string' || c.name !== 'clef')
	];
}

/** Voices by staff, and whether a brace joins the staves, from `%%score {1 | (2 3)}`. */
function layout(score: string, ids: string[]): { staves: string[][]; brace: boolean } {
	const listed = [...score.matchAll(/\(([^)]*)\)|([^\s(){}[\]|]+)/g)].map((m) =>
		(m[1] ?? m[2]).trim().split(/\s+/)
	);
	const staves = listed.map((s) => s.filter((id) => ids.includes(id))).filter((s) => s.length);
	const rest = ids.filter((id) => !staves.flat().includes(id));
	return { staves: [...staves, ...rest.map((id) => [id])], brace: score.includes('{') };
}

const isChange = (n: Mei | string | undefined): n is Mei =>
	typeof n === 'object' && n.name === 'scoreDef';

/** A tune as one MEI score. */
export function readAbc(read: Read, abc: string): Mei {
	const { header, voices, score } = splitVoices(abc);
	const marked: Groups = { last: 0 };
	const read1 = new Map(voices.map((v) => [v.id, readVoice(read, header, v, marked)]));
	const { staves, brace } = layout(score, [...read1.keys()]);
	const mei = read1.get(staves[0]?.[0] ?? '')?.mei;
	const section = mei && findMei(mei, 'section')[0];
	if (!section || !findMei(section, 'note', 'rest', 'mRest').length)
		throw new Error('there are no notes in it');

	const measures = findMei(section, 'measure');
	const groups: Mei[] = [];
	for (const [s, ids] of staves.entries())
		for (const [l, id] of ids.entries()) {
			const from = read1.get(id)!.mei;
			const theirs = findMei(from, 'measure');
			placeMarks(
				theirs,
				l > 0 || (brace && s === staves.length - 1),
				brace ? staves.length : s + 1
			);
			if (theirs.length !== measures.length)
				throw new Error(`voice ${id} has ${theirs.length} bars, not ${measures.length}`);
			const def = findMei(from, 'staffDef')[0];
			if (l === 0 && def) groups.push({ ...def, attrs: { ...def.attrs, n: `${s + 1}` } });
			if (s === 0 && l === 0) continue;
			for (const [i, measure] of theirs.entries()) {
				const [staff, ...events] = elementsIn(measure);
				const layer = elementsIn(staff)[0];
				layer.attrs.n = `${l + 1}`;
				const home = elementsIn(measures[i]).find(
					(c) => c.name === 'staff' && c.attrs.n === `${s + 1}`
				);
				if (home) {
					const clefs = (n: Mei) => JSON.stringify(findMei(n, 'clef').map((c) => c.attrs));
					if (clefs(elementsIn(home)[0]) !== clefs(layer))
						throw new Error(`voice ${id} doesn’t change clef with the other on its staff`);
					home.children.push(layer);
				} else {
					staff.attrs.n = `${s + 1}`;
					const after = elementsIn(measures[i]).filter((c) => c.name === 'staff').length;
					measures[i].children.splice(after, 0, staff);
				}
				// A tempo in the header is every voice's, but shown once.
				const has = findMei(measures[i], 'tempo').length > 0;
				measures[i].children.push(...events.filter((e) => !(has && e.name === 'tempo')));
			}
		}
	const group = findMei(mei, 'staffGrp')[0];
	if (group && groups.length > 1) {
		group.children = groups;
		if (brace) Object.assign(group.attrs, { symbol: 'brace', 'bar.thru': 'true' });
	}

	// The ABC's own lines run on, like a paragraph's. A change of key and one of time are one change.
	const kids: Mei[] = [];
	for (const kid of elementsIn(section).filter((c) => c.name !== 'pb' && c.name !== 'sb')) {
		const last = kids.at(-1);
		if (isChange(kid) && isChange(last)) {
			Object.assign(last.attrs, kid.attrs);
			last.children.push(...kid.children);
		} else kids.push(kid);
	}
	section.children = kids;

	// Every staff's endings are the first voice's to have them.
	const endings = [...read1.values()].find((v) => v.endings.length)?.endings ?? [];
	for (const { n, from, to, closed } of endings) {
		const at = section.children.indexOf(measures[from]);
		const count = section.children.indexOf(measures[to]) - at + 1;
		const attrs = { n, lendsym: closed ? 'angledown' : 'none' };
		const children = section.children.slice(at, at + count);
		section.children.splice(at, count, { name: 'ending', attrs, children });
	}
	countBars(mei);
	return mei;
}

/** A time's bar, in crotchets (0 with none), and the note it counts in, from where it's set. */
export function timeIn({ attrs, children }: Mei): { length: number; unit: number } {
	const meter = findMei({ name: '', attrs: {}, children }, 'meterSig')[0]?.attrs;
	const [count, unit] = [meter?.count ?? attrs['meter.count'], meter?.unit ?? attrs['meter.unit']];
	return {
		length: count && unit ? (Number(count) * 4) / Number(unit) : 0,
		unit: Number(unit ?? 4)
	};
}

/** A bar as musicians count it. */
export interface Counted {
	/** Its number; for a rest of several bars, the first's. An upbeat's is 0. */
	number: number;
	/** The last bar's number, for a rest of several; otherwise its own. */
	to: number;
	upbeat: boolean;
	/** The rest of a bar that a repeat or an ending splits. */
	rest: boolean;
	/** How long it is, in crotchets, where that's shorter than its time. */
	short?: number;
	/** The note its time counts in. */
	unit: number;
}

/**
 * A tune's bars, numbered from the first full one: notes before it are an upbeat. A repeat can split a
 * bar in two, which have one number; so can endings, each of which has the rest of the bar. Refuses
 * a bar longer than its time.
 */
export function countBars(mei: Mei): Counted[] {
	const section = findMei(mei, 'section')[0];
	let time = timeIn(findMei(mei, 'scoreDef')[0]);
	const endings = endingsIn(mei);
	let number = 0;
	let left = 0;
	let beforeEnding = { left, number };
	let bar = 0;
	const counted: Counted[] = [];
	for (const node of findMei(section, 'scoreDef', 'measure')) {
		if (node.name === 'scoreDef') {
			const now = timeIn(node);
			if (now.length) time = now;
			continue;
		}
		const ending = endings.findIndex((e) => e.from <= bar && bar <= e.to);
		if (endings[ending]?.from === bar) {
			if (endings[ending - 1]?.to === bar - 1) left = beforeEnding.left;
			else beforeEnding = { left, number };
		}
		bar += 1;
		const length = Math.max(...findMei(node, 'layer').map(lengthIn));
		const short = length < time.length - 0.001;
		if (time.length && Number.isFinite(length) && length > time.length + 0.001)
			throw new Error(`bar ${number + 1} is longer than its time`);
		const one = { upbeat: false, rest: false, short: short ? length : undefined, unit: time.unit };
		if (short && left && Math.abs(length - left) < 0.001) {
			const of = ending === -1 ? number : beforeEnding.number;
			counted.push({ ...one, number: of, to: of, rest: true });
			left = 0;
		} else {
			const upbeat = short && !number;
			if (!upbeat) number += 1;
			const first = number;
			// A rest of several bars is drawn as one.
			number += Number(findMei(node, 'multiRest')[0]?.attrs.num ?? 1) - 1;
			counted.push({ ...one, number: upbeat ? 0 : first, to: number, upbeat });
			left = short && !upbeat ? time.length - length : 0;
		}
	}
	return counted;
}

/** A tune's endings, by the bars they're over. */
export function endingsIn(mei: Mei): Ending[] {
	const measures = findMei(mei, 'measure');
	return findMei(mei, 'ending').map((ending) => {
		const inside = findMei(ending, 'measure').map((m) => measures.indexOf(m));
		const closed = ending.attrs.lendsym !== 'none';
		return { n: ending.attrs.n, from: inside[0], to: inside.at(-1)!, closed };
	});
}

/** What a line that starts at each bar has at its start, as a tune of its own, where it's not the same as for the bar before. */
export function startsIn(mei: Mei): { bar: number; mei: Mei }[] {
	const score = findMei(mei, 'scoreDef')[0];
	const clefs = findMei(score, 'staffDef').map((def) => findMei(def, 'clef')[0]);
	let { keysig = '0' } = score.attrs;
	const starts: { bar: number; mei: Mei }[] = [];
	let last = '';
	let bar = 0;
	for (const node of findMei(findMei(mei, 'section')[0], 'scoreDef', 'measure')) {
		if (node.name === 'scoreDef') {
			keysig = node.attrs.keysig ?? keysig;
			continue;
		}
		const now = JSON.stringify([keysig, clefs]);
		if (now !== last) starts.push({ bar, mei: startOf(score, keysig, clefs) });
		last = now;
		bar += 1;
		for (const [s, staff] of findMei(node, 'staff').entries())
			clefs[s] = findMei(findMei(staff, 'layer')[0], 'clef').at(-1) ?? clefs[s];
	}
	return starts;
}

/** A clef and key on each staff, and a time after them to show where they end. */
function startOf(score: Mei, keysig: string, clefs: Mei[]): Mei {
	const el = (name: string, attrs: Record<string, string>, ...children: Mei[]): Mei => ({
		name,
		attrs,
		children
	});
	const staves = clefs.map((_, s) =>
		el('staff', { n: `${s + 1}` }, el('layer', { n: '1' }, el('rest', { dur: '1' })))
	);
	const defs = findMei(score, 'staffDef').map((def, s) =>
		el('staffDef', { n: `${s + 1}`, lines: def.attrs.lines ?? '5' }, clefs[s])
	);
	const head = el(
		'scoreDef',
		{ keysig, 'meter.count': '4', 'meter.unit': '4' },
		el('staffGrp', {}, ...defs)
	);
	const body = el('score', {}, head, el('section', {}, el('measure', { n: '1' }, ...staves)));
	const mei = { xmlns: 'http://www.music-encoding.org/ns/mei', meiversion: '5.1' };
	return el('', {}, el('mei', mei, el('music', {}, el('body', {}, el('mdiv', {}, body)))));
}
