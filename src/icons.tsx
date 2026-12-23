// Inline SVG icons. Domain + device_class map to a small Lucide-derived
// built-in set via iconFor(). Home Assistant's own icons come two ways: saved
// on a look rule, name and path data together, or by the name an entity
// carries, looked up in the icon catalog (mdi-catalog.ts, EntityIcon.tsx).
// Both kinds use currentColor and need no icon font.

import React from 'react';
import type { HAStateObject } from './types';
import { entityDomain } from './types';

export type IconName =
  | 'lightbulb' | 'power' | 'thermometer' | 'droplet' | 'gauge'
  | 'sun' | 'cloud' | 'wind' | 'bolt' | 'battery' | 'signal'
  | 'door' | 'window' | 'garage' | 'lock' | 'unlock' | 'motion'
  | 'smoke' | 'water' | 'leak' | 'house' | 'user' | 'music' | 'tv'
  | 'blinds' | 'curtains' | 'camera' | 'fan' | 'shield' | 'plug'
  | 'palette' | 'robot' | 'dot'
  | 'moon' | 'megaphone' | 'play' | 'hidden'
  | 'pin' | 'calendar' | 'timer' | 'list' | 'text' | 'download' | 'warning' | 'check';

/** A Home Assistant icon: its canonical `mdi:` name and the SVG path data
 *  that draws it. */
export interface MdiIcon {
  ref: string;
  path: string;
}

/** What <Icon> draws: a built-in glyph or a Home Assistant icon. */
export type IconRef = IconName | MdiIcon;

interface IconProps {
  name: IconRef;
  /** Authored px, already run through the module scale by the caller (see
   *  scale.tsx) — glyphs grow with the rest of the module. */
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

const stroke: React.SVGProps<SVGSVGElement> = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};

