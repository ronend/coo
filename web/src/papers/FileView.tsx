import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { deleteFile, getLink, labelFile, type DocumentDetails, type DocumentFile } from './api';
import { Editable } from './Editable';
import { extension, isPdf, isPicture } from './format';
import { FileIcon } from './Icons';
import { useUnlocked } from './lock';
import { Screen } from './Screen';
import { Viewer } from './Viewer';

const PdfView = lazy(() => import('./PdfView'));

interface Props {
  document: DocumentDetails;
  file: DocumentFile;
  index: number;
  onChange: (document: DocumentDetails) => void;
}

/** One file of a document: a small picture of it that opens it, and what can be done with it. */
export function FileView({ document, file, index, onChange }: Props) {
  const [error, setError] = useState('');
  const unlocked = useUnlocked();
  const [viewing, setViewing] = useState<string>(); // the link, while the file fills the screen
  const { documentId } = document;
  const { fileId, arrived } = file;
  const pdf = isPdf(file);
  const shown = pdf || isPicture(file); // others can only be downloaded
  const several = document.files.length > 1;
  const title = file.label || (several ? `File ${index + 1}` : '');
  const about = title || 'file'; // tells the buttons of several files apart
  const fullTitle = [document.name, title].filter(Boolean).join(' - ');

  const attempt = (action: () => Promise<void>) => {
    setError('');
    action().catch((e: Error) => setError(e.message));
  };

  // Links last five minutes, so get a new one each time. The tab opens first,
  // because browsers block tabs that open after waiting.
  async function open() {
    const tab = window.open('about:blank');
    if (tab) tab.opener = null;
    try {
      const fresh = await getLink(documentId, fileId, true);
      if (tab) tab.location.href = fresh;
      else window.location.assign(fresh);
    } catch (e) {
      tab?.close();
      throw e;
    }
  }

  const view = async () => setViewing(shown ? await getLink(documentId, fileId, true) : '');
  const download = async () => window.location.assign(await getLink(documentId, fileId, false));

  async function remove() {
    if (window.confirm(`Remove “${about}” from this document?`)) onChange(await deleteFile(documentId, fileId));
  }

  const close = () => setViewing(undefined);
  return (
    <section aria-label={title || 'Document'} className="preview">
      <Editable
        label={`Label of ${about}`} value={file.label} maxLength={50} placeholder="Label, such as front"
        onSave={async (label) => onChange(await labelFile(documentId, fileId, label))}
      >
        {title && <h3>{title}</h3>}
      </Editable>
      {arrived ? (
        <button className="thumbnail" aria-label={`View ${about}`} title="View" onClick={() => attempt(view)}>
          <Thumbnail documentId={documentId} file={file} />
        </button>
      ) : <p className="muted">Uploading…</p>}
      {viewing !== undefined && (
        pdf ? (
          <Suspense fallback={null}><PdfView url={viewing} title={fullTitle} onClose={close} /></Suspense>
        ) : shown ? <Viewer url={viewing} title={fullTitle} onClose={close} /> : (
          <Screen title={fullTitle} onClose={close}>
            <div className="stage">
              <div className="no-view">
                <FileIcon kind={extension(file)} />
                <p>{file.originalFileName}</p>
                <p className="muted">This type of file can’t be shown here.</p>
                <button className="primary" onClick={() => attempt(download)}>Download</button>
                {error && <p role="alert" className="bad">{error}</p>}
              </div>
            </div>
          </Screen>
        )
      )}
      {error && <p role="alert" className="bad">{error}</p>}
      {arrived && (
        <div className="line">
          <button className="small" aria-label={`Download ${about}`} onClick={() => attempt(download)}>Download</button>
          {shown && (
            <button className="small" aria-label={`Open ${about} in a new tab`} onClick={() => attempt(open)}>
              Open in a new tab
            </button>
          )}
          {unlocked && several && document.status !== 'uploading' && (
            <button className="small danger" aria-label={`Remove ${about}`} onClick={() => attempt(remove)}>Remove</button>
          )}
        </div>
      )}
    </section>
  );
}

/** A small picture of the file, or an icon if there is none. The icon also shows while the picture loads. */
function Thumbnail({ documentId, file }: { documentId: string; file: DocumentFile }) {
  const { fileId } = file;
  const pdf = isPdf(file);
  const picture = isPicture(file);
  const place = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState('');
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    if (!pdf && !picture) return;
    let current = true;
    async function load() {
      const link = await getLink(documentId, fileId, true);
      if (!current) return;
      if (picture) return setUrl(link);
      const { firstPage } = await import('./pdf');
      const canvas = await firstPage(link, 400);
      if (!current) return;
      place.current!.replaceChildren(canvas);
      setDrawn(true);
    }
    load().catch(() => {}); // the icon stays, and opening the file says what is wrong
    return () => { current = false; };
  }, [documentId, fileId, pdf, picture]);

  return (
    <>
      {url && <img src={url} alt="" hidden={!drawn} onLoad={() => setDrawn(true)} onError={() => setDrawn(false)} />}
      {pdf && <span ref={place} hidden={!drawn} />}
      {!drawn && <FileIcon kind={extension(file)} />}
    </>
  );
}
