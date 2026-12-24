import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { uploadFile } from './api';

const TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const MAX_BYTES = 20 * 1024 * 1024;

export function Upload({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stop = useRef(new AbortController());
  const [file, setFile] = useState<File>();
  const [name, setName] = useState('');
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const busy = progress !== undefined;

  useEffect(() => dialog.current?.showModal(), []);

  function choose(chosen?: File) {
    if (!chosen || busy) return;
    if (!TYPES.includes(chosen.type)) return setError('Choose a PDF, PNG or JPEG file.');
    if (chosen.size > MAX_BYTES) return setError('Files can be up to 20 MB.');
    if (chosen.size === 0) return setError('This file is empty.');
    setError('');
    setFile(chosen);
    setName(chosen.name.replace(/\.[^.]+$/, '').slice(0, 200));
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    choose(event.dataTransfer.files[0]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file || busy) return;
    setError('');
    setProgress(0);
    stop.current = new AbortController();
    try {
      await uploadFile(file, name, setProgress, stop.current.signal);
      onDone();
      dialog.current?.close();
    } catch (e) {
      setProgress(undefined);
      setError((e as Error).message);
    }
  }

  function closed() {
    stop.current.abort();
    onClose();
  }

  return (
    <dialog ref={dialog} onClose={closed} aria-labelledby="upload-title">
      <form onSubmit={submit}>
        <h2 id="upload-title">Upload a file</h2>
        <label
          className={over ? 'drop over' : 'drop'}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          <input
            type="file" className="hidden-input" accept={TYPES.join()} disabled={busy}
            onChange={(e) => choose(e.target.files?.[0])}
          />
          <strong>{file ? file.name : 'Choose a file, or drop it here'}</strong>
          <span className="muted">PDF, PNG or JPEG, up to 20 MB</span>
        </label>
        <label>
          Name
          <input value={name} maxLength={200} disabled={busy} onChange={(e) => setName(e.target.value)} />
        </label>
        {busy && <progress max={100} value={progress} aria-label="Upload progress" />}
        {error && <p role="alert" className="bad">{error}</p>}
        <div className="actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="primary" disabled={!file || busy}>{busy ? `Uploading ${progress}%` : 'Upload'}</button>
        </div>
      </form>
    </dialog>
  );
}
