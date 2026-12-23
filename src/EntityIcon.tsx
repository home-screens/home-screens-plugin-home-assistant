// The small picture that stands for an entity: a look rule's icon, else the
// picture Home Assistant has for it, else the icon Home Assistant names, else
// the icon its domain and class earn.

import React from 'react';
import type { HAStateObject } from './types';
import { entityDomain } from './types';
import { Icon, iconFor, sentIconRef, type IconRef } from './icons';
import { useMdiIcon } from './mdi-catalog';
import { safeEntityPicture } from './artwork';
import type { ResolvedLook } from './rules';
import { useScale } from './scale';

/** How much bigger than the icon a picture draws. Photos and badges carry
 *  detail a line icon does not and turn to mush at the icon's own size. */
const PICTURE_SCALE = 1.4;

/** A wall display runs for weeks, so one failed load (Home Assistant
 *  restarting) must not cost the entity its picture until the next reload. */
const PICTURE_RETRY_MS = 5 * 60_000;

/** The picture to draw in place of this entity's icon, or null for the icon.
 *  An icon chosen by a look rule wins, as it does in Home Assistant. A
 *  camera's picture is a live snapshot, which the camera view is for. */
export function entityIconPicture(
  state: HAStateObject, look: ResolvedLook | undefined, haUrl: string | undefined,
): string | null {
  if (look?.icon !== undefined) return null;
  if (entityDomain(state.entity_id) === 'camera') return null;
  return safeEntityPicture(state.attributes.entity_picture, haUrl ?? '');
}

/** The picture's URL while it is worth trying, null once it failed to load. `enabled`
 *  is false for a surface that already shows the picture some other way. */
export function useEntityIconPicture(
  state: HAStateObject, look: ResolvedLook | undefined, haUrl: string | undefined,
  enabled = true,
): { url: string | null; onError: () => void } {
  const url = enabled ? entityIconPicture(state, look, haUrl) : null;
  const [failed, setFailed] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (failed === null) return undefined;
    const id = setTimeout(() => setFailed(null), PICTURE_RETRY_MS);
    return () => clearTimeout(id);
  }, [failed]);
  return { url: url === failed ? null : url, onError: () => setFailed(url) };
}

/** The `haIcons` switch, set once around everything a module draws. */
export const HaIconsContext = React.createContext(true);

/** The icon to draw for an entity. Ours stands in until Home Assistant's
 *  arrives, and for good when there is none, so nothing waits or moves. A
 *  look rule that hides the icon is the caller's to honor. */
export function useEntityIconRef(state: HAStateObject | undefined, look?: ResolvedLook): IconRef | undefined {
  const enabled = React.useContext(HaIconsContext);
  const sent = useMdiIcon(
    enabled && state && look?.icon === undefined ? sentIconRef(state) : undefined);
  return look?.icon ?? sent ?? (state && iconFor(state));
}

/** An entity's icon where a picture has no place. */
export function EntityGlyph({ state, look, size, style }: {
  state: HAStateObject; look?: ResolvedLook; size: number; style?: React.CSSProperties;
}) {
  const icon = useEntityIconRef(state, look);
  return <Icon name={icon ?? 'dot'} size={size} style={style} />;
}

export function EntityPicture({ state, url, size, onError, style }: {
  state: HAStateObject; url: string; size: number; onError: () => void;
  style?: React.CSSProperties;
}) {
  const u = useScale();
  return (
    <img
      src={url} alt="" draggable={false} onError={onError}
      style={{
        width: size, height: size, flexShrink: 0, display: 'block', objectFit: 'cover',
        borderRadius: entityDomain(state.entity_id) === 'person' ? 99 : u(6),
        // The tile underneath owns taps and holds; an image would answer a
        // long press with the browser's own menu.
        pointerEvents: 'none',
        ...style,
      }}
    />
  );
}

/** Draws nothing when a look rule says "no icon". The picture overhangs the
 *  icon's box instead of widening it, so names stay lined up down a list
 *  where only some rows have one. */
export function EntityIcon({ state, look, haUrl, size, color, picture = true }: {
  state: HAStateObject; look?: ResolvedLook; haUrl?: string;
  /** Icon size in px, already scaled by the caller. */
  size: number;
  color?: string;
  /** False when the picture is already on screen beside this icon. */
  picture?: boolean;
}) {
  const shown = useEntityIconPicture(state, look, haUrl, picture);
  if (look?.icon === null) return null;
  if (shown.url !== null) {
    const pictureSize = size * PICTURE_SCALE;
    return (
      <EntityPicture state={state} url={shown.url} size={pictureSize}
        onError={shown.onError} style={{ margin: (size - pictureSize) / 2 }} />
    );
  }
  return <EntityGlyph state={state} look={look} size={size} style={{ color, flexShrink: 0 }} />;
}
