// Home status view: finds what needs a look on its own, and says "Everything
// looks good" when nothing does. What counts, and in what order, is decided
// in attention.ts; this file only draws it.

import React from 'react';
import { EmptyState, type ViewProps } from './views';
import { collectAttention, type AttentionNotice } from './attention';
import { forDuration, friendlyName } from './utils';
import { Icon, iconFor } from './icons';
import { tr } from './i18n';
import { useScale } from './scale';
import { useTheme, withAlpha } from './theme';

export function HomeStatusView({ states, allStates, config, hidden, stale }: ViewProps) {
  const u = useScale();
  const t = useTheme();
  const { notices, watching, unreadable } = collectAttention(allStates ?? states, {
    openings: config.statusOpenings, batteries: config.statusBatteries,
    problems: config.statusProblems, ignore: config.statusIgnore, hidden: hidden ?? [],
  });

  if (notices.length === 0) {
    // Good news from an old reading is not news.
    if (stale) return <EmptyState message={tr('attention.cantCheck', "Can't check the house right now")} />;
    if (watching === 0 && unreadable.length === 0) {
      return <EmptyState message={tr('attention.nothingToWatch', 'Nothing to watch yet. Doors, locks, smoke and leak alarms, and batteries in Home Assistant show up here on their own.')} />;
    }
  }

  const silent = unreadable.length === 0 ? null
    : unreadable.length === 1 ? tr('attention.cantCheckOne', "Can't check {name}", { name: friendlyName(unreadable[0]) })
      : tr('attention.cantCheckMany', "Can't check {count} doors, locks, or alarms", { count: unreadable.length });
  const calm = notices.length === 0 && !silent;
  const danger = notices.some((n) => n.danger);
  const color = calm ? t.accent.green.base
    : danger ? t.accent.red.base : t.accent.amber.base;
  const count = notices.length === 0 ? silent ?? tr('attention.allGood', 'Everything looks good')
    : notices.length === 1 ? tr('attention.oneThing', '1 thing to check')
      : tr('attention.manyThings', '{count} things to check', { count: notices.length });
  const mark = (size: number) => (
    <span style={{
      width: size, height: size, borderRadius: 99, flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      color, background: withAlpha(color, 0.18),
    }}>
      <Icon name={calm ? 'check' : 'warning'} size={size * 0.55} />
    </span>
  );

  if (config.compactMode) {
    // One line has room for one name: the only thing, or the dangerous one.
    // What could not be checked is one more thing to check.
    const total = notices.length + unreadable.length;
    const named = danger || total === 1 ? notices[0] : null;
    const line = notices.length > 0 && silent
      ? tr('attention.manyThings', '{count} things to check', { count: total }) : count;
    return (
      <div style={{
        flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', gap: u(10),
        padding: `${u(8)}px ${u(14)}px`, color: t.fg(),
      }}>
        {mark(u(28))}
        <span style={{
          fontSize: u(15), fontWeight: 600, minWidth: 0,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{named ? `${named.name}: ${named.text}` : line}</span>
      </div>
    );
  }

  if (notices.length === 0) {
    return (
      <div style={{
        flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: u(14), padding: u(18),
      }}>
        {mark(u(64))}
        <span style={{
          fontSize: u(24), fontWeight: 600, letterSpacing: '-0.02em',
          textAlign: 'center', color: t.fg(),
        }}>{count}</span>
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: `${u(10)}px ${u(14)}px ${u(14)}px` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: u(10), paddingBottom: u(10) }}>
        {mark(u(32))}
        <span style={{ fontSize: u(18), fontWeight: 600, letterSpacing: '-0.02em', color: t.fg() }}>{count}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: u(6) }}>
        {notices.map((n) => <NoticeRow key={n.state.entity_id} notice={n} />)}
      </div>
      {silent && <div style={{ fontSize: u(12), color: t.fg(0.6), padding: `${u(10)}px ${u(2)}px 0` }}>{silent}</div>}
    </div>
  );
}

function NoticeRow({ notice }: { notice: AttentionNotice }) {
  const u = useScale();
  const t = useTheme();
  const surface = notice.danger ? t.cardTone.alert : t.cardTone.default;
  // A battery's level moves all the time, so "for 5m" would describe the last
  // percent, not how long it has been low.
  const since = notice.kind === 'battery' ? '' : forDuration(notice.state.last_changed);
  return (
    <div style={{
      ...surface, border: `1px solid ${surface.borderColor}`, borderRadius: u(12),
      display: 'flex', alignItems: 'center', gap: u(10),
      minHeight: u(44), boxSizing: 'border-box', padding: `${u(8)}px ${u(12)}px`,
    }}>
      <Icon name={iconFor(notice.state)} size={u(18)} style={{
        flexShrink: 0, color: notice.danger ? t.accent.red.base : t.accent.amber.base,
      }} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: u(1) }}>
        <span style={{
          fontSize: u(14), fontWeight: 500, color: t.fg(),
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{notice.name}</span>
        <span style={{ fontSize: u(11.5), color: notice.danger ? t.accent.red.loud : t.fg(0.6) }}>
          {since ? `${notice.text} · ${since}` : notice.text}
        </span>
      </span>
    </div>
  );
}
