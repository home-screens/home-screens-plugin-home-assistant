import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HAPluginConfig, HAStateObject } from './types';
import { EntityIcon, entityIconPicture, HaIconsContext } from './EntityIcon';
import { mdiCatalog } from './mdi-catalog';
import { makeLookResolver } from './rules';
import { CardGridView, EntityCardView, EntityRowView, StatusBoardView } from './views';
import { DashboardView } from './DashboardView';

const HA = 'http://ha.test:8123';
const entity = (entity_id: string, state: string, attributes = {}): HAStateObject => ({
  entity_id, state, attributes: { friendly_name: 'Thing', ...attributes },
  last_changed: '2026-09-23T08:00:00Z', last_updated: '2026-09-23T08:00:00Z',
});
const bin = entity('sensor.garden_waste', '16', {
  unit_of_measurement: 'dage', entity_picture: '/affalddk/img/haveaffald.svg',
});
const config = { entities: [bin.entity_id], haUrl: HA, showHeader: false, columns: 2 } as HAPluginConfig;
const images = (html: string) => html.match(/<img/g)?.length ?? 0;

beforeEach(() => { vi.stubGlobal('window', { __HS_SDK__: {} }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('entityIconPicture', () => {
  it('resolves the picture against the Home Assistant address', () => {
    expect(entityIconPicture(bin, undefined, HA)).toBe(`${HA}/affalddk/img/haveaffald.svg`);
    expect(entityIconPicture(bin, { tone: 'red' }, HA)).toBe(`${HA}/affalddk/img/haveaffald.svg`);
  });

  it('gives way to an icon, or no icon, chosen by a look rule', () => {
    expect(entityIconPicture(bin, { icon: 'bolt' }, HA)).toBeNull();
    expect(entityIconPicture(bin, { icon: null }, HA)).toBeNull();
  });

  it('leaves camera snapshots to the camera view', () => {
    expect(entityIconPicture(
      entity('camera.porch', 'idle', { entity_picture: '/api/camera_proxy/camera.porch?token=x' }),
      undefined, HA)).toBeNull();
  });
});

describe('entity pictures in the views', () => {
  const views = { StatusBoardView, CardGridView, EntityCardView, EntityRowView, DashboardView };
  for (const [name, View] of Object.entries(views)) {
    it(`${name} draws the picture instead of the icon`, () => {
      const html = renderToStaticMarkup(<View states={[bin]} config={config} />);
      expect(html).toContain(`src="${HA}/affalddk/img/haveaffald.svg"`);
      expect(html).not.toContain('<svg');
    });
  }

  it('does not repeat a photo the person card and tile already show', () => {
    for (const entity_picture of ['/local/jamie.jpg', 'https://example.test/jamie.jpg']) {
      const jamie = entity('person.jamie', 'home', { entity_picture });
      for (const View of [CardGridView, DashboardView]) {
        expect(images(renderToStaticMarkup(<View states={[jamie]} config={config} />))).toBe(0);
      }
    }
  });
});

describe('battery icon colors', () => {
  const battery = (level: string) => entity('sensor.phone_battery', level, {
    device_class: 'battery', unit_of_measurement: '%',
  });
  const lookFor = makeLookResolver([], true)!;

  it('tones only the icon, at the batteries view cutoffs', () => {
    expect(lookFor(battery('20'))).toEqual({ iconTone: 'red' });
    expect(lookFor(battery('40'))).toEqual({ iconTone: 'amber' });
    expect(lookFor(battery('100'))).toEqual({ iconTone: 'green' });
    expect(lookFor(battery('unavailable'))).toBeUndefined();
    expect(lookFor(entity('sensor.humidity', '40', { device_class: 'humidity' }))).toBeUndefined();
  });

  it('colors the icon and leaves the value alone', () => {
    const html = renderToStaticMarkup(
      <StatusBoardView states={[battery('40')]} config={config} lookFor={lookFor} />);
    expect(html.match(/#fbbf24/g)).toHaveLength(1);
  });

  it('yields to a rule with a tone and keeps the color under one without', () => {
    const rule = { id: 'r', entityId: 'sensor.phone_battery', operator: 'above' as const, value: '10' };
    expect(makeLookResolver([{ ...rule, tone: 'purple' }], true)!(battery('40')))
      .toMatchObject({ tone: 'purple' });
    expect(makeLookResolver([{ ...rule, tone: 'purple' }], true)!(battery('40')))
      .not.toHaveProperty('iconTone');
    expect(makeLookResolver([{ ...rule, icon: 'bolt' }], true)!(battery('40')))
      .toMatchObject({ icon: 'bolt', iconTone: 'amber' });
  });

  it('switches off with automatic colors', () => {
    expect(makeLookResolver([], false)).toBeUndefined();
  });
});

describe('icons Home Assistant names', () => {
  const LEAF = { ref: 'mdi:leaf', path: 'M7 7z' };
  const row = entity('sensor.compost', '9', { icon: 'mdi:leaf' });
  const draw = (state: HAStateObject, on = true, look?: object) => renderToStaticMarkup(
    <HaIconsContext.Provider value={on}>
      <EntityIcon state={state} look={look} haUrl={HA} size={20} />
    </HaIconsContext.Provider>);
  beforeEach(() => {
    vi.spyOn(mdiCatalog, 'peek').mockImplementation((ref) => (ref === LEAF.ref ? LEAF : undefined));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('draws it once it is here, and ours until then', () => {
    expect(draw(row)).toContain(LEAF.path);
    const ours = draw(entity('sensor.compost', '9'));
    expect(draw(entity('sensor.compost', '9', { icon: 'mdi:not-here-yet' }))).toBe(ours);
    expect(draw(entity('sensor.compost', '9', { icon: 'hue:bulb' }))).toBe(ours);
    expect(draw(row, false)).toBe(ours);
  });

  it('gives way to a look rule and to a picture', () => {
    expect(draw(row, true, { icon: 'bolt' })).not.toContain(LEAF.path);
    expect(draw(row, true, { icon: null })).toBe('');
    expect(draw(entity('sensor.compost', '9', { icon: 'mdi:leaf', entity_picture: '/a.svg' }))).toContain('<img');
  });

  it('reaches every view that shows entities', () => {
    for (const View of [StatusBoardView, CardGridView, EntityCardView, EntityRowView, DashboardView]) {
      expect(renderToStaticMarkup(<View states={[row]} config={{ ...config, entities: [row.entity_id] }} />)).toContain(LEAF.path);
    }
  });
});
