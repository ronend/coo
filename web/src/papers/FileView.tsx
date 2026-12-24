import { useEffect, useState } from 'react';
import { go, withParams } from '../url';
import { correctFile, deleteFile, getFile, getLink, type Changes, type Field, type FileDetails } from './api';
import { Editable } from './Editable';
import { DOC_TYPES, STATUS, day, masked, words } from './format';

const back = () => go(withParams({ file: '' }));

export function FileView({ id }: { id: string }) {
  const [file, setFile] = useState<FileDetails>();
  const [error, setError] = useState('');

  useEffect(() => {
    let timer = 0;
    let current = true;
    const load = () =>
      getFile(id).then(
        (next) => {
          if (!current) return;
          setFile(next);
          if (next.status === 'uploading' || next.status === 'processing') timer = window.setTimeout(load, 3000);
        },
        (e: Error) => current && setError(e.message),
      );
    load();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [id]);

  const attempt = (action: () => Promise<void>) => {
    setError('');
    action().catch((e: Error) => setError(e.message));
  };
  const save = async (changes: Changes) => setFile(await correctFile(id, changes));

  const backButton = <button className="small" onClick={back}>← Files</button>;
  if (!file) {
    return (
      <>
        {backButton}
        {error
          ? <p role="alert" className="notice">{error}</p>
          : <div role="status" aria-label="Loading file" className="skeleton page"><span /><span /><span /></div>}
      </>
    );
  }

  const ready = file.status === 'ready';
  const stored = file.status !== 'uploading';

  return (
    <article>
      <div className="bar">
        {backButton}
        <div className="actions">
          <button disabled={!stored} onClick={() => attempt(async () => window.location.assign(await getLink(id, false)))}>
            Download
          </button>
          <button
            className="danger"
            onClick={() => window.confirm(`Delete “${file.name}”?`) && attempt(async () => { await deleteFile(id); back(); })}
          >
            Delete
          </button>
        </div>
      </div>
      {error && <p role="alert" className="bad">{error}</p>}

      <Editable label="name" value={file.name} required maxLength={200} onSave={(name) => save({ name })}>
        {(edit) => <div className="line"><h2>{file.name}</h2>{edit}</div>}
      </Editable>
      {ready && (
        <>
          <Editable
            label="second name" value={file.secondaryName ?? ''} maxLength={200}
            onSave={(secondaryName) => save({ secondaryName })}
          >
            {(edit) => <div className="line muted"><span>{file.secondaryName || 'No second name'}</span>{edit}</div>}
          </Editable>
          <Editable
            label="type" value={file.docType ?? 'other'} options={DOC_TYPES.map((t) => ({ value: t, label: words(t) }))}
            onSave={(docType) => save({ docType })}
          >
            {(edit) => <div className="line muted"><span>{words(file.docType ?? 'other')}</span>{edit}</div>}
          </Editable>
          {file.summary && <p>{file.summary}</p>}
        </>
      )}
      <p className="muted">Added {day(file.createdAt)} · {file.originalFileName}</p>

      {ready ? (
        <div className="columns">
          <section aria-label="Details">
            <Values fields={file.fields} onSave={(key, value) => save({ fields: { [key]: value } })} />
          </section>
          <Preview file={file} />
        </div>
      ) : (
        // Not read, or not yet: the document itself is what there is to see.
        <>
          <p role="status">{[STATUS[file.status], file.error].filter(Boolean).join('. ')}</p>
          {stored && <Preview file={file} />}
        </>
      )}
    </article>
  );
}

function Values({ fields, onSave }: { fields: Field[]; onSave: (key: string, value: string) => Promise<void> }) {
  const [find, setFind] = useState('');
  const text = find.trim().toLowerCase();
  const shown = fields.filter((f) =>
    [f.label, f.value, f.type === 'date' ? day(f.value) : ''].some((part) => part.toLowerCase().includes(text)));
  return (
    <>
      <input type="search" className="wide" placeholder="Find a value…" aria-label="Find a value"
        value={find} onChange={(e) => setFind(e.target.value)} />
      <ul className="values">
        {shown.map((field) => <Value key={field.key} field={field} onSave={(value) => onSave(field.key, value)} />)}
      </ul>
      {shown.length === 0 && <p className="muted">{fields.length ? 'No values match.' : 'No values were found.'}</p>}
      <p className="muted">Read by AI. Check against the document.</p>
    </>
  );
}

function Value({ field, onSave }: { field: Field; onSave: (value: string) => Promise<void> }) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState('');

  async function copy() {
    const done = await navigator.clipboard.writeText(field.value).then(() => 'Copied', () => "Couldn't copy");
    setCopied(done);
    window.setTimeout(() => setCopied(''), 1500);
  }

  const text = field.sensitive && !visible ? masked(field.value) : field.type === 'date' ? day(field.value) : field.value;
  return (
    <li>
      <div className="muted label">
        {field.label}
        {field.check && <span className="tag warn">Check this</span>}
        {field.edited && <span className="tag">Edited</span>}
      </div>
      <Editable
        label={field.label} value={field.value} onSave={onSave}
        placeholder={field.type === 'date' ? 'YYYY-MM-DD' : 'Leave empty to remove'}
      >
        {(edit) => (
          <div className="line">
            <span className="value">{text}</span>
            {field.sensitive && (
              <button className="small" aria-label={`${visible ? 'Hide' : 'Show'} ${field.label}`} onClick={() => setVisible(!visible)}>
                {visible ? 'Hide' : 'Show'}
              </button>
            )}
            {edit}
            <button className="small" aria-label={copied ? undefined : `Copy ${field.label}`} aria-live="polite" onClick={copy}>
              {copied || 'Copy'}
            </button>
          </div>
        )}
      </Editable>
    </li>
  );
}

function Preview({ file }: { file: FileDetails }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    getLink(file.fileId, true).then(setUrl, (e: Error) => setError(e.message));
  }, [file.fileId]);

  // Links last five minutes, so get a new one each time. The tab opens first,
  // because browsers block tabs that open after waiting.
  async function open() {
    const tab = window.open('about:blank');
    if (tab) tab.opener = null;
    try {
      const fresh = await getLink(file.fileId, true);
      if (tab) tab.location.href = fresh;
      else window.location.assign(fresh);
    } catch (e) {
      tab?.close();
      setError((e as Error).message);
    }
  }

  return (
    <section aria-label="Document" className="preview">
      {url && (file.contentType === 'application/pdf'
        ? <iframe src={url} title={file.name} />
        : <img src={url} alt={file.name} />)}
      {error && <p role="alert" className="bad">{error}</p>}
      <button className="small" onClick={open}>Open in a new tab</button>
    </section>
  );
}
