import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

interface Props {
  title: string;
  /** Buttons before Close. */
  controls?: ReactNode;
  /** Zoom buttons, which float at the bottom. */
  zoom?: ReactNode;
  onClose: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  children: ReactNode;
}

/** A dark layer over the page, for looking at one file. Pressing the empty space around the file closes it. */
export function Screen({ title, controls, zoom, onClose, onKeyDown, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressed = useRef<EventTarget>(null); // so that dragging out of the file doesn't close it
  const empty = (target: EventTarget) => target instanceof Element && target.matches('.stage:not(.zoomed)');
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog
      ref={dialog} className="viewer" aria-label={title} onClose={onClose} onKeyDown={onKeyDown}
      onPointerDown={(e) => { pressed.current = e.target; }}
      onClick={(e) => { if (e.target === pressed.current && empty(e.target)) dialog.current!.close(); }}
    >
      <div className="bar">
        <strong>{title}</strong>
        <div className="actions">
          {controls}
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
      </div>
      {children}
      {zoom && <div className="zoom" role="group" aria-label="Zoom">{zoom}</div>}
    </dialog>
  );
}
