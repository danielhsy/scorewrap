// American English: British English with American names for lengths, and measures for bars.

import { english } from './en-gb.js';
import type { Language } from './language.js';

const LENGTHS: Record<string, string> = {
	breve: 'double whole note',
	'1': 'whole note',
	'2': 'half note',
	'4': 'quarter note',
	'8': 'eighth note',
	'16': 'sixteenth note',
	'32': 'thirty-second note',
	'64': 'sixty-fourth note'
};

export const enUS: Language = english('en-US', LENGTHS, {
	bar: 'measure',
	upbeat: 'Pickup',
	pause: 'fermata',
	// "Quarter rest", not "quarter note rest".
	rest: (length) => `${length.replace(/ note$/, '')} rest`
});
