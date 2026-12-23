// Tunes arrive drawn, each bar with its words (draw.ts), and work without JavaScript: a screen reader
// goes through the bars. With it, each can also be explored as MathJax's formulas can: focus it, then
// move through it with the arrow keys, down to its notes (explore.ts).
//
// As in MathJax, reaching a tune with the keyboard starts exploring it, with the whole tune
// highlighted. A click only focuses it, unless clicks are asked to explore too, from what's clicked.
//
// This is the part a page loads. The explorer is fetched when a tune is first focused.
import type { ClassName } from './explore.js';

type Explorer = typeof import('./explore.js');

export interface Options {
	/** How the classes on what's drawn are named: as the tunes were drawn with. */
	className?: ClassName;
	/** Whether a click explores a tune, from the note or bar clicked; a double-click, the whole. */
	click?: boolean;
}

const KEYS = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'Escape'];

/** A plain click: the main button, and no keys held, which would be for something else. */
const plain = (event: MouseEvent) =>
	event.button === 0 && !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey);

/** Makes every tune explorable, now and as the page changes, until the returned function runs. */
export function explorable(options: Options = {}): () => void {
	const name = options.className ?? ((name: string) => `scorewrap-${name}`);
	const TUNE = `.${name('tune')}`;

	const prepare = () => {
		for (const tune of document.querySelectorAll<HTMLElement>(`${TUNE}:not([tabindex])`))
			tune.tabIndex = 0;
	};
	prepare();
	const observer = new MutationObserver(prepare);
	observer.observe(document.body, { childList: true, subtree: true });

	let loading: Promise<Explorer | null> | null = null;
	let explorer: Explorer | null = null;
	const load = () =>
		(loading ??= import('./explore.js').then(
			(module) => (explorer = module),
			(error) => {
				// Offline, say: the next use tries again.
				console.warn('The explorer didn’t load:', error);
				return (loading = null);
			}
		));
	const starting = new WeakSet<HTMLElement>();
	// A tune focused by a click, and those given focus back on Escape: neither starts exploring.
	let clicked: HTMLElement | null = null;
	const left = new WeakSet<HTMLElement>();
	const tuneOf = (event: Event) =>
		event.target instanceof Element ? event.target.closest<HTMLElement>(TUNE) : null;
	const isExploring = (tune: HTMLElement) => 'exploring' in tune.dataset || starting.has(tune);

	/** Waits for the explorer, if it's coming, and for what's already waiting for it. */
	const explore = async (tune: HTMLElement, go: (explorer: Explorer) => void) => {
		starting.add(tune);
		const loaded = await load();
		starting.delete(tune);
		if (loaded) go(loaded);
	};

	const press = (event: MouseEvent) => {
		const tune = tuneOf(event);
		if (!tune || !plain(event)) return;
		clicked = tune;
		// Focus comes straight after, if it comes.
		setTimeout(() => (clicked = null));
		// Without clicks to explore, one stops it, as Escape does, and leaves the tune focused. With them,
		// a double-click is for the whole tune, and not for selecting a word.
		if (!options.click && 'exploring' in tune.dataset) explorer?.stop(tune);
		if (options.click && event.detail > 1) event.preventDefault();
	};
	const click = (event: MouseEvent) => {
		const tune = tuneOf(event);
		if (!options.click || !tune || !plain(event) || !(event.target instanceof Element)) return;
		// Not one that ends selecting the words.
		if (document.getSelection()?.type === 'Range') return;
		const { target, clientX: x, clientY: y } = event;
		explore(tune, (explorer) =>
			// A double-click is for the whole tune.
			event.type === 'dblclick'
				? explorer.reach(tune, tune, name)
				: explorer.reach(tune, target as Element, name, { x, y })
		);
	};
	const focus = (event: Event) => {
		const tune = tuneOf(event);
		if (!tune) return;
		load();
		if (event.target !== tune || isExploring(tune)) return;
		if (left.delete(tune) || clicked === tune) return;
		explore(tune, (explorer) => explorer.press(tune, 'Home', name));
	};
	const key = async (event: KeyboardEvent) => {
		const tune = tuneOf(event);
		if (!tune || !KEYS.includes(event.key)) return;
		if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
		// Until it's explored, only Down and Home start exploring; the rest are the page's. Keys pressed
		// while the explorer loads wait for it, in turn.
		if (!isExploring(tune) && event.key !== 'ArrowDown' && event.key !== 'Home') return;
		event.preventDefault();
		if (event.key === 'Escape') left.add(tune);
		await explore(tune, (explorer) => explorer.press(tune, event.key, name));
	};
	document.addEventListener('mousedown', press, true);
	document.addEventListener('click', click, true);
	document.addEventListener('dblclick', click, true);
	document.addEventListener('focusin', focus, true);
	document.addEventListener('keydown', key, true);

	return () => {
		observer.disconnect();
		document.removeEventListener('mousedown', press, true);
		document.removeEventListener('click', click, true);
		document.removeEventListener('dblclick', click, true);
		document.removeEventListener('focusin', focus, true);
		document.removeEventListener('keydown', key, true);
	};
}
