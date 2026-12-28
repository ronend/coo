import { useEffect, useState, type FormEvent } from 'react';
import { go, subjectUrl } from '../url';
import { changeSubject, listSubjects, type Subject } from './api';
import { subjectKey } from './format';

/** Every subject, to rename, merge or remove. */
export function Subjects() {
  const [subjects, setSubjects] = useState<Subject[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    listSubjects().then(setSubjects, (e: Error) => setError(e.message));
  }, []);

  /** Rename a subject, or remove it with an empty name. False if the user changed their mind. */
  async function change({ name }: Subject, newName: string): Promise<boolean> {
    const same = (a: string, b: string) => subjectKey(a) === subjectKey(b);
    const other = subjects!.find((s) => same(s.name, newName) && !same(s.name, name));
    if (!newName && !window.confirm(`Remove “${name}”? Its documents are kept, without a subject.`)) return false;
    if (other && !window.confirm(`“${other.name}” already exists. Move all documents of “${name}” to it?`)) return false;
    setSubjects(await changeSubject(name, newName));
    return true;
  }

  return (
    <>
      <div className="bar"><button className="small" onClick={() => go('/')}>← Documents</button></div>
      <h2>Subjects</h2>
      <p className="muted">
        Who or what your documents belong to. A new one appears when a document gets it, and goes when no document has it.
      </p>
      {error ? <p role="alert" className="notice">{error}</p>
        : !subjects ? <div role="status" aria-label="Loading subjects" className="skeleton"><span /><span /></div>
        : subjects.length === 0 ? <p className="notice">No subjects yet. Unlock a document to give it one.</p>
        : <ul className="subjects">{subjects.map((s) => <Row key={s.name} subject={s} onChange={change} />)}</ul>}
    </>
  );
}

interface RowProps {
  subject: Subject;
  onChange: (subject: Subject, newName: string) => Promise<boolean>;
}

function Row({ subject, onChange }: RowProps) {
  const { name, documents } = subject;
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function change(newName: string) {
    setBusy(true);
    setError('');
    try {
      if (await onChange(subject, newName)) setDraft(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const newName = draft!.trim();
    if (newName === name) setDraft(undefined);
    else if (newName) change(newName);
  }

  return (
    <li>
      {draft === undefined ? (
        <div className="line">
          <button className="link" onClick={() => go(subjectUrl(name))}>{name}</button>
          <span className="muted count">{documents === 1 ? '1 document' : `${documents} documents`}</span>
          <button className="small" aria-label={`Rename ${name}`} disabled={busy} onClick={() => setDraft(name)}>Rename</button>
          <button className="small danger" aria-label={`Remove ${name}`} disabled={busy} onClick={() => change('')}>Remove</button>
        </div>
      ) : (
        <form className="edit" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && setDraft(undefined)}>
          <input
            aria-label={`New name for ${name}`} autoFocus required maxLength={100} autoComplete="off" readOnly={busy}
            value={draft} onChange={(e) => setDraft(e.target.value)}
          />
          <button className="small primary" disabled={busy}>Save</button>
          <button type="button" className="small" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
        </form>
      )}
      {error && <p role="alert" className="bad">{error}</p>}
    </li>
  );
}
