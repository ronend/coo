// Loaded only when there is a PDF to show, because pdf.js is large.
import { getDocument, PDFWorker } from 'pdfjs-dist';
import Worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';

const files = new URL(import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdfjs/', window.location.href).href;
let worker: PDFWorker | undefined;

/** Start loading a PDF. Call `destroy` on the result when done with it. */
export function openPdf(url: string) {
  worker ??= PDFWorker.create({ port: new Worker() });
  return getDocument({
    url, worker,
    cMapUrl: `${files}cmaps/`, standardFontDataUrl: `${files}standard_fonts/`, wasmUrl: `${files}wasm/`,
    useWasm: false, // the content policy doesn't allow it
  });
}

/** The first page as a picture, `width` pixels wide. */
export async function firstPage(url: string, width: number): Promise<HTMLCanvasElement> {
  const task = openPdf(url);
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.min(Math.round(viewport.height), width * 3); // a very long page is cut
    await page.render({ canvas, viewport }).promise;
    return canvas;
  } finally {
    void task.destroy();
  }
}
