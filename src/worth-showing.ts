// Pure model for what an automatic dashboard shows of each device. A speaker
// brings a dozen settings switches with it and a robot vacuum twenty
// readings; the family wants the speaker and the vacuum. Home Assistant knows
// which entities are settings, but keeps that to its WebSocket API, so this
// goes by what sits together on one device: a switch beside a speaker is a
// setting, a switch on its own is the thing itself.

import type { HAStateObject } from './types';
import { entityDomain } from './types';
import { friendlyName, isMoment } from './utils';
import { isPowerSensor } from './power';

/** What a device is, as opposed to something about it. */
const MAIN_DOMAINS = new Set([
  'light', 'climate', 'cover', 'lock', 'fan', 'media_player', 'vacuum', 'lawn_mower',
  'alarm_control_panel', 'humidifier', 'water_heater', 'valve', 'camera',
]);
/** Devices whose own temperature is the room's, not that of a warm chip. */
const AIR_DOMAINS = new Set(['climate', 'humidifier', 'fan']);

const AIR_CLASSES = new Set([
  'humidity', 'carbon_dioxide', 'carbon_monoxide', 'pm1', 'pm25', 'pm10', 'aqi',
  'volatile_organic_compounds', 'volatile_organic_compounds_parts', 'moisture',
]);

const HOUSE_CLASSES = new Set([
  'door', 'garage_door', 'window', 'opening', 'motion', 'occupancy', 'presence',
  'moisture', 'smoke', 'gas', 'carbon_monoxide', 'safety', 'lock',
]);

/** Upkeep: never what somebody bought the device for. */
const UPKEEP_CLASSES = new Set([
  'battery', 'battery_charging', 'signal_strength', 'connectivity', 'voltage', 'current',
  'frequency', 'power_factor', 'apparent_power', 'reactive_power', 'data_rate', 'data_size',
  'duration', 'timestamp', 'problem', 'tamper', 'update', 'plug',
]);

/** What a washer, dryer, or oven is doing. */
const CYCLE_STATE = /(?:machine|operation|operating|appliance|program|job)_(?:state|status|phase)$/;

function deviceClass(s: HAStateObject): string {
  return s.attributes.device_class ?? '';
}

function isTemperature(s: HAStateObject): boolean {
  return deviceClass(s) === 'temperature'
    || (s.attributes.unit_of_measurement ?? '').trim().startsWith('°');
}

/** The one reading that says what an appliance is up to. A washer reports
 *  one per drum and one per step; the plainest name is the machine itself. */
function cycleReading(device: HAStateObject[]): HAStateObject | undefined {
  const all = device.filter((s) => entityDomain(s.entity_id) === 'sensor' && CYCLE_STATE.test(s.entity_id));
  const rank = (s: HAStateObject) => (/job_/.test(s.entity_id) ? 1000 : 0) + s.entity_id.length;
  return all.sort((a, b) => rank(a) - rank(b))[0];
}

/** Words that name a plug's settings. An outlet is named after its strip as
 *  well ("Strip socket 1"), so sharing the name is not enough. */
const SETTING = /(?:^|[\s_])(?:led|indicator|(?:status|night) ?light|auto[\s_-]?(?:off|on|update)|child[\s_]lock|lock|buttons?|buzzer|beep|sound|do[\s_]not[\s_]disturb|protection|smooth|enabled)(?:$|[\s_])/i;

/** A plug's "LED" and "Auto off" switches are named after the plug. */
function isSwitchSetting(s: HAStateObject, device: HAStateObject[]): boolean {
  const name = friendlyName(s).toLowerCase();
  if (!SETTING.test(name) && !SETTING.test(s.entity_id.split('.')[1])) return false;
  return device.some((other) => other !== s && entityDomain(other.entity_id) === 'switch'
    && name.startsWith(`${friendlyName(other).toLowerCase()} `));
}

/** Whether the device is its switch. A plug's readings are named after the
 *  switch ("Tree", "Tree Power"); an inverter's or air monitor's are not. */
