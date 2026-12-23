import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { entityStateSummary, formatValue, possibleRawStates, isAlertState, formatClock, clockFormatter, formatMoment } from './utils';
import type { HAStateObject } from './types';

function stub(entityId: string, state = 'on', attributes: Record<string, unknown> = {}): HAStateObject {
  return {
    entity_id: entityId,
    state,
    attributes,
    last_changed: '2026-07-04T00:00:00Z',
    last_updated: '2026-07-04T00:00:00Z',
  };
}

describe('possibleRawStates', () => {
  it('enumerates on/off domains via the shared domain map', () => {
    expect(possibleRawStates(stub('binary_sensor.back_door', 'off', { device_class: 'safety' })))
      .toEqual(['on', 'off']);
    expect(possibleRawStates(stub('switch.fan'))).toEqual(['on', 'off']);
  });

  it('uses per-entity attributes where HA enumerates states', () => {
    expect(possibleRawStates(stub('climate.house', 'heat', { hvac_modes: ['off', 'heat', 'cool'] })))
      .toEqual(['off', 'heat', 'cool']);
    expect(possibleRawStates(stub('input_select.mode', 'day', { options: ['day', 'night', 'away'] })))
      .toEqual(['day', 'night', 'away']);
  });

  it('returns null when attributes are missing or malformed instead of guessing', () => {
    expect(possibleRawStates(stub('climate.house', 'heat'))).toBeNull();
    expect(possibleRawStates(stub('climate.house', 'heat', { hvac_modes: 'heat' }))).toBeNull();
    expect(possibleRawStates(stub('select.mode', 'a', { options: [1, 2] }))).toBeNull();
  });

  it('lists full lifecycle states for locks and covers', () => {
    expect(possibleRawStates(stub('lock.front', 'locked')))
      .toEqual(['locked', 'unlocked', 'locking', 'unlocking', 'jammed']);
    expect(possibleRawStates(stub('cover.garage', 'open')))
      .toEqual(['open', 'closed', 'opening', 'closing']);
  });

  it('returns null for numeric and free-form domains', () => {
    expect(possibleRawStates(stub('sensor.outdoor_temp', '72.5', { unit_of_measurement: '°F' }))).toBeNull();
    expect(possibleRawStates(stub('weather.home', 'partlycloudy'))).toBeNull();
  });
});

