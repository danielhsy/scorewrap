// How a language says music. Each function is given what's been worked out (describe.ts), with no
// language in it, and gives back words. English is en-gb.ts; a variant (en-us.ts) is a language with
// what differs changed. The helpers at the end are for what most languages do alike.

/** A flat or sharp, as it's said: from the key, the bar, a tie, or its own sign. */
export type Accidental = 'flat' | 'sharp' | 'natural' | 'double flat' | 'double sharp';

/** A note's pitch: its letter, any flat or sharp, and its octave (middle C is C 4), if it's said. */
export interface Pitch {
	step: string;
	accidental?: Accidental;
	octave?: number;
}

/** How long a note is: MEI's `dur` ("4" for a crotchet), its dots, any tuplet it's in (3 for a triplet). */
export interface Length {
	dur: string;
	dots: number;
	tuplet?: number;
	grace?: boolean;
}

/** A clef: its shape and line (G on 2 is treble), and an 8 above or below. */
export interface Clef {
	shape: string;
	line: string;
	octave?: 'above' | 'below';
}

/** A mark at a note, as MEI names it. */
export type Mark =
	| { kind: 'artic'; name: string }
	| { kind: 'dynam'; text: string }
	| { kind: 'repeatMark'; func: string }
	/** A fermata, trill, turn, mordent or chord name, with its form and any text it has. */
	| { kind: 'sign'; name: string; form?: string; text: string }
	| { kind: 'slur' | 'crescendo' | 'diminuendo'; ends: boolean }
	| { kind: 'pedal'; down: boolean; atBarEnd: boolean }
	| { kind: 'spread' }
	| { kind: 'fingers'; fingers: string[] };

/** What a bar's heading says. */
export interface Heading {
	/** Its number, as musicians count, and the last if it's several bars' rest. */
	number: number;
	to: number;
	upbeat: boolean;
	/** The rest of a bar split by a repeat or an ending. */
	rest: boolean;
	/** How much of its time it has, if not all: in crotchets, and the time's unit (4 for 3/4). */
	short?: { length: number; unit: number };
	/** The ending it's in, as numbered: "1", "1,3", "1-3". */
	ending?: string;
	repeatFrom: boolean;
	repeatEnd: boolean;
	doubleBar: boolean;
}

/** A run of notes said together, and how it goes on to the next. */
export interface Run {
	said: string;
	/** Tied to what comes next; across a change of clef, if one comes between. */
	tied?: { over?: Clef };
}

export interface Language {
	/** Its BCP 47 tag, set on the words so that they're read in it. */
	lang: string;
	/** For a language written right to left: its words go that way, though the music doesn't. */
	dir?: 'rtl';

	/** What the music is called, with how many bars it has: "Music, 7 bars." */
	tune(bars: number): string;
	/** Parts said together, as a sentence: "Treble clef, G major, 3 4 time." */
	sentence(parts: string[]): string;
	/** What changes before a bar: "Change: F major, 6 8 time." */
	change(parts: string[]): string;

	clef(clef: Clef): string;
	/** A staff's clef, with the staff named if there are several. */
	clefOn(staff: string, clef: string): string;
	/** A key, by its tonic and mode; or, with neither, that there's no key signature. */
	key(tonic?: Pitch, mode?: string): string;
	time(count: string, unit: string): string;
	/** A tempo's words, and a metronome mark: "120 crotchets a minute". */
	tempo(words: string, beat?: { length: Length; perMinute: string }): string[];

	/** A staff, for a score with more than one: "upper staff". */
	staff(staff: number, staves: number): string;
	voice(voice: number): string;
	/** Who plays a part, then the part, as a sentence: "Upper staff, voice 2: crotchets C 4, E." */
	part(where: string[], said: string): string;
	/** Which of how many: "1 of 2", for a part reached in the explorer, as it's not the whole bar. */
	among(n: number, of: number): string;
	/** A bar: its heading, and what's in it if it's one part. */
	bar(heading: Heading, said?: string): string;

	pitch(pitch: Pitch): string;
	/** A length, for this many notes (or chords) of it: "crotchets", "triplet quavers". */
	length(length: Length, count: number, chord: boolean): string;
	/** A rest: of a length, or for the bar (`bars` 1), or several bars. With neither, as in a run. */
	rest(length?: Length, bars?: number): string;
	/** A run of notes of one length, after it: "quavers G 4, A, B". */
	run(length: string, notes: string[]): string;
	/** A chord's notes: "D 4, F and A". */
	chord(notes: string[]): string;
	/** The runs of a part, one after another, and ties between them. */
	runs(runs: Run[]): string;
	/** A note held from the bar before; or, with none, that it's held. */
	heldFrom(note?: string): string;
	/** A note tied to the next, said by itself. */
	tiedOn: string;
	/** A change of clef within a part. */
	clefChange(clef: Clef): string;
	/** Marks, after a note in a run: " (staccato, slur starts)". */
	marks(marks: string[]): string;
	mark(mark: Mark): string;

	/** A verse's words, as sung over a bar or a note. */
	sung(text: string, verse?: number): string;
	/** A syllable held over several notes. */
	held(syllable: string, notes: number): string;
	/** A bar's words (a verse each), then its notes. */
	withWords(words: string[], notes: string): string;
}

/** "A, B and C", as the language joins them. */
export const list = (lang: string, items: string[]) =>
	new Intl.ListFormat(lang, { type: 'conjunction' }).format(items);

/** The form of a word for a number: `{ one: 'bar', other: 'bars' }`, and others as the language has. */
export const plural = <T>(
	lang: string,
	n: number,
	forms: Partial<Record<Intl.LDMLPluralRule, T>> & { other: T },
	type: Intl.PluralRuleType = 'cardinal'
): T => forms[new Intl.PluralRules(lang, { type }).select(n)] ?? forms.other;

/** With a capital to start, as the language writes one. */
export const capitalize = (lang: string, text: string) =>
	text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);

/** A number of beats, as whole ones and a half: 2.5 is 2 and a half. */
export const halves = (n: number) => ({ whole: Math.floor(n), half: n % 1 === 0.5 });
