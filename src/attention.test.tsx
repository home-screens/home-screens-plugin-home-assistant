import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HAPluginConfig, HAStateObject } from './types';
import { collectAttention, type AttentionOptions } from './attention';
import { HomeStatusView } from './HomeStatusView';
import { DashboardView } from './DashboardView';

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HAStateObject => ({
  entity_id, state, attributes: { friendly_name: entity_id, ...attributes },
  last_changed: '2026-09-23T08:00:00Z', last_updated: '2026-09-23T08:00:00Z',
});
const ALL: AttentionOptions = { openings: true, batteries: true, problems: true, ignore: [], hidden: [] };
const ids = (states: HAStateObject[], options: Partial<AttentionOptions> = {}) =>
  collectAttention(states, { ...ALL, ...options }).notices.map((n) => n.state.entity_id);

const smoke = st('binary_sensor.smoke', 'on', { device_class: 'smoke' });
const lock = st('lock.front', 'unlocked');
const robot = st('vacuum.robot', 'error');
const window_ = st('binary_sensor.window', 'on', { device_class: 'window' });
const phone = st('sensor.phone', '12', { device_class: 'battery', unit_of_measurement: '%' });
const remote = st('sensor.remote', '4', { device_class: 'battery', unit_of_measurement: '%' });
const messy = [phone, window_, remote, robot, lock, smoke];

describe('collectAttention', () => {
  it('lists the most serious first and the emptiest battery first', () => {
    expect(ids(messy)).toEqual([
      'binary_sensor.smoke', 'lock.front', 'vacuum.robot', 'binary_sensor.window', 'sensor.remote', 'sensor.phone',
    ]);
  });
  it('says nothing about a calm house, but knows it was watching', () => {
    const calm = [
      { ...smoke, state: 'off' }, { ...lock, state: 'locked' }, { ...robot, state: 'docked' },
      { ...window_, state: 'unavailable' }, { ...phone, state: '80' },
      st('alarm_control_panel.house', 'armed_away'), st('light.lamp', 'on'),
      st('cover.blind', 'open', { device_class: 'blind' }),
    ];
    expect(collectAttention(calm, ALL)).toMatchObject({ notices: [], watching: 5, unreadable: [{ entity_id: 'binary_sensor.window' }] });
    expect(collectAttention([st('light.lamp', 'on')], ALL).watching).toBe(0);
  });
  it('honours each switch and the ignore list', () => {
    expect(ids(messy, { openings: false, batteries: false, problems: false }))
      .toEqual(['binary_sensor.smoke', 'lock.front']);
    expect(ids(messy, { ignore: ['binary_sensor.smoke', 'lock.front', 'sensor.phone'] }))
      .toEqual(['vacuum.robot', 'binary_sensor.window', 'sensor.remote']);
  });
  it('tells two windows of one name apart, but not a garage door and its contact', () => {
    const named = (id: string, state: string, device_class: string) => st(id, state, { device_class, friendly_name: 'Same' });
    expect(ids([named('binary_sensor.a', 'on', 'window'), named('binary_sensor.b', 'on', 'window')])).toHaveLength(2);
    expect(ids([named('cover.g', 'open', 'garage'), named('binary_sensor.g', 'on', 'garage_door')])).toEqual(['cover.g']);
  });
  it('does not bring up a group when one of its doors is ignored', () => {
    const door = (id: string, state: string, entity_id?: string[]) => st(id, state, { device_class: 'door', entity_id });
    const doors = [door('binary_sensor.front', 'off'), door('binary_sensor.back', 'on'),
      door('binary_sensor.all', 'on', ['binary_sensor.front', 'binary_sensor.back'])];
    expect(ids(doors)).toEqual(['binary_sensor.back']);
    expect(ids(doors, { ignore: ['binary_sensor.back'] })).toEqual([]);
  });
  it('leaves out hidden things, except a smoke alarm or a ringing alarm', () => {
    const ringing = st('alarm_control_panel.house', 'triggered');
    expect(ids([...messy, ringing], { hidden: [...messy, ringing].map((s) => s.entity_id) }))
      .toEqual(['binary_sensor.smoke', 'alarm_control_panel.house']);
    const offline = [{ ...smoke, state: 'unavailable' }, { ...lock, state: 'unavailable' }];
    expect(collectAttention(offline, { ...ALL, hidden: offline.map((s) => s.entity_id) }).unreadable).toEqual([offline[0]]);
  });
});

