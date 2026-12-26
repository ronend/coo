import { useEffect, useState, type ReactNode } from 'react';
import { listSubjects, type Changes, type DocumentDetails } from './api';
import { Editable } from './Editable';
import { DOC_TYPES, day, words } from './format';
import { useUnlocked } from './lock';

interface Props {
  document: DocumentDetails;
  onSave: (changes: Changes) => Promise<void>;
}

/** What every document has, whether AI has read it or not. */
export function Properties({ document, onSave }: Props) {
  const unlocked = useUnlocked();
  const [subjects, setSubjects] = useState<string[]>([]);
  const [error, setError] = useState('');
  const { docType, state, subject, issueDate, expiryDate, tags, description } = document;
  const archived = state === 'archived';
  const types = DOC_TYPES.map((type) => ({ value: type, label: words(type) }));
  if (!docType) types.unshift({ value: '', label: 'Not set' });

  useEffect(() => {
    // Only suggestions, so it doesn't matter if they can't be loaded.
    if (unlocked) listSubjects().then((found) => setSubjects(found.map((s) => s.name)), () => {});
  }, [unlocked]);

  function switchState() {
    setError('');
    onSave({ state: archived ? 'current' : 'archived' }).catch((e: Error) => setError(e.message));
  }

  return (
    <dl className="properties">
      <Row name="Subject">
        <Editable
          label="Subject" value={subject} maxLength={100} suggestions={subjects} placeholder="Whose document this is"
          onSave={(value) => onSave({ subject: value })}
        >
          {shown(subject)}
        </Editable>
      </Row>
      <Row name="Type">
        <Editable label="Type" value={docType ?? ''} options={types} onSave={(value) => onSave({ docType: value })}>
          {shown(docType ? words(docType) : '')}
        </Editable>
      </Row>
      <Row name="Issue date">
        <Editable label="Issue date" type="date" value={issueDate} onSave={(value) => onSave({ issueDate: value })}>
          {shown(issueDate && day(issueDate))}
        </Editable>
      </Row>
      <Row name="Expiry date">
        <Editable label="Expiry date" type="date" value={expiryDate} onSave={(value) => onSave({ expiryDate: value })}>
          {shown(expiryDate && day(expiryDate))}
        </Editable>
      </Row>
      <Row name="Tags">
        <Editable
          label="Tags" value={tags.join(', ')} placeholder="Separate tags with commas"
          onSave={(value) => onSave({ tags: value.split(',').map((tag) => tag.trim()).filter(Boolean) })}
        >
          {tags.length ? <ul className="tags">{tags.map((tag) => <li key={tag}>{tag}</li>)}</ul> : shown('')}
        </Editable>
      </Row>
      <Row name="Status">
        <div className="line">
          {shown(archived ? 'Archived' : 'Current')}
          {unlocked && <button className="small" onClick={switchState}>{archived ? 'Make current' : 'Archive'}</button>}
        </div>
        {error && <p role="alert" className="bad">{error}</p>}
      </Row>
      <Row name="Description" wide>
        <Editable
          label="Description" type="paragraph" value={description} maxLength={1000}
          onSave={(value) => onSave({ description: value })}
        >
          {shown(description)}
        </Editable>
      </Row>
    </dl>
  );
}

const shown = (text: string) => (text ? <span className="value">{text}</span> : <span className="muted">Not set</span>);

function Row({ name, wide, children }: { name: string; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? 'wide' : undefined}><dt>{name}</dt><dd>{children}</dd></div>;
}