function isPlug(device: HAStateObject[]): boolean {
  const readings = device.filter((s) => entityDomain(s.entity_id) === 'sensor')
    .map((s) => friendlyName(s).toLowerCase());
  return device.some((s) => entityDomain(s.entity_id) === 'switch' && (
    deviceClass(s) === 'outlet'
    || readings.some((name) => name.startsWith(`${friendlyName(s).toLowerCase()} `))));
}

function familiar(device: HAStateObject[], now: number): HAStateObject[] {
  const mains = device.map((s) => entityDomain(s.entity_id)).filter((d) => MAIN_DOMAINS.has(d));
  const hasMain = mains.length > 0;
  const plug = isPlug(device);
  // Several power readings, or any of the air, are what the device is for.
  const meter = !hasMain && !plug && (device.filter(isPowerSensor).length > 1
    || device.some((s) => entityDomain(s.entity_id) === 'sensor' && AIR_CLASSES.has(deviceClass(s))));
  const cycle = hasMain ? undefined : cycleReading(device);
  const ownTemperature = hasMain ? mains.every((d) => AIR_DOMAINS.has(d)) : !plug;

  return device.filter((s) => {
    const kind = deviceClass(s);
    switch (entityDomain(s.entity_id)) {
      case 'switch':
        return !hasMain && !cycle && !meter && !isSwitchSetting(s, device);
      case 'binary_sensor':
        if (HOUSE_CLASSES.has(kind)) return true;
        // Worth a tile only while something is wrong.
        if (kind === 'problem') return s.state === 'on';
        return kind === 'running' && !hasMain && !cycle;
      case 'sensor':
        if (AIR_CLASSES.has(kind)) return true;
        if (isTemperature(s)) return ownTemperature;
        if (hasMain) return false;
        if (s === cycle) return true;
        // When the wash will be done. Once it is, the time is old news.
        if (cycle && isMoment(s)) return Date.parse(s.state) > now;
        return isPowerSensor(s) && !plug && !cycle;
      default:
        return true;
    }
  });
}

function pickFrom(device: HAStateObject[], hidden: ReadonlySet<string>, now: number): HAStateObject[] {
  const visible = device.filter((s) => !hidden.has(s.entity_id));
  // A hidden speaker still makes its switches settings; any other hidden
  // entity has no say in what the rest of the device is.
  const picked = familiar(device.filter((s) => (
    !hidden.has(s.entity_id) || MAIN_DOMAINS.has(entityDomain(s.entity_id)))), now)
    .filter((s) => !hidden.has(s.entity_id));
  // Everything worth showing is hidden: leave the device out.
  if (picked.length > 0 || familiar(device, now).length > 0) return picked;
  // A device with nothing familiar about it (a rain gauge, a mailbox counter)
  // still gets its first reading, unless upkeep is all it has.
  const first = visible.find((s) => !UPKEEP_CLASSES.has(deviceClass(s)));
  return first ? [first] : [];
}

/**
 * The entities worth a place on a dashboard nobody picked anything for.
 * `devices` lists the entity ids that belong to one device together. Anything
 * on no device was made by the family (a helper, a template) and stays.
 * Nothing `hidden` comes back.
 */
export function worthShowing(
  states: HAStateObject[], devices: readonly string[][], skip: (id: string) => boolean,
  hidden: ReadonlySet<string>, now = Date.now(),
): Set<string> {
  const byId = new Map(states.map((s) => [s.entity_id, s]));
  const onDevice = new Set<string>();
  const out = new Set<string>();
  for (const ids of devices) {
    ids.forEach((id) => onDevice.add(id));
    const device = ids.flatMap((id) => (skip(id) ? [] : byId.get(id) ?? []));
    for (const s of pickFrom(device, hidden, now)) out.add(s.entity_id);
  }
  for (const { entity_id: id } of states) {
    if (!onDevice.has(id) && !hidden.has(id) && !skip(id)) out.add(id);
  }
  return out;
}