describe('HomeStatusView', () => {
  beforeEach(() => { vi.stubGlobal('window', { __HS_SDK__: {} }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const render = (states: HAStateObject[], over: Partial<HAPluginConfig> = {}, stale = false) =>
    renderToStaticMarkup(<HomeStatusView states={[]} allStates={states} stale={stale} config={{
      statusOpenings: true, statusBatteries: true, statusProblems: true, statusIgnore: [], ...over,
    } as HAPluginConfig} />);

  it('only calls the house fine when it could check', () => {
    const calm = [{ ...lock, state: 'locked' }];
    expect(render(calm)).toContain('Everything looks good');
    expect(render(calm, {}, true)).not.toContain('Everything looks good');
    expect(render([])).not.toContain('Everything looks good');
    const dead = { ...lock, state: 'unavailable' };
    expect(render([dead])).toContain('check lock.front');
    expect(render([dead, { ...window_, state: 'off' }])).not.toContain('Everything looks good');
    expect(render([dead, smoke])).toContain('check lock.front');
    expect(render([dead, phone], { compactMode: true })).toContain('2 things to check');
    expect(render([dead, smoke], { compactMode: true })).toContain('binary_sensor.smoke: Alert');
    // A known problem stays up through a failed poll.
    expect(render([smoke], {}, true)).toContain('binary_sensor.smoke');
  });
  it('names the danger on the single line, and counts the rest', () => {
    expect(render([lock, window_], { compactMode: true })).toContain('2 things to check');
    expect(render([lock, smoke], { compactMode: true })).toContain('binary_sensor.smoke: Alert');
  });
});

describe('Dashboard room tiles', () => {
  beforeEach(() => { vi.stubGlobal('window', { __HS_SDK__: {} }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const states = [
    st('light.a', 'on', { friendly_name: 'Kitchen Lamp' }),
    st('binary_sensor.w', 'on', { friendly_name: 'Kitchen Window', device_class: 'window' }),
  ];
  const areas = [{ area_id: 'k', name: 'Kitchen', entities: ['light.a', 'binary_sensor.w'] }];
  const render = (over: Partial<HAPluginConfig>) => renderToStaticMarkup(
    <DashboardView states={states} summary={[]} areas={areas}
      config={{ entities: ['light.a', 'binary_sensor.w'], roomTiles: true, ...over } as HAPluginConfig} />);

  it('sums a room up in one tile', () => {
    const html = render({});
    expect(html).toContain('1 light on');
    expect(html).toContain('Window open');
    expect(html).not.toContain('Lamp');
  });
  it('never calls a room quiet while something in it is wrong', () => {
    const room = (...list: HAStateObject[]) => renderToStaticMarkup(
      <DashboardView states={list} summary={[]} areas={[{ area_id: 'k', name: 'Kitchen', entities: list.map((s) => s.entity_id) }]}
        config={{ entities: list.map((s) => s.entity_id), roomTiles: true } as HAPluginConfig} />);
    const leak = st('binary_sensor.leak', 'on', { friendly_name: 'Kitchen Sink leak', device_class: 'moisture' });
    expect(room(leak)).toContain('Sink leak: Wet');
    expect(room({ ...leak, state: 'unavailable' })).toContain('check Sink leak');
    expect(room({ ...leak, state: 'off' })).toContain('All quiet');
    expect(room(lock)).toContain('lock.front: Unlocked');
    expect(room(leak, lock, robot)).toContain('3 things to check');
  });
  it('shows the devices when the board is already one room, or the switch is off', () => {
    expect(render({ area: 'k' })).toContain('Lamp');
    expect(render({ roomTiles: false })).toContain('Lamp');
  });
});
