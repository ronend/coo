import { readdirSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const from = 'node_modules/pdfjs-dist';

/** Puts what pdf.js loads by itself, for some fonts and scans, into the build at /pdfjs. */
export const pdfFiles: Plugin = {
  name: 'pdf-files',
  apply: 'build',
  generateBundle() {
    for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
      for (const name of readdirSync(`${from}/${folder}`)) {
        // The content policy doesn't allow WebAssembly, so only the plain versions are used.
        if (/\.wasm$|^quickjs/.test(name)) continue;
        this.emitFile({ type: 'asset', fileName: `pdfjs/${folder}/${name}`, source: readFileSync(`${from}/${folder}/${name}`) });
      }
    }
  },
};
