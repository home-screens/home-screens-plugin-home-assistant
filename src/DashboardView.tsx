// Dashboard view: the whole house on one screen. Rooms become sections of
// horizontal tiles, the top strip answers "what time is it, how warm is
// it, who is home, are the doors locked", and an optional at-a-glance
// column on the left carries weather, people, house power, and scenes.
// The pure decisions (grouping, stats, tones, state lines, summaries) live
// in dashboard.ts; this file only draws them.

import React from 'react';
import type { HAStateObject, CardCommand } from './types';
import { entityDomain } from './types';
import { EmptyState, type ViewProps } from './views';
import { Chip } from './cards';
import {
  groupByArea, sectionStats, partitionHero, lockSummary, peopleSummary,
  houseClimate, alarmSummary, lightsOn, lowBatteries, openings, nameInRoom, roomStates, tileTone, tileStateLine, dailyForecast,
  initials, foldBulbs, lightsToTurnOff, formatDegrees, lightsNotResponding, type DashboardSection, type TileTone,
} from './dashboard';
import {
  alarmStateLabel, friendlyName, formatValue, formatHistoryRange, formatMeasurement, weatherLabel, formatClock,
} from './utils';
import { Icon, iconFor, type IconName } from './icons';
import { EntityGlyph, EntityIcon, EntityPicture, useEntityIconPicture } from './EntityIcon';
import { lookAccent, lookIconAccent, type ResolvedLook } from './rules';
import { safeEntityPicture, pictureBackground } from './artwork';
import { sparkPaths, isHistoryEligible, type HistorySeries } from './history';
import { powerAverage } from './power';
import {
  SheetFrame, useEntityPress, useLongPress, usePendingSteps, useReleaseCommit, fractionFromX, exceedsSlop, HOLD_TO_RUN_MS,
} from './controls';
import { entityInteraction, NO_INTERACTION } from './interaction';
import { brightnessPct, brightnessFromFraction } from './light';
import { setpointModel, tempStep, tempBounds, stepValue, formatTemp, setTemperaturePayload } from './climate';
import { hostTimezone } from './settings';
import { fetchForecast, FORECAST_POLL_MS } from './api';
import { useMinuteClock } from './hooks';
import { tr } from './i18n';
import { collectAttention } from './attention';
import { useScale } from './scale';
import { useTheme, withAlpha, type Theme } from './theme';

// ── View ────────────────────────────────────────────────────────────────────

export function DashboardView(props: ViewProps) {
  const [openRoom, setOpenRoom] = React.useState<string | null>(null);
  const closeRoom = React.useCallback(() => setOpenRoom(null), []);
  const { states, config, areas } = props;
  const u = useScale();
  const t = useTheme();
  const cols = Math.max(1, Math.min(4, config.columns ?? 2));

  const hero = config.heroColumn ? partitionHero(states) : null;
  const sections = groupByArea(
    roomStates(hero ? hero.rest : states, areas, config.entities.length === 0),
    areas, config.area);
  const areaName = config.area && areas
    ? areas.find((a) => a.area_id === config.area)?.name ?? null
    : null;

  const heroHasPanels = hero != null
    && (hero.weather != null || hero.people.length > 0 || hero.power != null || hero.scenes.length > 0);

  if (states.length === 0) {
    return <EmptyState message={tr('empty.pickEntities', 'No entities selected yet. Pick some in the module config.')} />;
  }

  // Looked up fresh each time, so the open room follows the polls and closes
  // itself if the room goes away.
  const roomTiles = config.roomTiles && !config.area;
  const opened = roomTiles ? sections.find((s) => s.title != null && s.title === openRoom) : undefined;

  return (<>
    <div style={{
      height: '100%', overflowY: 'auto', boxSizing: 'border-box',
      padding: `${u(12)}px ${u(14)}px ${u(16)}px`,
      display: 'flex', flexDirection: 'column', gap: u(14),
      color: t.fg(0.85),
    }}>
      <TopStrip states={states} summary={props.summary ?? states} onLightsOff={props.onLightsOff} title={areaName ?? tr('dashboard.home', 'Home')} haUrl={config.haUrl}
        // The column already shows the weather and the people; repeating
        // them as chips would say the same thing twice on one screen.
        hideClimate={hero?.weather != null} hidePeople={(hero?.people.length ?? 0) > 0} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: u(18), alignItems: 'flex-start' }}>
        {hero && heroHasPanels && (
          <div style={{
            // A fixed-width column on a wide screen; on a narrow module it
            // wraps above the rooms instead of squeezing them to a sliver.
            flex: `1 1 ${u(300)}px`, maxWidth: '100%', minWidth: 0,
            display: 'flex', flexDirection: 'column', gap: u(12),
          }}>
            {hero.weather && <WeatherPanel state={hero.weather} haUrl={config.haUrl} preview={props.preview} />}
            {hero.people.length > 0 && <PeoplePanel people={hero.people} haUrl={config.haUrl} />}
            {hero.power && <PowerPanel state={hero.power} series={props.history?.[hero.power.entity_id]} />}
            {hero.scenes.length > 0 && <SceneRow scenes={hero.scenes} onCommand={props.onCommand} lookFor={props.lookFor} />}
          </div>
        )}
        <div style={{
          flex: `999 1 ${u(320)}px`, minWidth: 0,
          // Never reserve columns no section will fill: one room on a
          // two-column board should take the whole width, not half of it.
          display: 'grid', gridTemplateColumns: `repeat(${Math.min(cols, Math.max(1, sections.length))}, minmax(0, 1fr))`,
          gap: `${u(18)}px ${u(20)}px`, alignContent: 'start',
        }}>
          {sections.map((section) => (roomTiles && section.title != null ? (
            <RoomTile key={section.title} section={section} onLightsOff={props.onLightsOff}
              onOpen={() => setOpenRoom(section.title)} />
          ) : (
            <Section key={section.title ?? '__other'} section={section} {...props} />
          )))}
        </div>
      </div>
    </div>
    {opened && <RoomSheet section={opened} onClose={closeRoom} {...props} />}
  </>);
}

