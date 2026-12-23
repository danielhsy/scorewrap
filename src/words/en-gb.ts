// British English: the language scorewrap speaks unless it's given another.

import { capitalize, halves, list, plural, type Language, type Length } from './language.js';

const LENGTHS: Record<string, string> = {
	breve: 'breve',
	'1': 'semibreve',
	'2': 'minim',
	'4': 'crotchet',
	'8': 'quaver',
	'16': 'semiquaver',
	'32': 'demisemiquaver',
	'64': 'hemidemisemiquaver'
};
const MARKS: Record<string, string> = {
	stacc: 'staccato',
	acc: 'accent',
	ten: 'tenuto',
	marc: 'marcato',
	stacciss: 'staccatissimo',
	pp: 'pianissimo',
	p: 'piano',
	mp: 'mezzo-piano',
	mf: 'mezzo-forte',
	f: 'forte',
	ff: 'fortissimo',
	ppp: 'pianississimo',
	fff: 'fortississimo',
	sfz: 'sforzando',
	fermata: 'pause',
	upbow: 'up bow',
	dnbow: 'down bow',
	snap: 'snap pizzicato',
	stop: 'stopped',
	daCapo: 'da capo',
	dalSegno: 'dal segno'
};
const DOTS = ['', 'dotted ', 'double-dotted '];
const CLEFS: Record<string, string> = {
	G2: 'treble',
	C1: 'soprano',
	C2: 'mezzo-soprano',
	C3: 'alto',
	C4: 'tenor',
	F3: 'baritone',
	F4: 'bass'
};
const TUPLETS: Record<number, string> = {
	2: 'duplet',
	3: 'triplet',
	4: 'quadruplet',
	5: 'quintuplet',
	6: 'sextuplet',
	7: 'septuplet'
};
const TIMES = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

const LANG = 'en-GB';
const s = (n: number) => plural(LANG, n, { one: '', other: 's' });
/** "21st", for an ending past the eighth. */
const ordinal = (n: number) =>
	`${n}${plural(LANG, n, { one: 'st', two: 'nd', few: 'rd', other: 'th' }, 'ordinal')}`;

/** A part of a bar: "2 beats", "half a beat", or "3 quavers" where a beat isn't one of its notes. */
function beats(length: number, unit: number, lengths: Record<string, string>, beat = 'beat') {
	const n = Math.round(((length * unit) / 4) * 100) / 100;
	const of = unit > 4 ? (lengths[unit] ?? 'note') : beat;
	const { whole, half } = halves(n);
	if (half && !whole) return `half ${/^[aeiou]/.test(of) ? 'an' : 'a'} ${of}`;
	if (half) return `${whole} and a half ${of}s`;
	return `${n} ${of}${s(n)}`;
}

/** An ending's number, as "first time", "first and third time" or "first to third time". */
const times = (n: string) =>
	n
		.replace(/\d+/g, (d) => TIMES[Number(d)] ?? ordinal(Number(d)))
		.replace(/-/g, ' to ')
		.replace(/,(?=[^,]*$)/, ' and ')
		.replace(/,/g, ', ') + ' time';

/**
 * British English, with what an American variant changes set apart: its names for lengths and bars.
 */
