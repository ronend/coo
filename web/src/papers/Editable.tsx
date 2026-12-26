import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useUnlocked, useUnsaved } from './lock';

interface Props {
  label: string;
  value: string;
  /** Defaults to one line of text. */
  type?: 'text' | 'date' | 'paragraph';
  options?: { value: string; label: string }[];
  /** Offered while typing; anything else can be typed too. */
  suggestions?: string[];
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
  onSave: (value: string) => Promise<void>;
  /** What to show while the document is locked. */
  children: ReactNode;
}

/** A value that is a text box while the document is unlocked. Locking drops what wasn't saved. */
export function Editable({ children, ...box }: Props) {
  return useUnlocked() ? <Box {...box} /> : children;
}

/** Enter saves and Esc undoes. */
function Box({
  label, value, type = 'text', options, suggestions, placeholder, required, maxLength = 500, onSave,
}: Omit<Props, 'children'>) {
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const list = useId();
  const changed = draft !== undefined && draft !== value;
  useUnsaved(changed);

  const undo = () => { setDraft(undefined); setError(''); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    try {
      await onSave(draft.trim());
      undo();
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  }

  const shared = {
    'aria-label': label, value: draft ?? value, readOnly: saving, required, maxLength, placeholder,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
  };
  return (
    <form className="edit" onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && undo()}>
      {options ? (
        <select aria-label={label} value={shared.value} disabled={saving} onChange={shared.onChange}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : type === 'paragraph' ? (
        <textarea {...shared} rows={3} />
      ) : (
        <input {...shared} type={type} autoComplete="off" list={suggestions && list} />
      )}
      {suggestions && <datalist id={list}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
      {changed && (
        <>
          <button className="small primary" aria-label={`Save ${label}`} disabled={saving}>Save</button>
          <button type="button" className="small" aria-label={`Undo ${label}`} disabled={saving} onClick={undo}>Undo</button>
        </>
      )}
      {error && <p role="alert" className="bad">{error}</p>}
    </form>
  );
}