// ── Top strip ───────────────────────────────────────────────────────────────

function TopStrip({ states, summary, onLightsOff, title, haUrl, hideClimate, hidePeople }: {
  states: HAStateObject[]; summary: HAStateObject[]; onLightsOff?: ViewProps['onLightsOff'];
  title: string; haUrl: string; hideClimate: boolean; hidePeople: boolean;
}) {
  const u = useScale();
  const t = useTheme();
  const now = useMinuteClock();
  const climate = houseClimate(states);
  const people = peopleSummary(states);
  const locks = lockSummary(summary);
  const open = openings(summary);
  const alarm = alarmSummary(summary);
  const lights = lightsOn(summary);
  const batteries = lowBatteries(summary);
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      flexWrap: 'wrap', gap: `${u(8)}px ${u(14)}px`,
    }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: u(10), flexWrap: 'wrap', minWidth: 0 }}>
        <span style={{ fontSize: u(22), fontWeight: 600, letterSpacing: '-0.02em', color: t.fg() }}>{title}</span>
        <span style={{ fontSize: u(12), color: t.fg(0.45), fontVariantNumeric: 'tabular-nums' }}>
          {formatClock(now, hostTimezone(), { shape: 'date' })} · {formatClock(now, hostTimezone())}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: u(6), flexWrap: 'wrap' }}>
        {!hideClimate && climate.temperature && (
          <Chip><Icon name="thermometer" size={u(13)} style={{ color: t.accent.red.base }} />{climate.temperature}</Chip>
        )}
        {!hideClimate && climate.humidity && (
          <Chip><Icon name="droplet" size={u(13)} style={{ color: t.accent.blue.base }} />{climate.humidity}</Chip>
        )}
        {!hidePeople && people.people.length > 0 && (
          <Chip>
            <span style={{ display: 'flex' }}>
              {people.home.slice(0, 4).map((p, i) => (
                <Avatar key={p.entity_id} state={p} size={u(18)} haUrl={haUrl} ring={t.shade(0.6)}
                  style={{ marginLeft: i === 0 ? 0 : -u(5) }} />
              ))}
            </span>
            {tr('dashboard.nHome', '{count} home', { count: people.home.length })}
          </Chip>
        )}
        {locks.kind === 'allLocked' && (
          <Chip color={t.accent.green.loud} dot={t.ok}>
            {tr('dashboard.allLocked', 'All doors locked')}
          </Chip>
        )}
        {locks.kind === 'unlocked' && (
          <Chip color={t.accent.red.loud} dot={t.danger}>
            {locks.names.length === 1
              ? tr('dashboard.unlocked', '{name} unlocked', { name: locks.names[0] })
              : tr('dashboard.manyUnlocked', '{count} doors unlocked', { count: locks.names.length })}
          </Chip>
        )}
        {open.length > 0 && (
          <Chip>
            <Icon name={iconFor(open[0])} size={u(13)} style={{ color: t.accent.amber.base }} />
            {open.length === 1
              ? tr('dashboard.oneOpen', '{name} open', { name: friendlyName(open[0]) })
              : tr('dashboard.manyOpen', '{count} open', { count: open.length })}
          </Chip>
        )}
        {alarm && (
          <Chip color={alarm.level === 'triggered' ? t.accent.red.loud : undefined}
            dot={alarm.level === 'triggered' ? t.danger : undefined}>
            {alarm.level !== 'triggered' && (
              <Icon name="shield" size={u(13)} style={{
                color: alarm.level === 'armed' ? t.accent.green.base
                  : alarm.level === 'changing' ? t.accent.amber.base : t.fg(0.5),
              }} />
            )}
            {alarmStateLabel(alarm.alarm.state)}
          </Chip>
        )}
        {lights.length > 0 && <LightsChip lights={lights} toTurnOff={lightsToTurnOff(summary)} onLightsOff={onLightsOff} />}
        {batteries > 0 && (
          <Chip>
            <Icon name="battery" size={u(13)} style={{ color: t.accent.red.base }} />
            {batteries === 1
              ? tr('dashboard.oneBatteryLow', '1 battery low')
              : tr('dashboard.manyBatteriesLow', '{count} batteries low', { count: batteries })}
          </Chip>
        )}
      </div>
    </div>
  );
}

/** How long a plain tap on the lights chip explains the hold. */
const HOLD_HINT_MS = 2_500;

/** "5 lights on". With controls it also turns them all off, behind the same
 *  one-second hold a garage door asks for: a brush against the strip should
 *  not put the whole house in the dark. A tap says how. */
