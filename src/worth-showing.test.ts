import { describe, it, expect } from 'vitest';
import { worthShowing } from './worth-showing';
import type { HAStateObject } from './types';

const NOW = Date.parse('2026-12-22T22:00:00Z');
const st = (entity_id: string, state = 'on', attributes: HAStateObject['attributes'] = {}): HAStateObject => ({
  entity_id, state, attributes, last_changed: '', last_updated: '',
});
const cls = (id: string, device_class: string, state = '1') => st(id, state, { device_class });
/** Every list is one device. */
const show = (...devices: HAStateObject[][]) => [...worthShowing(
  devices.flat(), devices.map((d) => d.map((s) => s.entity_id)), () => false, new Set(), NOW)];

describe('worthShowing', () => {
  it('shows the speaker, not its sound settings', () => {
    expect(show([st('sensor.amp_input_format'), st('media_player.amp'), st('switch.amp_loudness'),
      cls('binary_sensor.amp_microphone', '')])).toEqual(['media_player.amp']);
  });
  it('shows the vacuum without its upkeep, until something is wrong', () => {
    const vacuum = [st('vacuum.robo', 'docked'), cls('sensor.robo_brush_left', 'duration'),
      cls('sensor.robo_battery', 'battery'), cls('sensor.robo_last_clean', 'timestamp', '2026-12-23T00:00:00Z'),
      st('switch.robo_dnd')];
    expect(show([...vacuum, cls('binary_sensor.robo_water', 'problem', 'off')])).toEqual(['vacuum.robo']);
    expect(show([...vacuum, cls('binary_sensor.robo_water', 'problem', 'on')]))
      .toEqual(['vacuum.robo', 'binary_sensor.robo_water']);
  });
  it('shows what an appliance is doing, and when it is done while that is ahead', () => {
    const washer = (done: string) => [
      cls('sensor.washer_power', 'power'), cls('sensor.washer_upper_machine_state', 'enum', 'stop'),
      cls('sensor.washer_job_state', 'enum', 'none'), cls('sensor.washer_machine_state', 'enum', 'run'),
      cls('sensor.washer_completion_time', 'timestamp', done), st('switch.washer_wrinkle_prevent')];
    expect(show(washer('2026-12-22T22:40:00Z')))
      .toEqual(['sensor.washer_machine_state', 'sensor.washer_completion_time']);
    expect(show(washer('2026-10-03T21:42:53Z'))).toEqual(['sensor.washer_machine_state']);
  });
  it('keeps a plug and every outlet of a strip, but not a plug\'s own settings', () => {
    const named = (id: string, friendly_name: string) => st(id, 'on', { friendly_name });
    expect(show([named('switch.tree', 'Tree'), named('switch.tree_led', 'Tree LED'),
      cls('sensor.tree_power', 'power'), cls('sensor.tree_temp', 'temperature')])).toEqual(['switch.tree']);
    expect(show([named('switch.s', 'Strip'), named('switch.s1', 'Strip socket 1'), named('switch.s2', 'Strip Left')]))
      .toEqual(['switch.s', 'switch.s1', 'switch.s2']);
  });
  it('keeps the air, doors and motion wherever they come from', () => {
    expect(show(
      [cls('sensor.hall_temp', 'temperature'), cls('binary_sensor.hall_motion', 'motion'), cls('sensor.hall_lux', 'illuminance')],
      [st('fan.purifier'), cls('sensor.purifier_pm', 'pm25'), st('switch.purifier_lock')],
      [st('climate.hall'), cls('sensor.thermostat_temp', 'temperature'), st('switch.thermostat_vent')],
      [cls('binary_sensor.door', 'door'), cls('sensor.door_battery', 'battery')],
    )).toEqual(['sensor.hall_temp', 'binary_sensor.hall_motion', 'fan.purifier', 'sensor.purifier_pm',
      'climate.hall', 'sensor.thermostat_temp', 'binary_sensor.door']);
  });
  it('shows a house meter, and one reading of a device it does not recognise', () => {
    expect(show([cls('sensor.house_power', 'power'), cls('sensor.house_energy', 'energy')])).toEqual(['sensor.house_power']);
    expect(show([cls('sensor.mail_battery', 'battery'), st('sensor.mail_count', '3'), st('sensor.mail_total', '90')]))
      .toEqual(['sensor.mail_count']);
    expect(show([cls('sensor.button_battery', 'battery')])).toEqual([]);
  });
  it('keeps the readings of a meter or air monitor, not its settings', () => {
    expect(show([cls('sensor.pv_power', 'power'), cls('sensor.grid_power', 'power'), st('switch.charge_from_grid')]))
      .toEqual(['sensor.pv_power', 'sensor.grid_power']);
    expect(show([cls('sensor.awair_temp', 'temperature'), cls('sensor.awair_co2', 'carbon_dioxide'), st('switch.awair_post_data')]))
      .toEqual(['sensor.awair_temp', 'sensor.awair_co2']);
    // Not clear which it is, so both stay.
    expect(show([st('switch.relay'), cls('sensor.load_power', 'power')])).toEqual(['switch.relay', 'sensor.load_power']);
  });
  it('keeps what belongs to no device', () => {
    expect([...worthShowing([st('sensor.my_template'), st('switch.helper')], [], () => false, new Set(), NOW)])
      .toEqual(['sensor.my_template', 'switch.helper']);
  });
  it('lets a hidden entity decide nothing, unless it is what the device is', () => {
    const hiding = (hidden: string[], ...device: HAStateObject[]) => [...worthShowing(
      device, [device.map((s) => s.entity_id)], () => false, new Set(hidden), NOW)];
    expect(hiding(['switch.fridge'], st('switch.fridge'), cls('sensor.fridge_power', 'power'))).toEqual(['sensor.fridge_power']);
    expect(hiding(['media_player.amp'], st('media_player.amp'), st('switch.amp_loudness'))).toEqual([]);
    expect(hiding(['sensor.hall_temp'], cls('sensor.hall_temp', 'temperature'), cls('sensor.hall_lux', 'illuminance'))).toEqual([]);
    expect(hiding(['sensor.rain'], st('sensor.rain'), st('sensor.rain_rate'))).toEqual(['sensor.rain_rate']);
  });
});
