import { useState } from 'react';
import { signOut } from './auth';
import { DocumentList } from './papers/DocumentList';
import { DocumentView } from './papers/DocumentView';
import { SubjectPage } from './papers/SubjectPage';
import { Subjects } from './papers/Subjects';
import { Upload } from './papers/Upload';
import { go, useParams } from './url';

export function App() {
  const params = useParams();
  const open = params.get('document');
  const page = open ? 'document' : params.get('page');
  const subject = params.get('subject') ?? '';
  const [uploading, setUploading] = useState(false);
  const [version, setVersion] = useState(0); // goes up when the list must reload

  return (
    <>
      <header>
        <h1>coo</h1>
        <div className="actions">
          {!page && (
            <>
              <button className="primary" onClick={() => setUploading(true)}>Upload</button>
              <button onClick={() => go('/?page=subjects')}>Subjects</button>
            </>
          )}
          <button onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main>
        {open
          ? <DocumentView key={open} id={open} />
          : page === 'subjects' ? <Subjects />
          : page === 'subject' ? <SubjectPage key={subject} name={subject} />
          : <DocumentList version={version} onUpload={() => setUploading(true)} />}
      </main>
      {uploading && <Upload onClose={() => setUploading(false)} onDone={() => setVersion(version + 1)} />}
    </>
  );
}
