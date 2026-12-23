// Editor for the home-status view. The view picks its own entities, so all
// there is to choose is what it should stop mentioning.

import React from 'react';
import type { HAPluginConfig, HAStateObject } from './types';
import { collectAttention } from './attention';
import { friendlyName, formatValue } from './utils';
import { HINT, SectionTitle, secondaryBtn } from './config-ui';

export function StatusEditor({ config, states, hidden, connected, onChange }: {
  config: HAPluginConfig;
  states: HAStateObject[] | null;
  hidden: string[];
  connected: boolean;
  onChange: (statusIgnore: string[]) => void;
}) {
  const ignored = config.statusIgnore ?? [];
  const { notices, unreadable } = collectAttention(states ?? [], {
    openings: config.statusOpenings !== false, batteries: config.statusBatteries !== false,
    problems: config.statusProblems !== false, ignore: ignored, hidden,
  });
  const found = [...notices.map((n) => n.state), ...unreadable].map((s) => s.entity_id);
  const byId = new Map((states ?? []).map((s) => [s.entity_id, s]));

  const row = (id: string, isIgnored: boolean) => {
    const s = byId.get(id);
    return (
      <div key={id} style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0',
        borderTop: '1px solid rgba(255,255,255,0.06)', opacity: isIgnored ? 0.6 : 1,
      }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
          {s ? friendlyName(s) : id}
          <span style={{ color: 'rgba(255,255,255,0.5)' }}>
            {' '}· {isIgnored ? 'never shown' : s ? formatValue(s) : ''}
          </span>
        </span>
        <button type="button" style={secondaryBtn(false)}
          onClick={() => onChange(isIgnored ? ignored.filter((x) => x !== id) : [...ignored, id])}>
          {isIgnored ? 'Show again' : 'Never show'}
        </button>
      </div>
    );
  };

  return (
    <section>
      <SectionTitle>What it found</SectionTitle>
      <div style={HINT}>
        This view finds doors, locks, alarms, and batteries by itself. If it mentions
        something you don&rsquo;t care about, choose Never show.
      </div>
      {!connected ? (
        <div style={HINT}>Connect to Home Assistant to see what it finds.</div>
      ) : (
        <>
          {states && found.length === 0 && <div style={HINT}>Nothing needs a look right now.</div>}
          {found.map((id) => row(id, false))}
          {ignored.map((id) => row(id, true))}
        </>
      )}
    </section>
  );
}