function LightsChip({ lights, toTurnOff, onLightsOff }: {
  lights: HAStateObject[]; toTurnOff: HAStateObject[]; onLightsOff?: ViewProps['onLightsOff'];
}) {
  const u = useScale();
  const t = useTheme();
  const [hint, setHint] = React.useState(false);
  React.useEffect(() => {
    if (!hint) return undefined;
    const id = window.setTimeout(() => setHint(false), HOLD_HINT_MS);
    return () => clearTimeout(id);
  }, [hint]);
  const [holding, setHolding] = React.useState(false);
  const press = useLongPress(
    () => { setHint(false); onLightsOff?.(toTurnOff); },
    () => setHint(true),
    { holdMs: HOLD_TO_RUN_MS, onHoldChange: setHolding },
  );
  const label = lights.length === 1
    ? tr('dashboard.oneLightOn', '{name} on', { name: friendlyName(lights[0]) })
    : tr('dashboard.manyLightsOn', '{count} lights on', { count: lights.length });
  const bulb = <Icon name="lightbulb" size={u(13)} style={{ color: t.accent.amber.base }} />;
  if (!onLightsOff) return <Chip>{bulb}{label}</Chip>;
  return (
    <button {...press}
      // The words change under the pointer and the chip with them. Capturing
      // keeps a mouse near its edge from "leaving", which would cancel.
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); press.onPointerDown(e); }}
      aria-label={`${label}. ${tr('dashboard.holdToTurnOff', 'Hold to turn off')}`} style={{
      position: 'relative', overflow: 'hidden', isolation: 'isolate',
      display: 'inline-flex', alignItems: 'center', gap: u(6),
      minHeight: u.touch(34), padding: `0 ${u(12)}px`, borderRadius: 99,
      background: withAlpha(t.accent.amber.base, 0.14),
      border: `1px solid ${withAlpha(t.accent.amber.base, 0.3)}`,
      font: 'inherit', fontSize: u(12), fontWeight: 500, color: t.fg(0.9),
      fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
      cursor: 'pointer', touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none',
    }}>
      <span style={{
        position: 'absolute', top: 0, bottom: 0, left: 0, zIndex: -1,
        width: holding ? '100%' : '0%',
        transition: holding ? `width ${HOLD_TO_RUN_MS}ms linear` : 'none',
        background: withAlpha(t.accent.amber.base, 0.35), pointerEvents: 'none',
      }} />
      {bulb}
      {holding ? tr('buttons.keepHolding', 'Keep holding…')
        : hint ? tr('dashboard.holdToTurnOff', 'Hold to turn off') : label}
      <Icon name="power" size={u(13)} style={{ color: t.fg(0.55) }} />
    </button>
  );
}

/** A room's lit bulbs and the switch for all of them. One room is easy to
 *  put right again, so a tap is enough. */
function RoomLightsOff({ lights, toTurnOff, onLightsOff, hideCount }: {
  /** For a tile that already says how many are on. */
  hideCount?: boolean;
  lights: HAStateObject[]; toTurnOff: HAStateObject[]; onLightsOff: NonNullable<ViewProps['onLightsOff']>;
}) {
  const u = useScale();
  const t = useTheme();
  return (
    <button onClick={(e) => { e.stopPropagation(); onLightsOff(toTurnOff); }}
      aria-label={tr('dashboard.lightsOff', 'Turn off the lights')}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: u(5), flexShrink: 0,
        minHeight: u.touch(34), padding: `0 ${u(10)}px`, borderRadius: 99,
        background: withAlpha(t.accent.amber.base, 0.14),
        border: `1px solid ${withAlpha(t.accent.amber.base, 0.3)}`,
        font: 'inherit', fontSize: u(11), fontWeight: 500, color: t.fg(0.9),
        fontVariantNumeric: 'tabular-nums', cursor: 'pointer', touchAction: 'manipulation',
      }}>
      <Icon name="lightbulb" size={u(12)} style={{ color: t.accent.amber.base }} />
      {!hideCount && lights.length}
      <Icon name="power" size={u(12)} style={{ color: t.fg(0.55) }} />
    </button>
  );
}

/** A person's face, or their initials when Home Assistant has no picture. */
function Avatar({ state, size, haUrl, ring, dim, style }: {
  state: HAStateObject; size: number; haUrl: string; ring?: string; dim?: boolean;
  style?: React.CSSProperties;
}) {
  const t = useTheme();
  const picture = safeEntityPicture(state.attributes.entity_picture, haUrl);
  return (
    <span style={{
      width: size, height: size, borderRadius: 99, flexShrink: 0, boxSizing: 'border-box',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.4, fontWeight: 600, color: t.fg(0.8),
      background: picture ? undefined : `linear-gradient(135deg, ${withAlpha(t.accent.amber.base, 0.5)}, ${withAlpha(t.accent.red.base, 0.5)})`,
      ...(picture ? pictureBackground(picture, { position: 'center 30%' }) : {}),
      border: ring ? `2px solid ${ring}` : undefined,
      opacity: dim ? 0.55 : 1,
      filter: dim ? 'grayscale(0.7)' : undefined,
      ...style,
    }}>{!picture && initials(friendlyName(state))}</span>
  );
}

// ── Sections ────────────────────────────────────────────────────────────────

function Section({ section, ...props }: ViewProps & { section: DashboardSection }) {
  const u = useScale();
  const t = useTheme();
  const stats = sectionStats(section.entities);
  const lights = props.onLightsOff ? lightsOn(section.entities) : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: u(8), minWidth: 0 }}>
      {section.title != null && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: u(8), padding: `0 ${u(2)}px`,
          // Held open for the lights button, so rooms side by side keep their
          // tiles level and nothing jumps when the last light goes off.
          minHeight: props.onLightsOff ? u.touch(34) : undefined,
        }}>
          <span style={{
            fontSize: u(15), fontWeight: 600, letterSpacing: '-0.01em', color: t.fg(),
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>{section.title}</span>
          <span style={{
            display: 'flex', alignItems: 'center', gap: u(9), fontSize: u(11), color: t.fg(0.75),
            fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0,
          }}>
            {stats.temperature && <span>{formatDegrees(Number(stats.temperature.state), stats.temperature)}°</span>}
            {stats.humidity && <span>{Math.round(Number(stats.humidity.state))}%</span>}
            {stats.presence && <span style={{ color: t.accent.green.base }}>{tr('dashboard.presence', 'Motion')}</span>}
            {lights.length > 0 && props.onLightsOff && (
              <RoomLightsOff lights={lights} toTurnOff={lightsToTurnOff(section.entities)} onLightsOff={props.onLightsOff} />
            )}
          </span>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: u(8), alignContent: 'start' }}>
        {tilesOf(section, props.config).map((s) => (
          <Tile key={s.entity_id} state={s} name={nameInRoom(friendlyName(s), section.title)} {...props} />
        ))}
      </div>
    </div>
  );
}

/** The tiles a room draws. Counts still come from everything in it. */
function tilesOf(section: DashboardSection, config: ViewProps['config']): HAStateObject[] {
  return config.entities.length === 0 ? foldBulbs(section.entities) : section.entities;
}

// ── One tile per room ───────────────────────────────────────────────────────