export function english(
	lang: string,
	lengths: Record<string, string>,
	words: { bar: string; upbeat: string; pause: string; rest: (length: string) => string }
): Language {
	const { bar } = words;
	const length = ({ dur, dots, tuplet, grace }: Length) =>
		grace
			? 'grace note'
			: (tuplet ? `${TUPLETS[tuplet] ?? `${tuplet}-tuplet`} ` : '') +
				(DOTS[dots] ?? '') +
				(lengths[dur] ?? 'note');
	const language: Language = {
		lang,
		tune: (bars) => `Music, ${bars} ${bar}${s(bars)}.`,
		sentence: (parts) => `${capitalize(lang, parts.join(', '))}.`,
		change: (parts) => `Change: ${parts.join(', ')}.`,

		clef: ({ shape, line, octave }) =>
			`${CLEFS[shape + line]} clef${octave ? ` with an 8 ${octave}` : ''}`,
		clefOn: (staff, clef) => `${staff} ${clef}`.trim(),
		key: (tonic, mode) => (tonic && mode ? `${language.pitch(tonic)} ${mode}` : 'no key signature'),
		time: (count, unit) => `${count} ${unit} time`,
		tempo: (said, beat) => {
			if (!beat) return [said];
			const { dur, dots } = beat.length;
			return [said, `${beat.perMinute} ${DOTS[dots]}${lengths[dur]}s a minute`].filter(Boolean);
		},

		staff: (staff, staves) => {
			if (staves === 1) return '';
			return staves === 2 ? (staff ? 'lower staff' : 'upper staff') : `staff ${staff + 1}`;
		},
		voice: (voice) => `voice ${voice}`,
		among: (n, of) => `${n} of ${of}`,
		part: (where, said) => {
			const who = where.filter(Boolean).join(', ');
			return who ? `${capitalize(lang, who)}: ${said}.` : `${capitalize(lang, said)}.`;
		},
		bar: (heading, said) => {
			const { number, to, upbeat, rest, short, ending } = heading;
			let name = `${capitalize(lang, bar)} ${number}`;
			if (rest) name = `Rest of ${bar} ${number}`;
			else if (to > number) name = `${capitalize(lang, bar)}s ${number} to ${to}`;
			else if (upbeat) name = words.upbeat;
			if (short) name += `, ${beats(short.length, short.unit, lengths)}`;
			if (ending !== undefined) name += `, ${times(ending)}`;
			if (heading.repeatFrom) name += ', repeat from here';
			if (heading.repeatEnd) name += ', repeat at the end';
			if (heading.doubleBar) name += ', double bar at the end';
			return said ? `${name}. ${said}` : `${name}.`;
		},

		pitch: ({ step, accidental, octave }) =>
			`${step}${accidental ? ` ${accidental}` : ''}${octave === undefined ? '' : ` ${octave}`}`,
		length: (of, count, chord) => `${length(of)}${chord ? ' chord' : ''}${s(count)}`,
		rest: (of, bars) => {
			if (of) return words.rest(length(of));
			if (bars === undefined) return 'rest';
			return bars === 1 ? `rest for the ${bar}` : `rest for ${bars} ${bar}s`;
		},
		run: (of, notes) => `${of} ${notes.join(', ')}`.trim(),
		chord: (notes) => list(lang, notes),
		runs: (runs) =>
			runs
				.map(({ said, tied }, i) => {
					const last = i === runs.length - 1;
					if (!tied) return last ? said : `${said}, `;
					if (last) return `${said} tied to the next ${bar}`;
					const over = tied.over ? `, over a change to ${language.clef(tied.over)},` : '';
					return `${said} tied${over} to `;
				})
				.join(''),
		heldFrom: (note) => `${note ? `${note} ` : ''}held from the last ${bar}`,
		tiedOn: 'tied to the next note',
		clefChange: (clef) => `change to ${language.clef(clef)}`,
		marks: (marks) => (marks.length ? ` (${marks.join(', ')})` : ''),
		mark: (mark) => {
			switch (mark.kind) {
				case 'artic':
					return MARKS[mark.name] ?? mark.name;
				case 'dynam':
					return MARKS[mark.text] ?? mark.text;
				case 'repeatMark':
					return MARKS[mark.func] ?? mark.func;
				case 'sign':
					if (mark.name === 'mordent') return `${mark.form} mordent`;
					if (mark.name === 'turn' && mark.form === 'lower') return 'inverted turn';
					if (mark.name === 'fermata' && !mark.text) return words.pause;
					return mark.text || MARKS[mark.name] || mark.name;
				case 'slur':
				case 'crescendo':
				case 'diminuendo':
					return `${mark.kind} ${mark.ends ? 'ends' : 'starts'}`;
				case 'pedal':
					return `pedal ${mark.down ? 'down' : 'up'}${mark.atBarEnd ? ` at the end of the ${bar}` : ''}`;
				case 'spread':
					return 'spread';
				case 'fingers':
					return mark.fingers.length > 1
						? `fingers ${mark.fingers.join(' ')}`
						: `finger ${mark.fingers[0]}`;
			}
		},

		sung: (text, verse) => `${verse ? `verse ${verse} ` : ''}“${text}”`,
		held: (syllable, notes) => `${syllable} (${notes} notes)`,
		withWords: (said, notes) => (said.length ? `${said.join(', ')}: ${notes}` : notes)
	};
	return language;
}

export const enGB: Language = english(LANG, LENGTHS, {
	bar: 'bar',
	upbeat: 'Upbeat',
	pause: 'pause',
	rest: (length) => `${length} rest`
});
