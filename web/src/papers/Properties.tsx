import { useState } from 'react';
import type { Changes, DocumentDetails } from './api';
import { Editable } from './Editable';
import { DOC_TYPES, day, words } from './format';

interface Props {
  document: DocumentDetails;
  onSave: (changes: Changes) => Promise<void>;
}

/** What every document has, whether AI has read it or not. */
export function Properties({ document, onSave }: Props) {
  const [error, setError] = useState('');
  const { docType, state, issueDate, expiryDate, tag, description } = document;
  const archived = state === 'archived';
  const types = DOC_TYPES.map((type) => ({ value: type, label: words(type) }));
  const shown = (text: string) => (text ? <span className="value">{text}</span> : <span className="muted">Not set</span>);

  function switchState() {
    setError('');
    onSave({ state: archived ? 'current' : 'archived' }).catch((e: Error) => setError(e.message));
  }

  return (
    <dl className="properties">
      <div>
        <dt>Type</dt>
        <dd>
          <Editable label="type" value={docType ?? 'other'} options={types} onSave={(value) => onSave({ docType: value })}>
            {(edit) => <div className="line">{shown(docType ? words(docType) : '')}{edit}</div>}
          </Editable>
        </dd>
      </div>
      <div>
        <dt>Status</dt>
        <dd>
          <div className="line">
            {shown(archived ? 'Archived' : 'Current')}
            <button className="small" onClick={switchState}>{archived ? 'Make current' : 'Archive'}</button>
          </div>
          {error && <p role="alert" className="bad">{error}</p>}
        </dd>
      </div>
      <div>
        <dt>Issue date</dt>
        <dd>
          <Editable label="issue date" type="date" value={issueDate} onSave={(value) => onSave({ issueDate: value })}>
            {(edit) => <div className="line">{shown(issueDate && day(issueDate))}{edit}</div>}
          </Editable>
        </dd>
      </div>
      <div>
        <dt>Expiry date</dt>
        <dd>
          <Editable label="expiry date" type="date" value={expiryDate} onSave={(value) => onSave({ expiryDate: value })}>
            {(edit) => <div className="line">{shown(expiryDate && day(expiryDate))}{edit}</div>}
          </Editable>
        </dd>
      </div>
      <div>
        <dt>Tag</dt>
        <dd>
          <Editable label="tag" value={tag} maxLength={50} onSave={(value) => onSave({ tag: value })}>
            {(edit) => <div className="line">{shown(tag)}{edit}</div>}
          </Editable>
        </dd>
      </div>
      <div className="wide">
        <dt>Description</dt>
        <dd>
          <Editable
            label="description" type="paragraph" value={description} maxLength={1000}
            onSave={(value) => onSave({ description: value })}
          >
            {(edit) => <div className="line">{shown(description)}{edit}</div>}
          </Editable>
        </dd>
      </div>
    </dl>
  );
}