/** Leaks, smoke, locks, and trouble in a room. Open doors have their own
 *  words, and batteries are for the strip on top. */
function roomAttention(section: DashboardSection) {
  const found = collectAttention(section.entities, {
    openings: true, batteries: false, problems: true, ignore: [], hidden: [],
  });
  return { ...found, notices: found.notices.filter((n) => n.kind !== 'opening') };
}

/** What is going on in a room, in a few words. */
function useRoomLine(section: DashboardSection): { text: string; color?: string }[] {
  const t = useTheme();
  const lights = lightsOn(section.entities);
  const silent = lightsNotResponding(section.entities);
  const open = openings(section.entities);
  const parts: { text: string; color?: string }[] = [];
  // The tile stands in for tiles that would have turned red, so it says so.
  const { notices, unreadable } = roomAttention(section);
  if (notices.length > 2) {
    parts.push({
      color: notices[0].danger ? t.accent.red.loud : t.accent.amber.text,
      text: tr('attention.manyThings', '{count} things to check', { count: notices.length }),
    });
  } else {
    for (const n of notices) {
      parts.push({
        color: n.danger ? t.accent.red.loud : t.accent.amber.text,
        text: `${nameInRoom(n.name, section.title)}: ${n.text}`,
      });
    }
  }
  if (unreadable.length > 0) {
    parts.push({ color: t.accent.amber.text, text: unreadable.length === 1
      ? tr('attention.cantCheckOne', "Can't check {name}", { name: nameInRoom(friendlyName(unreadable[0]), section.title) })
      : tr('attention.cantCheckMany', "Can't check {count} doors, locks, or alarms", { count: unreadable.length }) });
  }
  if (lights.length > 0) {
    parts.push({ text: lights.length === 1
      ? tr('dashboard.oneLight', '1 light on')
      : tr('dashboard.manyLightsOn', '{count} lights on', { count: lights.length }) });
  }
  if (silent.length > 0) {
    parts.push({ text: tr('dashboard.notResponding', '{count} not responding', { count: silent.length }) });
  }
  if (open.length > 0) {
    parts.push({ color: t.accent.amber.text, text: open.length === 1
      ? tr('dashboard.oneOpen', '{name} open', { name: nameInRoom(friendlyName(open[0]), section.title) })
      : tr('dashboard.manyOpen', '{count} open', { count: open.length }) });
  }
  if (sectionStats(section.entities).presence) {
    parts.push({ color: t.accent.green.text, text: tr('dashboard.presence', 'Motion') });
  }
  return parts.length > 0 ? parts : [{ text: tr('dashboard.allQuiet', 'All quiet') }];
}

/** A whole room as one tile. The body opens its devices; the light button
 *  does its own job without opening anything. */
function RoomTile({ section, onLightsOff, onOpen }: {
  section: DashboardSection; onLightsOff?: ViewProps['onLightsOff']; onOpen: () => void;
}) {
  const u = useScale();
  const t = useTheme();
  const stats = sectionStats(section.entities);
  const lights = lightsOn(section.entities);
  const line = useRoomLine(section);
  const danger = roomAttention(section).notices.some((n) => n.danger);
  const surface = t.cardTone[danger ? 'alert' : lights.length > 0 ? 'on' : 'default'];
  return (
    <div onClick={onOpen} role="button" aria-label={section.title ?? undefined} style={{
      ...surface, border: `1px solid ${surface.borderColor}`, borderRadius: u(14),
      minHeight: u(84), boxSizing: 'border-box', padding: `${u(12)}px ${u(14)}px`,
      display: 'flex', alignItems: 'center', gap: u(10), minWidth: 0, cursor: 'pointer',
    }}>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: u(4) }}>
        <span style={{
          fontSize: u(16), fontWeight: 600, letterSpacing: '-0.01em', color: t.fg(),
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{section.title}</span>
        <span style={{ fontSize: u(12), lineHeight: 1.35, color: t.fg(0.65) }}>
          {line.map((p, i) => (
            <React.Fragment key={p.text}>
              {i > 0 && ' · '}<span style={{ color: p.color }}>{p.text}</span>
            </React.Fragment>
          ))}
        </span>
      </span>
      {(stats.temperature || stats.humidity) && (
        <span style={{ textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
          {stats.temperature && (
            <span style={{ display: 'block', fontSize: u(20), fontWeight: 600, color: t.fg() }}>
              {formatDegrees(Number(stats.temperature.state), stats.temperature)}°
            </span>
          )}
          {stats.humidity && (
            <span style={{ display: 'block', fontSize: u(11), color: t.fg(0.55) }}>
              {Math.round(Number(stats.humidity.state))}%
            </span>
          )}
        </span>
      )}
      {onLightsOff && lights.length > 0 && (
        <RoomLightsOff lights={lights} toTurnOff={lightsToTurnOff(section.entities)} onLightsOff={onLightsOff} hideCount />
      )}
    </div>
  );
}

/** The room's devices, over the board. It opens even with controls off: the
 *  tile replaced those devices, so this is the only place to see them. */
function RoomSheet({ section, onClose, ...props }: ViewProps & {
  section: DashboardSection; onClose: () => void;
}) {
  const u = useScale();
  return (
    <SheetFrame title={section.title ?? ''} maxWidth={640} onClose={onClose}
      stateLine={useRoomLine(section).map((p) => p.text).join(' · ')}>
      {() => (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: u(8), alignContent: 'start' }}>
          {tilesOf(section, props.config).map((s) => (
            <Tile key={s.entity_id} state={s} name={nameInRoom(friendlyName(s), section.title)} {...props} />
          ))}
        </div>
      )}
    </SheetFrame>
  );
}

// ── Tiles ───────────────────────────────────────────────────────────────────

