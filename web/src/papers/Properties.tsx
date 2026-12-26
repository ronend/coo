import { useEffect, useState, type ReactNode } from 'react';
import { listSubjects, type Changes, type DocumentDetails } from './api';
import { go, subjectUrl } from '../url';
import { Editable } from './Editable';
import { DOC_TYPES, day, words } from './format';
import { CopyButton, Mark } from './Icons';
import { useUnlocked } from './lock';

interface Props {
  document: DocumentDetails;
  onSave: (changes: Changes) => Promise<void>;
  onMark: (item: string, marked: boolean) => Promise<void>;
}

/** What every document has, whether AI has read it or not. */
export function Properties({ document, onSave, onMark }: Props) {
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

  const row = (item: string, copy: string) => ({
    copy, marked: document.marked.includes(item), onMark: (marked: boolean) => onMark(item, marked),
  });

  return (
    <dl className="properties">
      <Row name="Subject" {...row('subject', subject)}>
        <Editable
          label="Subject" value={subject} maxLength={100} suggestions={subjects} placeholder="Whose document this is"
          onSave={(value) => onSave({ subject: value })}
        >
          {subject ? <button className="link" onClick={() => go(subjectUrl(subject))}>{subject}</button> : shown('')}
        </Editable>
      </Row>
      <Row name="Type" {...row('docType', docType ? words(docType) : '')}>
        <Editable label="Type" value={docType ?? ''} options={types} onSave={(value) => onSave({ docType: value })}>
          {shown(docType ? words(docType) : '')}
        </Editable>
      </Row>
      <Row name="Issue date" {...row('issueDate', issueDate)}>
        <Editable label="Issue date" type="date" value={issueDate} onSave={(value) => onSave({ issueDate: value })}>
          {shown(issueDate && day(issueDate))}
        </Editable>
      </Row>
      <Row name="Expiry date" {...row('expiryDate', expiryDate)}>
        <Editable label="Expiry date" type="date" value={expiryDate} onSave={(value) => onSave({ expiryDate: value })}>
          {shown(expiryDate && day(expiryDate))}
        </Editable>
      </Row>
      <Row name="Tags" {...row('tags', tags.join(', '))}>
        <Editable
          label="Tags" value={tags.join(', ')} placeholder="Separate tags with commas"
          onSave={(value) => onSave({ tags: value.split(',').map((tag) => tag.trim()).filter(Boolean) })}
        >
          {tags.length ? <ul className="tags">{tags.map((tag) => <li key={tag}>{tag}</li>)}</ul> : shown('')}
        </Editable>
      </Row>
      <Row name="Status" {...row('state', words(state))}>
        <div className="line">
          {shown(archived ? 'Archived' : 'Current')}
          {unlocked && <button className="small" onClick={switchState}>{archived ? 'Make current' : 'Archive'}</button>}
        </div>
        {error && <p role="alert" className="bad">{error}</p>}
      </Row>
      <Row name="Description" wide {...row('description', description)}>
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

interface RowProps {
  name: string;
  wide?: boolean;
  /** What the copy button copies; there is none when this is empty. */
  copy: string;
  marked: boolean;
  onMark: (marked: boolean) => Promise<void>;
  children: ReactNode;
}

function Row({ name, wide, copy, marked, onMark, children }: RowProps) {
  return (
    <div className={wide ? 'wide' : undefined}>
      <dt>{name}</dt>
      <dd className="line">
        <div className="content">{children}</div>
        <Mark label={name} marked={marked} onMark={onMark} />
        {copy && <CopyButton label={name} value={copy} />}
      </dd>
    </div>
  );
}
