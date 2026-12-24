import { useState } from 'react';
import { signIn, signOut } from './auth';
import { FileList } from './papers/FileList';
import { FileView } from './papers/FileView';
import { Upload } from './papers/Upload';
import { useParams } from './url';

export function App() {
  const file = useParams().get('file');
  const [uploading, setUploading] = useState(false);
  const [version, setVersion] = useState(0); // goes up when the list must reload

  return (
    <>
      <header>
        <h1>coo</h1>
        <div className="actions">
          {!file && <button className="primary" onClick={() => setUploading(true)}>Upload</button>}
          <button onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main>
        {file
          ? <FileView key={file} id={file} />
          : <FileList version={version} onUpload={() => setUploading(true)} />}
      </main>
      {uploading && <Upload onClose={() => setUploading(false)} onDone={() => setVersion(version + 1)} />}
    </>
  );
}

export function SignInFailed() {
  return (
    <main>
      <h1>coo</h1>
      <p role="alert">Sign-in didn't work.</p>
      <button className="primary" onClick={signIn}>Sign in</button>
    </main>
  );
}
