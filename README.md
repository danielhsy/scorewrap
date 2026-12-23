# scorewrap

scorewrap converts [ABC](https://abcnotation.com/wiki/abc:standard:v2.1) music into SVG and flex containers at build time (with [Verovio](https://www.verovio.org/)). The resulting layout can wrap and stretch like justified text. It is HTML displayed with CSS; no JavaScript is needed to compute it. The output is [hast](https://github.com/syntax-tree/hast).

Screen readers get the music in words and an optional script lets readers explore a tune with the keyboard.

## Install

```sh
npm install scorewrap
```

It needs Node 22 or later.

## Draw

```js
import { scorewrap } from 'scorewrap';
import { toHtml } from 'hast-util-to-html';

const page = await scorewrap();

const tune = page.draw(`M:3/4
L:1/8
K:D
A2 | d2 f2 e2 | d4 cB | A6 |]`);

const htmlTune = toHtml(tune);
const htmlShapes = toHtml(page.shapes());
```

`page.shapes()` should be included once per page to define symbols like noteheads and clefs to be `use`d when SVGs are drawn. Every tune on a page must be drawn with the same `page` and `page.shapes()` must be called after all tunes are drawn.

`scorewrap` takes options:

```js
const page = await scorewrap({
	language: enGB, // language for the words read to a screen reader; see ‘Words’ below
	className: (name) => 'scorewrap-' + name // how the classes on the output are named
});
```

## Style

Add

```js
import 'scorewrap/scorewrap.css';
```

The music is the text's colour, and as large as the text around it, but you can change the stave lines, for example:

```css
.scorewrap-lines {
	stroke: grey;
}
```

If you rename the classes with `className`, rename them in the stylesheet too. With CSS Modules, for example, you could pull the stylesheet into your own module, and pass the scoped names to `className`.

## Explore

Include this after the tunes:

```js
import { explorable } from 'scorewrap/interactive';

explorable();
```

This makes every tune on the page focusable. From the keyboard, Tab into a tune to start exploring it, with the whole tune read out and highlighted. Then use the arrow keys, Home and Escape to navigate like a tree.

The explorer itself is only loaded when a tune is first focused. `explorable` returns a function that stops it.

`explorable` takes options:

```js
explorable({
	className: (name) => 'scorewrap-' + name, // how the classes on the output are named
	click: false // whether a click explores from the note or bar clicked (and a double-click the whole tune)
});
```

## Words

Each tune is a figure labelled with its number of bars. The individual bars are marked as a list with text describing the bar:

> Bar 1. Crotchets D 5, F sharp, E.

The drawing itself is hidden from screen readers.

Currently American English is also supported. To produce

> Measure 1. Quarter notes D 5, F sharp, E.

use

```js
import { scorewrap, enUS } from 'scorewrap';

const page = await scorewrap({ language: enUS });
```

A language is an object of small functions, the `Language` type.

## ABC

scorewrap reads [ABC 2.1](https://abcnotation.com/wiki/abc:standard:v2.1). Beyond what Verovio reads, it adds

- several voices, as `[V:1]` lines, put on staves with `%%score`
- changes of key and time, as `[K:F]` and `[M:6/8]`
- endings, as `[1` and `[2`
- words held over several notes
- metronome marks, as `Q:"Allegro" 1/4=120`
- hairpins, fingering, pedalling and spread chords

## Licence

[Apache-2.0](LICENSE)
