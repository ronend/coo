import { useState, type FormEvent } from 'react';
import { changeDocuments, type BulkChanges, type PaperDocument } from './api';

interface Props {
  /** The documents on screen. Only these are changed, even if others were picked before a filter hid them. */
  documents: PaperDocument[];
  picked: ReadonlySet<string>;
  known: string[];
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onPick: (picked: ReadonlySet<string>) => void;
  /** Called after trying, even if it failed, because some documents may have changed. */
  onDone: () => void;
}

const count = (n: number) => (n === 1 ? '1 document' : `${n} documents`);

/** Selects all documents, and tags, marks or archives the selected ones. */
export function BulkActions({ documents, picked, known, busy, onBusy, onPick, onDone }: Props) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const selected = documents.filter((d) => picked.has(d.documentId));
  const ids = selected.map((d) => d.documentId);
  const marked = selected.every((d) => d.documentMarked);
  const archived = selected.filter((d) => d.state === 'archived').length;
  const allArchived = archived === ids.length;
  const all = ids.length === documents.length;

  function clear() {
    onPick(new Set());
    setDraft('');
    setError('');
  }

  /** `result` is how to say that it's done, such as "Archived". */
  async function change(changes: BulkChanges, result: string) {
    onBusy(true);
    setError('');
    setDone('');
    try {
      await changeDocuments(ids, changes);
      clear();
      setDone(`${result} ${count(ids.length)}.`);
    } catch (e) {
      setError((e as Error).message);
    }
    onBusy(false);
    onDone();
  }
  function tag(event: FormEvent) {
    event.preventDefault();
    const tags = draft.split(',').map((text) => text.trim()).filter(Boolean);
    if (!busy && tags.length) change({ addTags: tags }, 'Tagged');
  }

  return (
    <div className="bulk" onKeyDown={(e) => e.key === 'Escape' && !busy && clear()}>
      <label className="check pick">
        <input
          type="checkbox" checked={all} disabled={busy}
          ref={(box) => { if (box) box.indeterminate = ids.length > 0 && !all; }}
          onChange={() => (all ? clear() : onPick(new Set(documents.map((d) => d.documentId))))}
        />
        {ids.length ? `${ids.length} selected` : 'Select all'}
      </label>
      {ids.length > 0 && (
        <>
          <form className="edit" aria-label="Tag the selected documents" onSubmit={tag}>
            <input
              aria-label="Tags to add" placeholder="Separate tags with commas" list="known-tags" required autoComplete="off"
              readOnly={busy} value={draft} onChange={(e) => setDraft(e.target.value)}
            />
            <datalist id="known-tags">{known.map((name) => <option key={name} value={name} />)}</datalist>
            <button className="small primary" disabled={busy}>Add tags</button>
          </form>
          <div className="actions">
            <button
              className="small" disabled={busy || archived > 0} title={archived ? 'Archived documents can’t be marked' : undefined}
              onClick={() => change({ documentMarked: !marked }, marked ? 'Unmarked' : 'Marked')}
            >
              {marked ? 'Unmark' : 'Mark'}
            </button>
            <button
              className="small" disabled={busy}
              onClick={() => (allArchived ? change({ state: 'current' }, 'Made current:') : change({ state: 'archived' }, 'Archived'))}
            >
              {allArchived ? 'Make current' : 'Archive'}
            </button>
            <button className="small" disabled={busy} onClick={clear}>Cancel</button>
          </div>
        </>
      )}
      <span role="status" className="muted">{busy ? 'Saving…' : ids.length === 0 && done}</span>
      {error && ids.length > 0 && <p role="alert" className="bad wide">{error}</p>}
    </div>
  );
}