const GLYPHS: Record<IconName, React.ReactNode> = {
  check: (<path d="M5 12.5l4.5 4.5L19 7.5" />),
  lightbulb: (<><path d="M9 21h6" /><path d="M10 17h4" /><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" /></>),
  power: (<><path d="M12 2v10" /><path d="M5.5 6.5a7 7 0 1 0 13 0" /></>),
  thermometer: (<><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" /></>),
  droplet: (<><path d="M12 2l7 12a7 7 0 1 1-14 0L12 2z" /></>),
  // A dial with its base open: a full circle with a hand in it is a clock.
  gauge: (<><path d="M12 14l4-4" /><path d="M3.34 19a10 10 0 1 1 17.32 0" /></>),
  sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M5 5l1.5 1.5M17.5 17.5L19 19M2 12h2M20 12h2M5 19l1.5-1.5M17.5 6.5L19 5" /></>),
  cloud: (<><path d="M17.5 19a4.5 4.5 0 1 0 0-9h-.5a6 6 0 1 0-11 2H5a3 3 0 0 0 0 6h12.5z" /></>),
  wind: (<><path d="M9.59 4.59A2 2 0 1 1 11 8H2" /><path d="M12.59 19.41A2 2 0 1 0 14 16H2" /><path d="M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2" /></>),
  bolt: (<><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></>),
  battery: (<><rect x="2" y="7" width="18" height="10" rx="2" /><path d="M22 10v4" /><path d="M6 10v4" /></>),
  signal: (<><path d="M2 20h.01" /><path d="M7 20v-4" /><path d="M12 20v-8" /><path d="M17 20V8" /><path d="M22 4v16" /></>),
  door: (<><path d="M4 22V4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v18" /><path d="M2 22h20" /><circle cx="15" cy="13" r="1" /></>),
  window: (<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 12h18M12 3v18" /></>),
  garage: (<><path d="M4 9V6l8-3 8 3v3" /><rect x="4" y="9" width="16" height="12" rx="1" /><path d="M8 13h8M8 17h8" /></>),
  lock: (<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>),
  unlock: (<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></>),
  motion: (<><circle cx="12" cy="4" r="2" /><path d="M15 22l-3-8-2 3h-4l4-4-2-4h6l2 4 3 3" /></>),
  smoke: (<><circle cx="12" cy="12" r="10" /><path d="M8 12h8M8 16h8M10 8h4" /></>),
  water: (<><path d="M12 2l7 12a7 7 0 1 1-14 0L12 2z" /></>),
  leak: (<><path d="M12 22a7 7 0 0 1-7-7c0-3 7-13 7-13s7 10 7 13a7 7 0 0 1-7 7z" /><path d="M12 15v-3M10 12h4" /></>),
  house: (<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M9 22V12h6v10" /></>),
  user: (<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  music: (<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>),
  tv: (<><rect x="2" y="7" width="20" height="15" rx="2" /><path d="M7 2l5 5 5-5" /></>),
  blinds: (<><path d="M3 3h18v2H3zM3 9h18M3 13h18M3 17h18M3 21h18" /></>),
  curtains: (<><path d="M3 3h18v3H3z" /><path d="M6 6c0 4 0 10-3 15M18 6c0 4 0 10 3 15M12 6v15" /></>),
  camera: (<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>),
  fan: (<><circle cx="12" cy="12" r="2" /><path d="M12 10c0-4 2-6 5-6 0 3-1 6-5 6z" /><path d="M14 12c4 0 6 2 6 5-3 0-6-1-6-5z" /><path d="M12 14c0 4-2 6-5 6 0-3 1-6 5-6z" /><path d="M10 12c-4 0-6-2-6-5 3 0 6 1 6 5z" /></>),
  shield: (<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></>),
  plug: (<><path d="M12 22v-5M9 8V2M15 8V2M5 8h14v4a7 7 0 0 1-14 0V8z" /></>),
  palette: (<><circle cx="13.5" cy="6.5" r="1.5" /><circle cx="17.5" cy="10.5" r="1.5" /><circle cx="8.5" cy="7.5" r="1.5" /><circle cx="6.5" cy="12.5" r="1.5" /><path d="M12 22A10 10 0 0 1 12 2c5 0 10 4 10 8a5 5 0 0 1-5 5h-2a2 2 0 0 0-1 4c0 2-2 3-4 3z" /></>),
  robot: (<><rect x="4" y="8" width="16" height="12" rx="2" /><path d="M12 8V4M8 4h8" /><circle cx="9" cy="14" r="1" /><circle cx="15" cy="14" r="1" /></>),
  // The neutral glyph for anything with no picture of its own. Never a
  // question mark: on a wall that reads as something being wrong.
  dot: (<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3" /></>),
  moon: (<><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z" /></>),
  megaphone: (<><path d="M3 11l18-5v12L3 14v-3z" /><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" /></>),
  play: (<><circle cx="12" cy="12" r="10" /><polygon points="10 8 16 12 10 16 10 8" /></>),
  pin: (<><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" /><circle cx="12" cy="10" r="3" /></>),
  calendar: (<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>),
  timer: (<><path d="M10 2h4" /><path d="M12 14l3-3" /><circle cx="12" cy="14" r="8" /></>),
  list: (<><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>),
  text: (<><path d="M4 7V4h16v3" /><path d="M9 20h6" /><path d="M12 4v16" /></>),
  download: (<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M7 10l5 5 5-5" /><path d="M12 15V3" /></>),
  warning: (<><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4" /><path d="M12 17h.01" /></>),
  // Eye-off: the editor's "show no icon" swatch.
  hidden: (<><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.39-1.61" /><path d="M2 2l20 20" /></>),
};

/** `mdi:fan-off`, `mdi-fan-off` or plain `fan-off` as the canonical
 *  `mdi:fan-off` Home Assistant stores, or undefined when the text is not
 *  shaped like an icon name. Says nothing about whether the icon exists;
 *  only the catalog knows that. */
export function canonicalMdiRef(input: string): string | undefined {
  const slug = input.trim().toLowerCase().replace(/^mdi[:-]/, '');
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? `mdi:${slug}` : undefined;
}

/** The @mdi/js export name the catalog is keyed by: mdi:fan-off → mdiFanOff. */
export function mdiExportName(ref: string): string {
  return `mdi${ref.replace(/^mdi:/, '').split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')}`;
}

// Every @mdi/js path is at most ~4.6k characters of commands and numbers.
const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;
const MAX_PATH_LENGTH = 16_000;

export function isSvgPath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0
    && path.length <= MAX_PATH_LENGTH && SVG_PATH.test(path);
}

/** How a look rule's saved `icon` / `iconPath` read. null hides the icon,
 *  undefined keeps the entity's normal one. A Home Assistant icon counts only
 *  with the `mdi:` prefix and the path saved beside it, so a bare `fan` is
 *  always the built-in glyph and a hand-edited name without a path is
 *  ignored. Normalization, resolveLook and the editor all read rules here. */
export function ruleIcon(icon: unknown, iconPath: unknown): IconRef | null | undefined {
  if (icon === null) return null;
  if (typeof icon !== 'string') return undefined;
  if (isIconName(icon)) return icon;
  if (!icon.trim().toLowerCase().startsWith('mdi:')) return undefined;
  const ref = canonicalMdiRef(icon);
  return ref && isSvgPath(iconPath) ? { ref, path: iconPath } : undefined;
}

/** Validate an arbitrary string (e.g. a persisted button icon) against the
 *  glyph set. GLYPHS is the single source of truth, so new glyphs are picked
 *  up automatically. */
export function isIconName(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(GLYPHS, name);
}

export function Icon({ name, size = 18, className, style }: IconProps) {
  const builtIn = typeof name === 'string';
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24"
      {...(builtIn ? stroke : { fill: 'currentColor' })}
      className={className} style={style} aria-hidden="true"
    >
      {typeof name === 'string' ? GLYPHS[name] : <path d={name.path} />}
    </svg>
  );
}

/** The icon name Home Assistant sends with an entity, if it is one the
 *  catalog can hold. Other icon sets (`hue:`, `phu:`) live only in the Home
 *  Assistant they were added to. */
export function sentIconRef(s: HAStateObject): string | undefined {
  const icon = s.attributes.icon;
  return typeof icon === 'string' && /^\s*mdi:/i.test(icon) ? canonicalMdiRef(icon) : undefined;
}

/** Our own icon for an HA entity. Domain-first, device_class refines.
 *  A domain or class nobody has listed gets the neutral dot. */
export function iconFor(s: HAStateObject): IconName {
  const domain = entityDomain(s.entity_id);
  const dc = s.attributes.device_class as string | undefined;

  switch (domain) {
    case 'sensor': return sensorIcon(dc);
    case 'binary_sensor': return binaryIcon(dc);
    case 'light': return 'lightbulb';
    case 'switch': return dc === 'outlet' ? 'plug' : 'power';
    case 'input_boolean': return 'power';
    case 'climate': case 'water_heater': return 'thermometer';
    case 'humidifier': return 'droplet';
    case 'valve': return 'water';
    case 'weather': return 'cloud';
    case 'sun': return 'sun';
    case 'person': return 'user';
    // A tracker can be a phone, a tag or a car, and Home Assistant does not
    // say which, so it gets the one picture that is right for all of them.
    case 'device_tracker': case 'zone': case 'geo_location': return 'pin';
    case 'media_player': return dc === 'tv' ? 'tv' : 'music';
    case 'remote': return 'tv';
    case 'cover': return coverIcon(dc);
    case 'lock': return s.state === 'unlocked' ? 'unlock' : 'lock';
    case 'fan': return 'fan';
    case 'camera': case 'image': return 'camera';
    case 'alarm_control_panel': return 'shield';
    case 'siren': case 'notify': return 'megaphone';
    case 'scene': return 'palette';
    case 'automation': case 'script': return 'robot';
    case 'vacuum': case 'lawn_mower': return 'robot';
    case 'button': case 'input_button': return 'play';
    case 'number': case 'input_number': case 'counter': return 'gauge';
    case 'select': case 'input_select': case 'todo': return 'list';
    case 'text': case 'input_text': return 'text';
    case 'calendar': case 'schedule':
    case 'date': case 'datetime': case 'input_datetime': return 'calendar';
    case 'timer': case 'time': return 'timer';
    case 'update': return 'download';
    default: return 'dot';
  }
}

function sensorIcon(dc?: string): IconName {
  switch (dc) {
    case 'temperature': case 'dew_point': case 'temperature_delta': return 'thermometer';
    case 'humidity': case 'moisture': case 'absolute_humidity': return 'droplet';
    case 'pressure': case 'atmospheric_pressure': return 'gauge';
    case 'illuminance': case 'uv_index': case 'irradiance': return 'sun';
    case 'wind_speed': case 'wind_direction': return 'wind';
    case 'power': case 'energy': case 'voltage': case 'current':
    case 'apparent_power': case 'reactive_power': return 'bolt';
    case 'battery': return 'battery';
    case 'signal_strength': case 'data_rate': return 'signal';
    case 'timestamp': return 'timer';
    case 'date': return 'calendar';
    case 'gas': case 'water': case 'volume': case 'volume_flow_rate': return 'water';
    default: return 'gauge';
  }
}

function binaryIcon(dc?: string): IconName {
  switch (dc) {
    case 'door': case 'garage_door': return dc === 'garage_door' ? 'garage' : 'door';
    case 'window': case 'opening': return 'window';
    case 'motion': case 'moving': case 'vibration': return 'motion';
    case 'occupancy': case 'presence': return 'house';
    case 'smoke': case 'gas': case 'carbon_monoxide': return 'smoke';
    case 'moisture': return 'leak';
    case 'battery': case 'battery_charging': return 'battery';
    case 'connectivity': return 'signal';
    case 'lock': return 'lock';
    case 'plug': case 'power': return 'plug';
    case 'light': return 'sun';
    case 'cold': case 'heat': return 'thermometer';
    case 'problem': case 'safety': case 'tamper': return 'warning';
    case 'running': return 'play';
    case 'sound': return 'megaphone';
    case 'update': return 'download';
    default: return 'dot';
  }
}

function coverIcon(dc?: string): IconName {
  switch (dc) {
    case 'garage': return 'garage';
    case 'door': return 'door';
    case 'window': return 'window';
    case 'curtain': return 'curtains';
    case 'blind': case 'shade': case 'shutter': case 'awning': return 'blinds';
    default: return 'blinds';
  }
}
