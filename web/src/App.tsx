import { useState } from 'react';
import { isTrusted, signIn, signOut, trustDevice } from './auth';
import { DocumentList } from './papers/DocumentList';
import { DocumentView } from './papers/DocumentView';
import { Upload } from './papers/Upload';
import { useParams } from './url';

export function App() {
  const open = useParams().get('document');
  const [uploading, setUploading] = useState(false);
  const [version, setVersion] = useState(0); // goes up when the list must reload
  const [trusted, setTrusted] = useState(isTrusted);

  function trust() {
    if (!window.confirm('Stay signed in on this device for 30 days?\n\nOnly do this on your own device, with a screen lock. Signing out ends it.')) return;
    trustDevice();
    setTrusted(true);
  }

  return (
    <>
      <header>
        <h1>coo</h1>
        <div className="actions">
          {!open && <button className="primary" onClick={() => setUploading(true)}>Upload</button>}
          {!trusted && <button onClick={trust}>Trust this device</button>}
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

export function SignInFailed() {
  return (
    <main>
      <h1>coo</h1>
      <p role="alert">Sign-in didn't work.</p>
      <button className="primary" onClick={signIn}>Sign in</button>
    </main>
  );
}