function Tile({ state, name, config, onCommand, onOpenDetail, history, lookFor }: ViewProps & {
  state: HAStateObject;
  /** What to call it under its room's heading. */
  name: string;
}) {
  const look = lookFor?.(state);
  const series = history?.[state.entity_id];
  if (entityDomain(state.entity_id) === 'climate' && state.state !== 'unavailable') {
    return <ClimateTile state={state} name={name} look={look} haUrl={config.haUrl} onCommand={onCommand} onOpenDetail={onOpenDetail} />;
  }
  if (series && isHistoryEligible(state)) {
    return <HeroTile state={state} name={name} series={series} look={look} haUrl={config.haUrl} />;
  }
  return (
    <EntityTile state={state} name={name} look={look} onCommand={onCommand} onOpenDetail={onOpenDetail}
      controls={onCommand != null} haUrl={config.haUrl} />
  );
}

/** The tile's surface, from the same palette the cards use, so a light
 *  that is on looks the same here as on the card grid. */
function toneSurface(t: Theme, tone: TileTone, look?: ResolvedLook) {
  return look?.tone ? t.ruleTone[look.tone] : t.cardTone[tone];
}

function TileShell({ state, tone, look, haUrl, wide, stacked, onClick, pressProps, children, after, shellRef }: {
  state: HAStateObject; tone: TileTone; look?: ResolvedLook; haUrl: string; wide?: boolean;
  /** Icon and text on the first row, `after` on its own row below (the
   *  climate stepper). Otherwise everything sits on one row. */
  stacked?: boolean;
  onClick?: () => void; pressProps?: React.DOMAttributes<HTMLDivElement>;
  children: React.ReactNode; after?: React.ReactNode;
  shellRef?: React.Ref<HTMLDivElement>;
}) {
  const u = useScale();
  const t = useTheme();
  const surface = toneSurface(t, tone, look);
  const accent = lookAccent(look, t);
  // A person's tile already ends in their photo.
  const picture = useEntityIconPicture(
    state, look, haUrl, entityDomain(state.entity_id) !== 'person');
  const iconColor = lookIconAccent(look, t) ?? (
    tone === 'on' ? t.accent.amber.base
      : tone === 'active' ? t.accent.blue.base
        : tone === 'alert' ? t.accent.red.base
          : t.fg(0.75));
  const icon = look?.icon !== null && (picture.url !== null ? (
    <EntityPicture state={state} url={picture.url} size={u(30)} onError={picture.onError} />
  ) : (
    <span style={{
      width: u(30), height: u(30), borderRadius: 99, flexShrink: 0,
      background: accent ? withAlpha(accent, 0.2)
        : tone === 'on' ? withAlpha(t.accent.amber.base, 0.22) : t.fg(0.07),
      display: 'flex', alignItems: 'center', justifyContent: 'center', color: iconColor,
    }}>
      <EntityGlyph state={state} look={look} size={u(16)} />
    </span>
  ));
  return (
    <div
      ref={shellRef}
      onClick={onClick}
      {...pressProps}
      style={{
        ...surface,
        border: `1px solid ${surface.borderColor}`,
        borderRadius: u(12), padding: `${u(9)}px ${u(10)}px`,
        minHeight: u(52), boxSizing: 'border-box',
        position: 'relative', overflow: 'hidden', isolation: 'isolate',
        display: 'flex', gap: u(9),
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'stretch' : 'center',
        gridColumn: wide ? '1 / -1' : undefined,
        cursor: onClick || pressProps ? 'pointer' : 'default',
        // Vertical pans stay with the page so a finger can still scroll a
        // long board; a still finger holds, a sideways one drags.
        touchAction: pressProps ? 'pan-y' : undefined,
      }}
    >
      {stacked ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: u(9) }}>{icon}{children}</div>
      ) : (<>{icon}{children}</>)}
      {after}
    </div>
  );
}

function TileText({ name, line, color }: { name: string; line: string; color?: string }) {
  const u = useScale();
  const t = useTheme();
  return (
    <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: u(2) }}>
      <span style={{
        fontSize: u(12), fontWeight: 500, color: t.fg(),
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>{name}</span>
      <span style={{
        fontSize: u(10.5), color: color ?? t.fg(0.55),
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>{line}</span>
    </span>
  );
}

/** Sideways drag across a lit light sets its brightness. Runs beside the
 *  tap/hold handlers: the hold cancels itself once the finger travels past
 *  the slop, so the two never fire for the same gesture. Only a mostly
 *  horizontal move becomes a drag; a vertical one is the page scrolling.
 *  The drag itself rides useReleaseCommit, so a release the tile never sees
 *  still lands through the window fallback, and the bar holds the committed
 *  value until live state catches up instead of snapping back. */
function useBrightnessDrag(enabled: boolean, live: number, onCommit: (fraction: number) => void) {
  const ref = React.useRef<HTMLDivElement>(null);
  // The finger being watched for the slop gate; cleared on every release
  // path, including ones that never reach the element.
  const origin = React.useRef<{ x: number; y: number; id: number } | null>(null);
  const windowEnd = React.useRef<(() => void) | null>(null);
  const drag = useReleaseCommit({ live, onCommit });
  const dragRef = React.useRef(drag);
  dragRef.current = drag;

  const detach = React.useCallback(() => {
    if (!windowEnd.current) return;
    window.removeEventListener('pointerup', windowEnd.current);
    window.removeEventListener('pointercancel', windowEnd.current);
    windowEnd.current = null;
  }, []);
  const reset = React.useCallback(() => {
    detach();
    origin.current = null;
  }, [detach]);
  React.useEffect(() => reset, [reset]);
  // A poll can turn the light off mid-gesture: the handlers go away with
  // `enabled`, so the refs must not keep waiting for a release.
  React.useEffect(() => {
    if (enabled) return;
    reset();
    dragRef.current.cancel();
  }, [enabled, reset]);

  // The tile's box, read once when the finger lands: measuring on every
  // move forces a synchronous layout, and the tile does not move mid-drag.
  const rect = React.useRef<DOMRect | null>(null);
  const fractionAt = (clientX: number) => {
    const r = rect.current;
    return r ? fractionFromX(clientX, r.left, r.width, live) : live;
  };

  if (!enabled) return { ref, fraction: live, handlers: {} as React.DOMAttributes<HTMLDivElement> };
  return {
    ref,
    fraction: drag.shown,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        if (origin.current) return;
        origin.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        rect.current = ref.current?.getBoundingClientRect() ?? null;
        detach();
        // The element's own handlers run first; this only fires for a
        // release that never reached the tile (mouse let go outside it).
        windowEnd.current = reset;
        window.addEventListener('pointerup', windowEnd.current);
        window.addEventListener('pointercancel', windowEnd.current);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (!origin.current || e.pointerId !== origin.current.id) return;
        if (drag.isDragging()) { drag.move(fractionAt(e.clientX)); return; }
        const dx = e.clientX - origin.current.x;
        const dy = e.clientY - origin.current.y;
        if (!exceedsSlop(dx, dy) || Math.abs(dx) < Math.abs(dy)) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
        drag.begin(fractionAt(e.clientX));
      },
      onPointerUp: (e: React.PointerEvent) => {
        if (!origin.current || e.pointerId !== origin.current.id) return;
        reset();
        drag.end();
      },
      onPointerCancel: (e: React.PointerEvent) => {
        if (!origin.current || e.pointerId !== origin.current.id) return;
        reset();
        drag.cancel();
      },
    } as React.DOMAttributes<HTMLDivElement>,
  };
}

