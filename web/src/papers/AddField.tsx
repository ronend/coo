import { useState, type FormEvent } from 'react';
import type { Field, NewField } from './api';
import { useUnsaved } from './lock';

const EMPTY: NewField = { label: '', value: '', type: 'text', sensitive: false };

/** A button that opens a form for a field of the user's own. */
export function AddField({ onAdd }: { onAdd: (field: NewField) => Promise<void> }) {
  const [draft, setDraft] = useState<NewField>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useUnsaved(Boolean(draft && (draft.label || draft.value)));

  if (!draft) return <button className="small" onClick={() => setDraft(EMPTY)}>Add field</button>;

  const set = (changes: Partial<NewField>) => setDraft({ ...draft, ...changes });
  const close = () => { setDraft(undefined); setError(''); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onAdd(draft!);
      close();
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  }

  return (
    <form className="add-field" aria-label="Add field" onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <label>
        Name
        <input
          autoFocus required maxLength={100} autoComplete="off" readOnly={saving}
          value={draft.label} onChange={(e) => set({ label: e.target.value })}
        />
      </label>
      <label>
        Kind
        <select disabled={saving} value={draft.type} onChange={(e) => set({ type: e.target.value as Field['type'], value: '' })}>
          <option value="text">Text</option>
          <option value="date">Date</option>
          <option value="number">Number</option>
        </select>
      </label>
      <label className="wide">
        Value
        <input
          type={draft.type === 'date' ? 'date' : 'text'} inputMode={draft.type === 'number' ? 'decimal' : undefined}
          required maxLength={500} autoComplete="off" readOnly={saving}
          value={draft.value} onChange={(e) => set({ value: e.target.value })}
        />
      </label>
      <label className="check wide">
        <input type="checkbox" disabled={saving} checked={draft.sensitive} onChange={(e) => set({ sensitive: e.target.checked })} />
        Hide the value until Show is pressed
      </label>
      {error && <p role="alert" className="bad wide">{error}</p>}
      <div className="actions wide">
        <button className="small primary" disabled={saving}>Add</button>
        <button type="button" className="small" disabled={saving} onClick={close}>Cancel</button>
      </div>
    </form>
  );
}
