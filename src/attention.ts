// Pure model for the `home-status` view: which entities are worth watching,
// which of them need somebody to look, and in what order. No React, no fetch;
// it reads whatever the regular states poll already returned.

import type { HAStateObject } from './types';
import { entityDomain } from './types';
import { friendlyName, formatValue } from './utils';
import { batteryLevel, BATTERY_LOW_PCT } from './batteries';
import { isOpening, onePerOpening, withoutGroups } from './dashboard';

/** Most serious first; this is the order the view lists them in. */
const KINDS = ['safety', 'alarm', 'lock', 'problem', 'opening', 'battery'] as const;
export type AttentionKind = typeof KINDS[number];

export interface AttentionNotice {
  state: HAStateObject;
  kind: AttentionKind;
  name: string;
  /** "Open", "Wet", "18 %". */
  text: string;
  /** Danger to people or the house, as opposed to a thing to get around to. */
  danger: boolean;
}

export interface AttentionOptions {
  openings: boolean;
  batteries: boolean;
  problems: boolean;
  /** Entities somebody told this widget never to mention. */
  ignore: readonly string[];
  /** Entities hidden in Home Assistant. */
  hidden: readonly string[];
}

const BINARY_KINDS: Record<string, AttentionKind> = {
  smoke: 'safety', gas: 'safety', carbon_monoxide: 'safety', moisture: 'safety',
  safety: 'problem', tamper: 'problem', problem: 'problem',
  lock: 'lock', battery: 'battery',
};

/** What this entity would be mentioned for, or null when it never would. */
export function watchKind(s: HAStateObject): AttentionKind | null {
  if (isOpening(s)) return 'opening';
  switch (entityDomain(s.entity_id)) {
    case 'binary_sensor': return BINARY_KINDS[s.attributes.device_class ?? ''] ?? null;
    case 'alarm_control_panel': return 'alarm';
    case 'lock': return 'lock';
    case 'vacuum': case 'lawn_mower': return 'problem';
    case 'sensor': return batteryLevel(s) !== null ? 'battery' : null;
    default: return null;
  }
}

function needsLook(s: HAStateObject): boolean {
  if (!isReadable(s)) return false;
  switch (entityDomain(s.entity_id)) {
    case 'binary_sensor': return s.state === 'on';
    case 'alarm_control_panel': return s.state === 'triggered';
    case 'lock': return s.state !== 'locked' && s.state !== 'locking';
    case 'vacuum': case 'lawn_mower': return s.state === 'error';
    case 'cover': return s.state === 'open' || s.state === 'opening';
    case 'sensor': return (batteryLevel(s) ?? 100) <= BATTERY_LOW_PCT;
    default: return false;
  }
}

function isDanger(kind: AttentionKind): boolean {
  return kind === 'safety' || kind === 'alarm';
}

/** The kinds whose silence matters: a lock nobody can read may be open. */
const MUST_ANSWER: ReadonlySet<AttentionKind> = new Set<AttentionKind>(['safety', 'alarm', 'lock', 'opening']);

function isReadable(s: HAStateObject): boolean {
  return s.state !== 'unavailable' && s.state !== 'unknown';
}

export interface Attention {
  /** Everything that needs a look, most serious first. */
  notices: AttentionNotice[];
  /** How many entities were actually read. A house with nothing to watch has
   *  not earned "everything looks good". */
  watching: number;
  /** Doors, locks, and alarms that are not answering. */
  unreadable: HAStateObject[];
}

/**
 * Hiding something in Home Assistant keeps it off dashboards. It does not
 * silence a smoke alarm; only this widget's own ignore list does.
 */
export function collectAttention(states: HAStateObject[], options: AttentionOptions): Attention {
  const ignore = new Set(options.ignore);
  const hidden = new Set(options.hidden);
  // Groups go before the ignored do, or ignoring one door would bring up the
  // "All doors" group it is in.
  const watched = withoutGroups(states.filter((s) => {
    const kind = watchKind(s);
    if (!kind) return false;
    if (kind === 'opening' && !options.openings) return false;
    if (kind === 'battery' && !options.batteries) return false;
    if (kind === 'problem' && !options.problems) return false;
    return isDanger(kind) || !hidden.has(s.entity_id);
  })).filter((s) => !ignore.has(s.entity_id));

  const isNew = onePerOpening();
  const notices: AttentionNotice[] = [];
  for (const state of watched) {
    if (!needsLook(state)) continue;
    const kind = watchKind(state)!;
    if (kind === 'opening' && !isNew(state)) continue;
    notices.push({ state, kind, name: friendlyName(state), text: formatValue(state), danger: isDanger(kind) });
  }
  notices.sort((a, b) => (
    KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)
    || (a.kind === 'battery' ? (batteryLevel(a.state) ?? 0) - (batteryLevel(b.state) ?? 0) : 0)
    || a.name.localeCompare(b.name)
  ));
  return {
    notices,
    watching: watched.filter(isReadable).length,
    unreadable: watched.filter((s) => !isReadable(s) && MUST_ANSWER.has(watchKind(s)!)),
  };
}
