import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { Screen } from './Screen';

const MAX_ZOOM = 8;
const STEP = 1.4;
interface Size { width: number; height: number }
/** A point inside the stage that should stay still while zooming. */
interface Point { x: number; y: number }

interface Props {
  url: string;
  title: string;
  onClose: () => void;
}

/** One picture over the whole screen. */
export function Viewer({ url, title, onClose }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1); // 1 fits the screen
  const [room, setRoom] = useState<Size>();
  const [picture, setPicture] = useState<Size>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const box = stage.current!;
    // The outer size, because scrollbars come and go.
    const watch = new ResizeObserver(() => setRoom({ width: box.offsetWidth, height: box.offsetHeight }));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  function zoomTo(wanted: number, point?: Point) {
    const box = stage.current!;
    const next = Math.min(MAX_ZOOM, Math.max(1, wanted));
    const { x, y } = point ?? { x: box.clientWidth / 2, y: box.clientHeight / 2 };
    const image = box.querySelector('img')!;
    // Where the point is on the picture, as a share of its size.
    const before = image.getBoundingClientRect();
    const { left, top } = box.getBoundingClientRect();
    const across = (left + x - before.left) / before.width;
    const down = (top + y - before.top) / before.height;
    flushSync(() => setZoom(next));
    const after = image.getBoundingClientRect();
    box.scrollBy(after.left + across * after.width - left - x, after.top + down * after.height - top - y);
  }

  const latest = useRef(zoomTo);
  latest.current = zoomTo;
  const current = useRef(zoom);
  current.current = zoom;

  // React can't stop the page itself from zooming, so listen directly.
  useEffect(() => {
    const box = stage.current!;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return; // plain scrolling moves the picture
      event.preventDefault(); // a trackpad pinch arrives as Ctrl and wheel
      const { left, top } = box.getBoundingClientRect();
      latest.current(current.current * Math.exp(-event.deltaY / 200), { x: event.clientX - left, y: event.clientY - top });
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  }, []);

  function keys(event: KeyboardEvent) {
    if (!picture || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') zoomTo(zoom * STEP);
    else if (event.key === '-') zoomTo(zoom / STEP);
    else if (event.key === '0') zoomTo(1);
  }

  function drag(event: PointerEvent) {
    // Touch screens already scroll by dragging.
    if (event.pointerType === 'mouse' && event.buttons === 1) stage.current!.scrollBy(-event.movementX, -event.movementY);
  }

  const fit = room && picture && Math.min(room.width / picture.width, room.height / picture.height);
  const controls = (
    <>
      <button aria-label="Zoom out" disabled={!picture || zoom <= 1} onClick={() => zoomTo(zoom / STEP)}>−</button>
      <button aria-label="Fit to screen" disabled={!picture} onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
      <button aria-label="Zoom in" disabled={!picture || zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom * STEP)}>+</button>
    </>
  );
  return (
    <Screen title={title} controls={controls} onClose={onClose} onKeyDown={keys}>
      <div ref={stage} className={zoom > 1 ? 'stage zoomed' : 'stage'} tabIndex={0} onPointerMove={drag}>
        {failed && <p role="alert">The picture can't be shown. Close this and try again.</p>}
        <img
          src={url} alt={title} draggable={false} hidden={failed}
          style={fit ? { width: picture.width * fit * zoom, height: picture.height * fit * zoom } : { visibility: 'hidden' }}
          onLoad={(e) => setPicture({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setFailed(true)}
          onDoubleClick={(e) => {
            const { left, top } = stage.current!.getBoundingClientRect();
            zoomTo(zoom > 1 ? 1 : 2.5, { x: e.clientX - left, y: e.clientY - top });
          }}
        />
      </div>
    </Screen>
  );
}