/** Merge two sets of pointer handlers so both see every event. */
function chain(
  a: React.DOMAttributes<HTMLDivElement> | undefined, b: React.DOMAttributes<HTMLDivElement>,
): React.DOMAttributes<HTMLDivElement> {
  const out: Record<string, unknown> = { ...(a ?? {}) };
  for (const [key, fn] of Object.entries(b)) {
    const prev = out[key] as ((e: unknown) => void) | undefined;
    out[key] = prev ? (e: unknown) => { prev(e); (fn as (e: unknown) => void)(e); } : fn;
  }
  return out as React.DOMAttributes<HTMLDivElement>;
}

function EntityTile({ state, name, look, onCommand, onOpenDetail, controls, haUrl }: {
  state: HAStateObject; name: string; look?: ResolvedLook; onCommand?: CardCommand;
  onOpenDetail?: (s: HAStateObject) => void; controls: boolean; haUrl: string;
}) {
  const u = useScale();
  const t = useTheme();
  const gestures = onCommand ? entityInteraction(state) : NO_INTERACTION;
  const press = useEntityPress({
    tap: onCommand && gestures.tapService ? () => onCommand(state, gestures.tapService!) : undefined,
    hold: onCommand && onOpenDetail && gestures.opensSheet ? () => onOpenDetail(state) : undefined,
    guarded: onCommand && gestures.guardedService ? () => onCommand(state, gestures.guardedService!) : undefined,
  });
  const isLight = entityDomain(state.entity_id) === 'light';
  const pct = isLight ? brightnessPct(state) : null;
  const dragEnabled = isLight && pct != null && onCommand != null;
  const drag = useBrightnessDrag(
    dragEnabled, (pct ?? 0) / 100,
    (f) => onCommand!(state, 'turn_on', { brightness_pct: brightnessFromFraction(f) }),
  );
  const tone = tileTone(state);
  const surface = toneSurface(t, tone, look);
  const accent = lookAccent(look, t);
  const lineColor = accent ?? (tone === 'default' ? undefined : surface.color);
  // While a drag is in flight or settling, the bar and the line follow the
  // finger rather than the last poll.
  const shownPct = dragEnabled ? Math.round(drag.fraction * 100) : pct;
  const line = look?.label
    ?? (dragEnabled && shownPct !== pct ? `${tr('common.on', 'On')} · ${shownPct}%` : tileStateLine(state, controls));
  const isPerson = entityDomain(state.entity_id) === 'person';
  const pressProps = press.pressProps || dragEnabled
    ? chain(press.pressProps, dragEnabled ? drag.handlers : {}) : undefined;
  return (
    <TileShell state={state} tone={tone} look={look} haUrl={haUrl} shellRef={drag.ref}
        onClick={press.onClick} pressProps={pressProps}
        wide={entityDomain(state.entity_id) === 'media_player'}
        after={<>
          {isPerson && (
            <Avatar state={state} size={u(26)} haUrl={haUrl} dim={state.state !== 'home'} />
          )}
          {gestures.guardedService && (
            <span style={{
              position: 'absolute', top: 0, bottom: 0, left: 0, zIndex: -1,
              width: press.holding ? '100%' : '0%',
              transition: press.holding ? `width ${HOLD_TO_RUN_MS}ms linear` : 'none',
              background: `linear-gradient(90deg, ${withAlpha(t.accent.amber.base, 0.12)}, ${withAlpha(t.accent.amber.base, 0.32)})`,
              pointerEvents: 'none',
            }} />
          )}
          {shownPct != null && state.state === 'on' && (
            <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: u(4), background: t.fg(0.06) }}>
              <span style={{
                display: 'block', height: '100%', width: `${shownPct}%`,
                background: accent ?? t.accent.amber.base, borderRadius: `0 ${u(2)}px ${u(2)}px 0`,
              }} />
            </span>
          )}
        </>}>
        <TileText name={name} color={lineColor}
          line={press.holding ? tr('buttons.keepHolding', 'Keep holding…') : line} />
    </TileShell>
  );
}

/** Thermostat: name and what it is doing, with a −/+ stepper for the
 *  setpoint. Taps accumulate and land as one service call, the way the
 *  climate sheet does it. The body opens the sheet. */
