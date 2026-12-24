import { useEffect, useState, type MouseEvent } from 'react';
import { go, useParams, withParams } from '../url';
import { listFiles, type FileList as Result, type PaperFile } from './api';
import { STATUS, day, words } from './format';

const OPERATORS = { contains: 'contains', eq: 'is', lt: 'is before / under', gt: 'is after / over' };

/** The API query for the filters in the page address. */
function toQuery(params: URLSearchParams): string {
  const query = new URLSearchParams();
  const [q, type, field, value] = ['q', 'type', 'field', 'value'].map((name) => params.get(name)?.trim());
  if (q) query.set('q', q);
  if (type) query.append('filter', `doc_type:eq:${type}`);
  if (field && value) query.append('filter', `${field}:${params.get('op') ?? 'contains'}:${value}`);
  return query.toString();
}

export function FileList({ version, onUpload }: { version: number; onUpload: () => void }) {
  const params = useParams();
  const query = toQuery(params);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let timer = 0;
    let current = true;
    const load = () =>
      listFiles(new URLSearchParams(query)).then(
        (next) => {
          if (!current) return;
          setResult(next);
          setError('');
          const waiting = next.files.some((f) => f.status === 'uploading' || f.status === 'processing');
          if (waiting) timer = window.setTimeout(load, 3000);
        },
        (e: Error) => current && setError(e.message),
      );
    timer = window.setTimeout(load, query ? 250 : 0); // wait for a pause in typing
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, version, attempt]);

  const set = (changes: Record<string, string>) => go(withParams(changes), true);
  const get = (name: string) => params.get(name) ?? '';
  // Keep a chosen option in its menu even if no file has it any more.
  const options = (found: string[] = [], chosen: string) =>
    (chosen && !found.includes(chosen) ? [chosen, ...found] : found).map((key) => (
      <option key={key} value={key}>{words(key)}</option>
    ));

  return (
    <>
      <search className="filters">
        <input
          type="search" className="wide" placeholder="Search files…" aria-label="Search files"
          value={get('q')} onChange={(e) => set({ q: e.target.value })}
        />
        <select aria-label="Type" value={get('type')} onChange={(e) => set({ type: e.target.value })}>
          <option value="">All types</option>
          {options(result?.filters.docTypes, get('type'))}
        </select>
        <select
          aria-label="Field" value={get('field')}
          onChange={(e) => set(e.target.value ? { field: e.target.value } : { field: '', op: '', value: '' })}
        >
          <option value="">Any field</option>
          {options(result?.filters.fieldKeys, get('field'))}
        </select>
        {get('field') && (
          <>
            <select aria-label="Condition" value={get('op') || 'contains'} onChange={(e) => set({ op: e.target.value })}>
              {Object.entries(OPERATORS).map(([op, label]) => <option key={op} value={op}>{label}</option>)}
            </select>
            <input
              aria-label="Value" value={get('value')} onChange={(e) => set({ value: e.target.value })}
              placeholder={/date/.test(get('field')) ? 'YYYY-MM-DD' : 'Value'}
            />
          </>
        )}
      </search>

      {error ? (
        <div role="alert" className="notice">
          <p>{error}</p>
          <button onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button>
        </div>
      ) : !result ? (
        <Skeleton />
      ) : result.files.length > 0 ? (
        <ul className="files">{result.files.map((file) => <Row key={file.fileId} file={file} />)}</ul>
      ) : query ? (
        <div className="notice">
          <p>No files match.</p>
          <button onClick={() => go('/', true)}>Clear filters</button>
        </div>
      ) : (
        <div className="notice">
          <p>No files yet. Upload a passport, a bill or any other document to start.</p>
          <button className="primary" onClick={onUpload}>Upload a file</button>
        </div>
      )}
    </>
  );
}

function Row({ file }: { file: PaperFile }) {
  const url = withParams({ file: file.fileId });
  function open(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return; // open in a new tab
    event.preventDefault();
    go(url);
  }
  const status = STATUS[file.status];
  return (
    <li>
      <a href={url} onClick={open}>
        <span className="name">{file.name}</span>
        <span className={status ? 'side muted' : 'side'}>
          {status || (file.docType && words(file.docType))}
        </span>
        <span className="muted second">{file.secondaryName}</span>
        <span className="muted side">{day(file.createdAt)}</span>
      </a>
    </li>
  );
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading files">
      <ul className="files" aria-hidden="true">
        {[60, 45, 70, 50].map((width) => (
          <li key={width} className="skeleton">
            <span style={{ width: `${width / 2}%` }} />
            <span style={{ width: `${width}%` }} />
          </li>
        ))}
      </ul>
    </div>
  );
}
