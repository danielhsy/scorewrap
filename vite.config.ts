import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
import { toHtml } from 'hast-util-to-html';

// The demo (npm run dev): the tunes in demo/tunes, drawn by the library as it is now, again on every
// save, of the library or a tune.
const here = dirname(fileURLToPath(import.meta.url));
const TUNES = join(here, 'demo', 'tunes');

function demo(): Plugin {
	let server: ViteDevServer;
	return {
		name: 'scorewrap-demo',
		configureServer(s) {
			server = s;
		},
		async transformIndexHtml(html) {
			const { scorewrap } = (await server.ssrLoadModule(
				'/src/index.ts'
			)) as typeof import('./src/index.js');
			const page = await scorewrap();
			const files = readdirSync(TUNES)
				.filter((file) => file.endsWith('.abc'))
				.sort();
			const tunes = files.map((file) => {
				const name = basename(file, '.abc');
				let drawn: string;
				try {
					drawn = toHtml(page.draw(readFileSync(join(TUNES, file), 'utf8')));
				} catch (error) {
					drawn = `<p class="demo-error">${(error as Error).message}</p>`;
				}
				return `<section><h2>${name}</h2>${drawn}</section>`;
			});
			return html.replace('<!-- tunes -->', toHtml(page.shapes()) + tunes.join(''));
		},
		handleHotUpdate({ file, server }) {
			if (file.startsWith(join(here, 'src')) || file.startsWith(TUNES)) {
				server.ws.send({ type: 'full-reload' });
				return [];
			}
		}
	};
}

export default defineConfig({
	plugins: [demo()],
	server: { open: '/demo/' }
});
