import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { openPdf } from './pdf'; // first: the viewer needs pdf.js to be there
import { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';
import { Screen } from './Screen';

const FIT = 'auto'; // the width of the screen, but not larger than 125%

interface Props {
  url: string;
  title: string;
  onClose: () => void;
}

interface Shown {
  bus: EventBus;
  viewer: PDFViewer;
}

/** A PDF over the whole screen, with all its pages and a search in its text. */
export default function PdfView({ url, title, onClose }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const shown = useRef<Shown>(undefined);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState('');

  useEffect(() => {
    const stop = new AbortController();
    const bus = new EventBus();
    const links = new PDFLinkService({ eventBus: bus, externalLinkTarget: LinkTarget.BLANK });
    const finder = new PDFFindController({ eventBus: bus, linkService: links });
    const viewer = new PDFViewer({
      container: container.current!, eventBus: bus, linkService: links, findController: finder,
      annotationMode: 1, // shows what was filled in on a form, without boxes to type in
      ...{ abortSignal: stop.signal }, // missing from its types
    });
    links.setViewer(viewer);
    shown.current = { bus, viewer };

    let pdf: PDFDocumentProxy;
    bus.on('pagesinit', () => {
      viewer.currentScaleValue = FIT;
      setReady(true);
    });
    const count = ({ current, total }: { current: number; total: number }) => {
      if (total) setResult(`${current} of ${total}`);
    };
    bus.on('updatefindmatchescount', (e: { matchesCount: { current: number; total: number } }) => count(e.matchesCount));
    bus.on('updatefindcontrolstate', async (e: { state: number; rawQuery: string | null; matchesCount: { current: number; total: number } }) => {
      if (e.state === FindState.PENDING) return setResult('Searching…');
      if (e.state !== FindState.NOT_FOUND) return count(e.matchesCount);
      if (!e.rawQuery) return setResult('');
      setResult('Not found');
      if (!(await hasText(pdf)) && !stop.signal.aborted) setResult('This PDF is a scan, without text to search');
    });

    const task = openPdf(url);
    task.promise.then((loaded) => {
      if (stop.signal.aborted) return;
      pdf = loaded;
      viewer.setDocument(loaded);
      links.setDocument(loaded);
    }).catch((e: Error) => {
      if (stop.signal.aborted) return;
      setError(e.name === 'PasswordException'
        ? 'This PDF needs a password. Download it to open it.'
        : 'The PDF can’t be shown. Close this and try again, or download it.');
    });

    const fit = () => {
      if (viewer.currentScaleValue === FIT) viewer.currentScaleValue = FIT;
    };
    window.addEventListener('resize', fit, { signal: stop.signal });
    // The browser's own search finds only the pages that are drawn, so use this one.
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        search.current?.select();
      }
    }, { signal: stop.signal });

    return () => {
      stop.abort();
      viewer.cleanup();
      void task.destroy();
    };
  }, [url]);

  useEffect(() => {
    // Not on touch screens, where it would open the keyboard over the document.
    if (ready && window.matchMedia('(pointer: fine)').matches) search.current!.focus();
  }, [ready]);

  function find(query: string, again: boolean, back = false) {
    if (!query) setResult('');
    shown.current?.bus.dispatch('find', {
      source: window, type: again ? 'again' : '', query, findPrevious: back,
      caseSensitive: false, entireWord: false, highlightAll: true, matchDiacritics: false,
    });
  }

  function change(query: string) {
    setText(query);
    find(query, false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text) find(text, true);
  }

  const controls = (
    <form className="search" role="search" onSubmit={submit}>
      <input
        ref={search} type="search" placeholder="Search in this PDF…" aria-label="Search in this PDF"
        value={text} disabled={!ready} onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            if (text) find(text, true, true);
          } else if (e.key === 'Escape' && text) {
            e.preventDefault(); // clears the search first, and closes the next time
            change('');
          }
        }}
      />
      <span role="status" className="muted">{result}</span>
      <button type="button" aria-label="Previous match" title="Previous match" disabled={!text} onClick={() => find(text, true, true)}>↑</button>
      <button aria-label="Next match" title="Next match" disabled={!text}>↓</button>
    </form>
  );
  const buttons = (
    <>
      <button aria-label="Zoom out" disabled={!ready} onClick={() => shown.current!.viewer.decreaseScale()}>−</button>
      <button aria-label="Zoom in" disabled={!ready} onClick={() => shown.current!.viewer.increaseScale()}>+</button>
    </>
  );
  return (
    <Screen title={title} controls={controls} zoom={buttons} onClose={onClose}>
      <div className="stage pdf">
        {error ? <p role="alert">{error}</p> : !ready && <p role="status">Loading…</p>}
        <div ref={container} className="pages" tabIndex={0}><div className="pdfViewer" /></div>
      </div>
    </Screen>
  );
}

async function hasText(pdf: PDFDocumentProxy): Promise<boolean> {
  for (let number = 1; number <= pdf.numPages; number++) {
    const { items } = await (await pdf.getPage(number)).getTextContent();
    if (items.some((item) => 'str' in item && item.str.trim())) return true;
  }
  return false;
}