function ClimateTile({ state, name, look, haUrl, onCommand, onOpenDetail }: {
  state: HAStateObject; name: string; look?: ResolvedLook; haUrl: string; onCommand?: CardCommand;
  onOpenDetail?: (s: HAStateObject) => void;
}) {
  const u = useScale();
  const t = useTheme();
  const model = setpointModel(state);
  const step = tempStep(state);
  const bounds = tempBounds(state);
  const live = model?.kind === 'single' ? model.target : 0;
  const commit = React.useCallback((v: number) => {
    onCommand?.(state, 'set_temperature', setTemperaturePayload({ kind: 'single', target: v }));
  }, [onCommand, state]);
  const pending = usePendingSteps(live, commit);
  const tone = tileTone(state);
  const canStep = onCommand != null && model?.kind === 'single';
  const open = onOpenDetail ? () => onOpenDetail(state) : undefined;

  const button = (dir: 1 | -1) => (
    <button
      aria-label={dir > 0 ? tr('dashboard.raise', 'Raise') : tr('dashboard.lower', 'Lower')}
      onClick={(e) => { e.stopPropagation(); pending.bump(stepValue(pending.shown, dir, step, bounds)); }}
      style={{
        width: u.touch(44), height: u.touch(34), border: 0, borderRadius: u(8),
        background: t.fg(0.07), color: t.fg(), fontSize: u(18), lineHeight: 1,
        cursor: 'pointer', padding: 0, flexShrink: 0,
      }}
    >{dir > 0 ? '+' : '−'}</button>
  );

  return (
    <TileShell state={state} tone={tone} look={look} haUrl={haUrl} wide stacked onClick={open} after={<>
      {model?.kind === 'single' && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          background: t.fg(0.05), borderRadius: u(10), padding: u(3),
        }}>
          {canStep ? button(-1) : <span />}
          <span style={{ fontSize: u(16), fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: t.fg() }}>
            {formatTemp(pending.shown)}
            <span style={{ fontSize: u(10.5), fontWeight: 400, color: t.fg(0.5), marginLeft: u(2) }}>°</span>
          </span>
          {canStep ? button(1) : <span />}
        </div>
      )}
      {model?.kind === 'range' && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: t.fg(0.05), borderRadius: u(10), padding: `${u(6)}px`,
          fontSize: u(14), fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: t.fg(),
        }}>
          {formatTemp(model.low)}° – {formatTemp(model.high)}°
        </div>
      )}
    </>}>
      <TileText name={name} line={look?.label ?? tileStateLine(state, onCommand != null)}
        color={lookAccent(look, t) ?? (tone === 'active' ? t.accent.blue.text : undefined)} />
    </TileShell>
  );
}

/** The 24h curve along the bottom of a panel, under its text: a soft fill
 *  and a line in the panel's accent. The parent provides the positioned,
 *  isolated box. */
function SparkBackdrop({ series, color }: { series: HistorySeries; color: string }) {
  const gradientId = React.useId();
  const { line, area } = sparkPaths(series, 100, 30, 2);
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" style={{
      position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', height: '55%', zIndex: -1,
    }}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.25" />
          <stop offset="1" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke={color} strokeOpacity={0.8} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A measurement with its day behind it: label, big number, the 24h curve
 *  along the bottom, and the day's range. */
function HeroTile({ state, name, series, look, haUrl }: {
  state: HAStateObject; name: string; series: HistorySeries; look?: ResolvedLook; haUrl: string;
}) {
  const u = useScale();
  const t = useTheme();
  const color = lookAccent(look, t) ?? t.accent.orange.base;
  return (
    <div style={{
      ...t.cardTone.default, border: `1px solid ${t.cardTone.default.borderColor}`,
      borderRadius: u(12), padding: `${u(10)}px ${u(11)}px ${u(8)}px`,
      gridColumn: '1 / -1', minHeight: u(96), boxSizing: 'border-box',
      position: 'relative', overflow: 'hidden', isolation: 'isolate',
      display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: u(4),
    }}>
      <SparkBackdrop series={series} color={color} />
      <span style={{ display: 'flex', alignItems: 'center', gap: u(6), fontSize: u(11), color: t.fg(0.6), minWidth: 0 }}>
        <EntityIcon state={state} look={look} haUrl={haUrl} size={u(14)}
          color={lookIconAccent(look, t) ?? color} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      </span>
      <span style={{
        fontSize: u(30), fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.05,
        color: t.fg(), fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
        overflow: 'hidden', textOverflow: 'ellipsis',
      }}>{look?.label ?? formatValue(state)}</span>
      <span style={{ fontSize: u(10), color: t.fg(0.55), fontVariantNumeric: 'tabular-nums' }}>
        {tr('dashboard.todayRange', 'Today {range}', { range: formatHistoryRange(state, series.min, series.max) })}
      </span>
    </div>
  );
}

// ── At-a-glance column ──────────────────────────────────────────────────────

