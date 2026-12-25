import { useState, type FormEvent, type ReactNode } from 'react';

interface Props {
  label: string;
  value: string;
  /** Defaults to one line of text. */
  type?: 'text' | 'date' | 'paragraph';
  options?: { value: string; label: string }[];
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
  onSave: (value: string) => Promise<void>;
  /** What to show when not editing. `edit` is the Edit button. */
  children: (edit: ReactNode) => ReactNode;
}

/** A value that turns into a text box. Enter saves and Esc cancels. */
export function Editable({ label, value, type = 'text', options, placeholder, required, maxLength = 500, onSave, children }: Props) {
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (draft === undefined) {
    return children(
      <button className="small" aria-label={`Edit ${label}`} onClick={() => setDraft(value)}>Edit</button>,
    );
  }

  const cancel = () => { setDraft(undefined); setError(''); };

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSave(draft!.trim());
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  }

  const shared = { 'aria-label': label, autoFocus: true, disabled: saving, required };
  return (
    <form className="edit" onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && cancel()}>
      {options ? (
        <select {...shared} value={draft} onChange={(e) => setDraft(e.target.value)}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : type === 'paragraph' ? (
        <textarea {...shared} rows={4} value={draft} maxLength={maxLength} onChange={(e) => setDraft(e.target.value)} />
      ) : (
        <input
          {...shared} type={type} value={draft} maxLength={maxLength} placeholder={placeholder} autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
      <button className="small primary" disabled={saving}>Save</button>
      <button type="button" className="small" disabled={saving} onClick={cancel}>Cancel</button>
      {error && <p role="alert" className="bad">{error}</p>}
    </form>
  );
}
