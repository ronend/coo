import { useEffect, useState } from 'react';
import { listFiles, type PaperFile } from './api';

export function FileList() {
  const [files, setFiles] = useState<PaperFile[]>();
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    listFiles().then((result) => setFiles(result.files), (e: Error) => setError(e.message));
  };
  useEffect(load, []);

  if (error) {
    return (
      <div role="alert">
        <p>{error}</p>
        <button onClick={load}>Try again</button>
      </div>
    );
  }
  if (!files) return <p className="muted">Loading…</p>;
  if (files.length === 0) return <p className="muted">No files yet.</p>;
  return (
    <ul className="files">
      {files.map((file) => <li key={file.fileId}>{file.name}</li>)}
    </ul>
  );
}
