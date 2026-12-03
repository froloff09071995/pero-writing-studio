import { type MapPin, type WorldEntry } from '@pero/core';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal';
import { t } from '../i18n';
import { MAP_PREFIX } from '../store/store';
import { appStore, useApp } from '../store/app-store';
import { pickImageFile, useAssetUrl } from './images';
import styles from './Views.module.css';

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4];
const STEP = 0.005;
const BIG_STEP = 0.025;

const st = () => appStore.getState();
const fail = (e: unknown) => st().showToast(t('image.error', { message: (e as Error).message }));

/** Места — первыми, дальше остальные записи мира; внутри — по алфавиту. */
function sortEntries(list: WorldEntry[]): WorldEntry[] {
  return [...list].sort(
    (a, b) => Number(b.type === 'place') - Number(a.type === 'place') || a.name.localeCompare(b.name),
  );
}

interface Drag {
  worldId: string;
  x: number;
  y: number;
  moved: boolean;
}

/**
 * Карта мест: изображение с метками записей мира. Метку ставят щелчком по карте, двигают мышью
 * или стрелками (Shift — крупный шаг), Delete убирает. Метка места, у которого есть своя карта,
 * открывает её.
 */
export function MapPanel({ id }: { id: string }) {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const focusPin = useApp((s) => s.ui.mapPin);
  const map = project.getMap(id);
  const url = useAssetUrl(map?.image);
  const [zoom, setZoom] = useState(1);
  const [placing, setPlacing] = useState('');
  const [selected, setSelected] = useState<string | undefined>(focusPin);
  const [drag, setDrag] = useState<Drag>();
  const [name, setName] = useState(map?.name ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => setName(map?.name ?? ''), [map?.name]);
  useEffect(() => {
    if (!focusPin) return;
    setSelected(focusPin);
    st().setUi({ mapPin: undefined });
    requestAnimationFrame(() =>
      frame.current
        ?.querySelector<HTMLElement>(`[data-pin="${focusPin}"]`)
        ?.scrollIntoView({ block: 'center', inline: 'center' }),
    );
  }, [focusPin]);

  if (!map) return null;
  const entries = sortEntries([...project.world.values()]);
  const pinned = new Set(map.pins.map((p) => p.worldId));
  const free = entries.filter((w) => !pinned.has(w.id) && w.id !== map.placeId);
  const pins = map.pins.filter((p) => project.world.has(p.worldId));
  const sel = selected ? project.world.get(selected) : undefined;
  const selPin = selected ? pins.find((p) => p.worldId === selected) : undefined;
  const selOwn = sel ? project.mapOfPlace(sel.id) : undefined;
  const selMap = selOwn && selOwn.id !== id ? selOwn : undefined;

  const at = (e: { clientX: number; clientY: number }) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const save = (worldId: string, x: number, y: number) => void st().setMapPin(id, worldId, x, y).catch(fail);
  const openMap = (mapId: string) => st().setUi({ worldId: `${MAP_PREFIX}${mapId}` });

  const onFrameClick = (e: React.MouseEvent) => {
    if (!placing) {
      setSelected(undefined);
      return;
    }
    const { x, y } = at(e);
    save(placing, x, y);
    setSelected(placing);
    setPlacing('');
  };

  const onPinKey = (e: React.KeyboardEvent, p: MapPin) => {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = moves[e.key];
    if (d) {
      e.preventDefault();
      save(p.worldId, p.x + d[0], p.y + d[1]);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void st().removeMapPin(id, p.worldId);
      setSelected(undefined);
    }
  };

  const replace = async () => {
    const file = await pickImageFile();
    if (file) await st().replaceMapImage(id, file.bytes).catch(fail);
  };

  return (
    <div className={styles.mapPanel} onKeyDown={(e) => e.key === 'Escape' && placing && setPlacing('')}>
      <input
        className={styles.nameInput}
        value={name}
        aria-label={t('map.name')}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          const v = name.trim();
          if (v && v !== map.name) void st().updateMap(id, { name: v });
          else setName(map.name);
        }}
      />
      <div className={styles.mapTools}>
        <label className={styles.field}>
          <span>{t('map.addPin')}</span>
          <select value={placing} onChange={(e) => setPlacing(e.target.value)} disabled={free.length === 0}>
            <option value="">{free.length ? t('map.choosePlace') : t('map.allPinned')}</option>
            {free.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('map.depicts')}</span>
          <select
            value={map.placeId ?? ''}
            onChange={(e) => void st().updateMap(id, { placeId: e.target.value || null })}
          >
            <option value="">{t('common.none')}</option>
            {entries
              .filter((w) => w.type === 'place')
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
          </select>
        </label>
        <div className={styles.zoom} role="group" aria-label={t('map.zoom')}>
          <button
            className="icon-btn"
            aria-label={t('map.zoomOut')}
            title={t('map.zoomOut')}
            disabled={zoom <= ZOOMS[0]!}
            onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)]!)}
          >
            −
          </button>
          <button className="btn" title={t('map.zoomReset')} onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button
            className="icon-btn"
            aria-label={t('map.zoomIn')}
            title={t('map.zoomIn')}
            disabled={zoom >= ZOOMS.at(-1)!}
            onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)]!)}
          >
            +
          </button>
        </div>
        <button className="btn" onClick={() => void replace()}>
          {t('map.replace')}
        </button>
        <button className="btn" onClick={() => setConfirmDelete(true)}>
          {t('map.delete')}
        </button>
      </div>

      {placing && (
        <p className={styles.mapHint} role="status">
          {t('map.placeHint', { name: project.world.get(placing)?.name ?? '' })}
        </p>
      )}

      <div className={styles.mapScroll}>
        <div
          ref={frame}
          className={`${styles.mapFrame} ${placing ? styles.mapPlacing : ''}`}
          style={{ width: `${zoom * 100}%` }}
          onClick={onFrameClick}
        >
          {url ? <img src={url} alt={map.name} draggable={false} /> : <div className={styles.mapLoading} />}
          {pins.map((p) => {
            const w = project.world.get(p.worldId)!;
            const pos = drag?.worldId === p.worldId ? drag : p;
            const own = project.mapOfPlace(p.worldId);
            const sub = own && own.id !== id ? own : undefined;
            return (
              <button
                key={p.worldId}
                data-pin={p.worldId}
                className={`${styles.pin} ${sub ? styles.pinMap : ''}`}
                style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}
                aria-pressed={selected === p.worldId}
                aria-label={t('map.pinLabel', { name: w.name })}
                title={sub ? t('map.pinHasMap', { name: w.name }) : w.name}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={() => (sub ? openMap(sub.id) : st().setUi({ worldId: w.id }))}
                onFocus={() => setSelected(p.worldId)}
                onKeyDown={(e) => onPinKey(e, p)}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setSelected(p.worldId);
                  setDrag({ worldId: p.worldId, x: p.x, y: p.y, moved: false });
                }}
                onPointerMove={(e) => {
                  if (drag?.worldId !== p.worldId) return;
                  const { x, y } = at(e);
                  setDrag({
                    worldId: p.worldId,
                    x: Math.min(1, Math.max(0, x)),
                    y: Math.min(1, Math.max(0, y)),
                    moved: true,
                  });
                }}
                onPointerUp={() => {
                  if (drag?.worldId === p.worldId && drag.moved) save(p.worldId, drag.x, drag.y);
                  setDrag(undefined);
                }}
              >
                <span className={styles.pinDot} aria-hidden="true" />
                <span className={styles.pinName}>{w.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {sel && selPin && (
        <div className={styles.pinCard} aria-live="polite">
          <strong>{sel.name}</strong>
          <span className={styles.muted}>{t(`wtype.${sel.type}`)}</span>
          {sel.description && <p className={styles.pinDesc}>{sel.description}</p>}
          <div className={styles.pinActions}>
            <button className="btn" onClick={() => st().setUi({ worldId: sel.id })}>
              {t('map.openEntry')}
            </button>
            {selMap && (
              <button className="btn" onClick={() => openMap(selMap.id)}>
                {t('map.openPlaceMap')}
              </button>
            )}
            <button
              className="btn"
              onClick={() => {
                void st().removeMapPin(id, sel.id);
                setSelected(undefined);
              }}
            >
              {t('map.removePin')}
            </button>
          </div>
          <p className={styles.muted}>{t('map.keysHint')}</p>
        </div>
      )}

      <details className={styles.group}>
        <summary>{t('map.pinList', { n: pins.length })}</summary>
        <div className={styles.groupBody}>
          {pins.length === 0 ? (
            <p className={styles.muted}>{t('map.noPins')}</p>
          ) : (
            <ul className={styles.sceneList}>
              {sortEntries(pins.map((p) => project.world.get(p.worldId)!)).map((w) => (
                <li key={w.id}>
                  <button
                    className={styles.link}
                    onClick={() => {
                      setSelected(w.id);
                      frame.current
                        ?.querySelector<HTMLElement>(`[data-pin="${w.id}"]`)
                        ?.scrollIntoView({ block: 'center', inline: 'center' });
                    }}
                  >
                    {w.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      {confirmDelete && (
        <Modal
          title={t('map.deleteTitle')}
          onClose={() => setConfirmDelete(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  setConfirmDelete(false);
                  void st().deleteMap(id);
                }}
              >
                {t('map.delete')}
              </button>
            </>
          }
        >
          <p>{t('map.deleteText', { name: map.name })}</p>
        </Modal>
      )}
    </div>
  );
}
