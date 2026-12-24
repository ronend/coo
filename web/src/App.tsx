import { useState } from 'react';
import { signIn, signOut } from './auth';
import { DocumentList } from './papers/DocumentList';
import { DocumentView } from './papers/DocumentView';
import { Upload } from './papers/Upload';
import { useParams } from './url';

export function App() {
  const open = useParams().get('document');
  const [uploading, setUploading] = useState(false);
  const [version, setVersion] = useState(0); // goes up when the list must reload

  return (
    <>
      <header>
        <h1>coo</h1>
        <div className="actions">
          {!open && <button className="primary" onClick={() => setUploading(true)}>Upload</button>}
          <button onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main>
        {open
          ? <DocumentView key={open} id={open} />
          : <DocumentList version={version} onUpload={() => setUploading(true)} />}
      </main>
      {uploading && <Upload onClose={() => setUploading(false)} onDone={() => setVersion(version + 1)} />}
    </>
  );
}

export function SignIn({ failed = false }: { failed?: boolean }) {
  const [trust, setTrust] = useState(false);
  return (
    <main className="sign-in">
      <h1>coo</h1>
      {failed && <p role="alert" className="bad">Sign-in didn't work. Try again.</p>}
      <label>
        <input
          type="checkbox" checked={trust} aria-describedby="trust-hint"
          onChange={(e) => setTrust(e.target.checked)}
        />
        Trust this device for 30 days
      </label>
      <p id="trust-hint" className="muted">
        You won't be asked for a password or code. Only for your own device, with a screen lock. Signing out ends it.
      </p>
      <button className="primary" onClick={() => signIn(trust)}>Sign in</button>
    </main>
  );
}