function Panel({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  const u = useScale();
  const t = useTheme();
  return (
    <div style={{
      ...t.cardTone.default, border: `1px solid ${t.cardTone.default.borderColor}`,
      borderRadius: u(16), padding: `${u(14)}px ${u(16)}px`,
      position: 'relative', overflow: 'hidden', isolation: 'isolate', boxSizing: 'border-box',
      ...style,
    }}>{children}</div>
  );
}

const WEATHER_ICON: Record<string, IconName> = {
  'sunny': 'sun', 'clear-night': 'moon', 'windy': 'wind', 'windy-variant': 'wind',
};

/** The daily forecast for a weather entity, asked of the
 *  weather.get_forecasts service on mount and every FORECAST_POLL_MS.
 *  Older Home Assistant still sets a `forecast` attribute; that is the
 *  starting value and the fallback when the service has nothing to say. */
function useForecast(state: HAStateObject, haUrl: string, preview?: boolean): unknown[] | null {
  const attribute = Array.isArray(state.attributes.forecast) ? state.attributes.forecast : null;
  const [fetched, setFetched] = React.useState<unknown[] | null>(null);
  const entityId = state.entity_id;
  React.useEffect(() => {
    // The preview pane already shows whatever the attribute holds; one
    // more service call per keystroke in the editor buys nothing.
    if (!haUrl || (preview && attribute)) return;
    let cancelled = false;
    const load = async () => {
      try {
        const list = await fetchForecast(haUrl, entityId);
        if (!cancelled && list) setFetched(list);
      } catch (e) {
        window.__HS_SDK__?.emit({
          type: 'log', level: 'warn',
          message: `HA forecast fetch failed: ${e instanceof Error ? e.message : 'unknown'}`,
        });
      }
    };
    void load();
    const id = window.setInterval(load, FORECAST_POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [haUrl, entityId, preview, attribute != null]);
  return fetched ?? attribute;
}

function WeatherPanel({ state, haUrl, preview }: { state: HAStateObject; haUrl: string; preview?: boolean }) {
  const u = useScale();
  const t = useTheme();
  const temp = state.attributes.temperature;
  const humidity = state.attributes.humidity;
  const forecast = useForecast(state, haUrl, preview);
  const days = React.useMemo(() => dailyForecast(forecast, hostTimezone()), [forecast]);
  const sunny = state.state === 'sunny' || state.state === 'clear-night';
  const line = [weatherLabel(state.state), typeof humidity === 'number' ? `${Math.round(humidity)}%` : null]
    .filter(Boolean).join(' · ');
  return (
    <Panel>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: u(12) }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: u(42), fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1, color: t.fg(), fontVariantNumeric: 'tabular-nums' }}>
            {typeof temp === 'number' ? formatDegrees(temp) : formatValue(state)}
            {typeof temp === 'number' && <span style={{ fontSize: u(16), fontWeight: 400, color: t.fg(0.5) }}>°</span>}
          </div>
          <div style={{ fontSize: u(12), color: t.fg(0.6), marginTop: u(5), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{line}</div>
        </div>
        <span style={{
          width: u(56), height: u(56), borderRadius: 99, flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: sunny ? t.accent.amber.base : t.fg(0.6),
          background: sunny
            ? `radial-gradient(circle at 40% 40%, ${withAlpha(t.accent.amber.base, 0.35)}, ${withAlpha(t.accent.amber.base, 0.08)} 70%)`
            : t.fg(0.06),
          boxShadow: sunny ? `0 0 ${u(24)}px ${withAlpha(t.accent.amber.base, 0.3)}` : undefined,
        }}>
          <Icon name={WEATHER_ICON[state.state] ?? 'cloud'} size={u(28)} />
        </span>
      </div>
      {days.length > 0 && (
        <div style={{
          display: 'flex', justifyContent: 'space-between', marginTop: u(12), paddingTop: u(10),
          borderTop: `1px solid ${t.fg(0.08)}`,
        }}>
          {days.map((d) => (
            <div key={d.label} style={{ textAlign: 'center', fontSize: u(10.5), color: t.fg(0.5) }}>
              {d.label}
              <div style={{ color: t.fg(), fontSize: u(13), fontWeight: 500, marginTop: u(2), fontVariantNumeric: 'tabular-nums' }}>{d.high}</div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function PeoplePanel({ people, haUrl }: { people: HAStateObject[]; haUrl: string }) {
  const u = useScale();
  const t = useTheme();
  return (
    <Panel>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${u(56)}px, 1fr))`, gap: u(6) }}>
        {people.map((p) => {
          const home = p.state === 'home';
          return (
            <div key={p.entity_id} style={{ textAlign: 'center', fontSize: u(10.5), color: t.fg(0.55), minWidth: 0 }}>
              <Avatar state={p} size={u(40)} haUrl={haUrl} dim={!home}
                ring={home ? t.ok : t.fg(0.15)} style={{ margin: `0 auto ${u(5)}px` }} />
              <div style={{ color: t.fg(), fontWeight: 500, fontSize: u(12), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {friendlyName(p)}
              </div>
              <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatValue(p)}</div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function PowerPanel({ state, series }: { state: HAStateObject; series?: HistorySeries }) {
  const u = useScale();
  const t = useTheme();
  const color = t.accent.green.base;
  return (
    <Panel style={{ minHeight: u(96), display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: u(10) }}>
      {series && <SparkBackdrop series={series} color={color} />}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: u(11), color: t.fg(0.55), marginBottom: u(5), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {friendlyName(state)}
        </div>
        <div style={{ fontSize: u(32), fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1, color: t.fg(), fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          {formatValue(state)}
        </div>
      </div>
      {series && (
        <div style={{ fontSize: u(10.5), color: t.fg(0.5), textAlign: 'right', lineHeight: 1.5, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div>{tr('power.low', 'Low')} {formatMeasurement(state, series.min, series.max)}</div>
          <div>{tr('power.average', 'Average')} {formatMeasurement(state, powerAverage(series), series.max)}</div>
          <div>{tr('power.high', 'High')} {formatMeasurement(state, series.max, series.max)}</div>
        </div>
      )}
    </Panel>
  );
}

function SceneRow({ scenes, onCommand, lookFor }: {
  scenes: HAStateObject[]; onCommand?: CardCommand; lookFor?: ViewProps['lookFor'];
}) {
  const u = useScale();
  const t = useTheme();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${u(68)}px, 1fr))`, gap: u(8) }}>
      {scenes.map((s) => {
        const look = lookFor?.(s);
        const accent = lookAccent(look, t) ?? t.accent.purple.base;
        return (
          <button key={s.entity_id}
            onClick={onCommand ? () => onCommand(s, 'turn_on') : undefined}
            disabled={!onCommand}
            style={{
              height: u.touch(56), borderRadius: u(12), padding: `0 ${u(6)}px`,
              background: t.fg(0.05), border: `1px solid ${t.fg(0.08)}`,
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: u(3), fontSize: u(10.5), color: t.fg(0.75), cursor: onCommand ? 'pointer' : 'default',
              minWidth: 0,
            }}>
            {look?.icon !== null && (
              <EntityGlyph state={s} look={look} size={u(18)} style={{ color: accent }} />
            )}
            {/* The label stands in for the scene's name here, so "show no
                value text" ('') keeps the name: a scene button must say what
                it runs. */}
            <span style={{ maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {look?.label || friendlyName(s)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