describe('formatValue', () => {
  it('keeps the decimals of a price per unit', () => {
    const price = (state: string, unit: string) => formatValue(
      stub('sensor.price', state, { unit_of_measurement: unit }));
    expect(price('2.978', 'DKK/kWh')).toBe('2.978 DKK/kWh');
    expect(price('-0.0214', '€/kWh')).toBe('-0.021 €/kWh');
    expect(price('28.456', 'ct/kWh')).toBe('28.46 ct/kWh');
    expect(price('1.799', '€/L')).toBe('1.799 €/L');
    expect(price('120.55', 'øre/kWh')).toMatch(/^120\.[56] øre\/kWh$/);
  });

  it('leaves speeds, flows and concentrations at one decimal', () => {
    for (const unit of ['km/h', 'BTU/h', 'm/s', 'L/min', 'µg/m³', 'gCO2eq/kWh', 'W/m²']) {
      expect(formatValue(stub('sensor.x', '2.978', { unit_of_measurement: unit }))).toBe(`3.0 ${unit}`);
    }
  });

  // The hero views and the status board format through here while the card
  // calls vacuumStateLabel directly, so the same robot used to read "Error"
  // on one surface and "Needs help" on the other.
  it('gives robots the same plain words the card uses', () => {
    expect(formatValue(stub('vacuum.robot', 'error'))).toBe('Needs help');
    expect(formatValue(stub('vacuum.robot', 'returning'))).toBe('Heading back');
    expect(formatValue(stub('lawn_mower.yard', 'mowing'))).toBe('Mowing');
    expect(formatValue(stub('lawn_mower.yard', 'docked'))).toBe('Docked');
  });

  it('still shows unavailable robots as the shared em dash', () => {
    expect(formatValue(stub('vacuum.robot', 'unavailable'))).toBe('—');
  });

  // Same story for every other domain that turns a state into words: each
  // one owns its labels, and formatValue reads them rather than restating
  // the English a card would have shown.
  it('defers to each domain for its own words', () => {
    expect(formatValue(stub('light.kitchen', 'on'))).toBe('On');
    expect(formatValue(stub('switch.porch', 'off'))).toBe('Off');
    expect(formatValue(stub('cover.garage', 'open'))).toBe('Open');
    expect(formatValue(stub('cover.garage', 'opening'))).toBe('Opening…');
    expect(formatValue(stub('lock.front', 'jammed'))).toBe('Jammed');
    expect(formatValue(stub('climate.hall', 'heat_cool'))).toBe('Heat/Cool');
    expect(formatValue(stub('media_player.den', 'buffering'))).toBe('Buffering');
    expect(formatValue(stub('weather.home', 'partlycloudy'))).toBe('Partly cloudy');
    expect(formatValue(stub('alarm_control_panel.house', 'armed_away'))).toBe('Armed away');
  });

  // A hero tile and the card beside it are both fed from here, so climate has
  // to answer with what the unit is doing (hvac_action) exactly as ClimateCard
  // and ClimateView do, not with the mode it is merely set to.
  it('reports what a thermostat is doing, not just what it is set to', () => {
    expect(formatValue(stub('climate.hall', 'heat', { hvac_action: 'heating' })))
      .toBe('Heating');
    expect(formatValue(stub('climate.hall', 'heat', { hvac_action: 'idle' })))
      .toBe('Idle');
    // No hvac_action reported: the mode is all there is to show.
    expect(formatValue(stub('climate.hall', 'heat'))).toBe('Heat');
  });

  it('names a person by where they are, and a zone by its own name', () => {
    expect(formatValue(stub('person.jamie', 'home'))).toBe('Home');
    expect(formatValue(stub('device_tracker.phone', 'not_home'))).toBe('Away');
    expect(formatValue(stub('person.jamie', 'grandmas_house'))).toBe('Grandmas House');
  });

  it('keeps the raw value recognizable for editor dropdowns', () => {
    // search.ts and RulesEditor render "<label> (<raw>)", so a label that
    // equals the raw value is dropped rather than doubled.
    expect(formatValue(stub('sensor.pressure', '1013', { unit_of_measurement: 'hPa' })))
      .toBe('1013 hPa');
    expect(formatValue(stub('vacuum.robot', 'shampooing'))).toBe('Shampooing');
  });

  it('gives a binary sensor the words its device class calls for', () => {
    const bs = (dc: string, state: string) =>
      formatValue(stub('binary_sensor.thing', state, { device_class: dc }));
    expect(bs('door', 'on')).toBe('Open');
    expect(bs('moisture', 'on')).toBe('Wet');
    expect(bs('motion', 'off')).toBe('Clear');
    expect(bs('battery', 'on')).toBe('Low');
    expect(bs('problem', 'off')).toBe('OK');
    // Home Assistant's name for the class is carbon_monoxide, not co.
    expect(bs('carbon_monoxide', 'on')).toBe('Alert');
    expect(isAlertState(stub('binary_sensor.thing', 'on', { device_class: 'carbon_monoxide' }))).toBe(true);
    expect(bs('update', 'off')).toBe('Up to date');
  });
});

describe('entityStateSummary', () => {
  // The editor's entity browser: same words as the card, plus the context
  // that makes one thermostat distinguishable from another in a long list.
  it('names an entity the way its card will, with the extra context', () => {
    expect(entityStateSummary(stub('climate.hall', 'heat', { temperature: 70, current_temperature: 72 })))
      .toBe('Heat · 70°→72°');
    expect(entityStateSummary(stub('climate.hall', 'heat', { temperature: 70 })))
      .toBe('Heat · target 70°');
    expect(entityStateSummary(stub('light.kitchen', 'on', { brightness: 128 })))
      .toBe('On · 50%');
    expect(entityStateSummary(stub('cover.garage', 'open', { current_position: 40 })))
      .toBe('40% open');
    expect(entityStateSummary(stub('media_player.den', 'playing', { media_title: 'Harvest Moon' })))
      .toBe('Playing · Harvest Moon');
    expect(entityStateSummary(stub('vacuum.robot', 'error', { battery_level: 30 })))
      .toBe('Needs help · 30%');
  });

  it('still shows unreachable entities as the em dash', () => {
    expect(entityStateSummary(stub('light.kitchen', 'unavailable'))).toBe('—');
  });
});

describe('formatClock', () => {
  const at = Date.parse('2026-08-20T19:52:00Z');

  it('prints the time in the given zone by default', () => {
    expect(formatClock(at, 'America/Chicago', { locale: 'en-US' })).toBe('2:52 PM');
    expect(formatClock(at, 'UTC', { locale: 'en-US' })).toBe('7:52 PM');
  });

  it('prints the other shapes the views ask for', () => {
    expect(formatClock(at, 'America/Chicago', { shape: 'date', locale: 'en-US' })).toBe('Thursday, August 20');
    expect(formatClock(at, 'America/Chicago', { shape: 'weekday', locale: 'en-US' })).toBe('Thu');
    expect(formatClock(at, 'America/Chicago', { shape: 'hour', locale: 'en-US' })).toBe('2 PM');
    expect(formatClock(at, 'America/Chicago', { shape: 'hourMinute24', locale: 'en-US' })).toBe('14:52');
  });

  it('reuses one formatter per shape, zone, and locale', () => {
    expect(clockFormatter('time', 'UTC', 'en-US')).toBe(clockFormatter('time', 'UTC', 'en-US'));
    expect(clockFormatter('time', 'UTC', 'en-US')).not.toBe(clockFormatter('date', 'UTC', 'en-US'));
    expect(clockFormatter('time', 'UTC', 'en-US')).not.toBe(clockFormatter('time', 'America/Chicago', 'en-US'));
  });
});

describe('formatMoment', () => {
  // 11:30 PM on Thursday, December 17 in Chicago; already the 18th in UTC.
  const NOW = Date.parse('2026-12-18T05:30:00Z');
  const at = (state: string, device_class = 'timestamp', entity_id = 'sensor.washer_done') => (
    formatMoment({
      entity_id, state, attributes: { device_class }, last_changed: '', last_updated: '',
    }, NOW));

  beforeEach(() => {
    vi.stubGlobal('window', { __HS_SDK__: { getHostSettings: () => ({ timezone: 'America/Chicago' }) } });
    vi.stubGlobal('navigator', { language: 'en-US' });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  // Newer ICU puts a narrow no-break space before AM/PM.
  const plain = (s: string | null) => s?.replace(/\u202f/g, ' ');

  it('counts minutes within the hour, both ways', () => {
    expect(at('2026-12-18T06:05:00+00:00')).toBe('in 35 min');
    expect(at('2026-12-18T05:30:20+00:00')).toBe('in 1 min');
    expect(at('2026-12-18T05:18:00.123456+00:00')).toBe('11m ago');
  });
  it('names the day in the display time zone, not in UTC', () => {
    expect(plain(at('2026-12-18T01:00:00+00:00'))).toBe('Today 7:00 PM');
    expect(plain(at('2026-12-18T13:00:00+00:00'))).toBe('Tomorrow 7:00 AM');
    expect(plain(at('2026-12-17T01:00:00+00:00'))).toBe('Yesterday 7:00 PM');
    expect(plain(at('2026-12-21T13:00:00Z'))).toBe('Mon 7:00 AM');
    expect(at('2026-12-01T13:00:00Z')).toBe('Dec 1');
    expect(at('2027-01-12T13:00:00Z')).toBe('Jan 12, 2027');
  });
  it('does not shift an all-day date to the day before', () => {
    expect(at('2026-12-17', 'date')).toBe('Today');
    expect(at('2026-12-18', 'date')).toBe('Tomorrow');
    expect(at('2026-12-16', 'date')).toBe('Yesterday');
    expect(at('2026-12-21', 'date')).toBe('Monday');
    expect(at('2026-12-29', 'date')).toBe('Dec 29');
    expect(at('2027-01-01', 'date')).toBe('Jan 1, 2027');
  });
  it('leaves everything else alone', () => {
    expect(at('2026-12-18', '')).toBeNull(); // a version number, say
    expect(at('2026-13-45', 'date')).toBeNull();
    expect(at('unknown')).toBeNull();
    expect(at('42', '')).toBeNull();
  });
});
