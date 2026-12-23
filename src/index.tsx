// Home Assistant plugin for Home Screens.
//
// Architecture:
//   index.tsx (this file) owns the data lifecycle — polling HA states +
//   areas on config.refreshInterval, applying display-cache sharing so a
//   screen with N HA modules only makes one /api/states call per tick.
//   It then routes to a view in views.tsx based on config.view.
//
//   All HTTP goes through window.__HS_SDK__.pluginFetch (see api.ts).
//   The plugin declares `localNetwork` permission in manifest.json so the
//   host's proxy allows RFC1918 / mDNS targets (HA typically lives at
//   homeassistant.local:8123 or 192.168.x.x).

import React from 'react';
import type { PluginComponentProps, ModuleStyle } from './hs-plugin';
import type { HAStateObject, HAHome, HAPluginConfig, HAView, HAButtonRow } from './types';
import { HaIconsContext } from './EntityIcon';
import { ALL_VIEWS, headerShown } from './types';
import { fetchStates, fetchHome, fetchHistory, invokeService } from './api';
import { normalizeButtons, buildServicePayload } from './buttons';
import { normalizeAlerts, normalizeLookRules, makeLookResolver, type ResolvedLook } from './rules';
import { ButtonsView } from './ButtonsView';
import { AlertsView } from './AlertsView';
import { subscribeFastPoll, getFastPollValues } from './fast-poll';
import {
  getCachedStates, setCachedStates,
  getCachedHome, setCachedHome, patchCachedStates, reconcileStates,
  getCachedHistory, setCachedHistory,
} from './cache';
import {
  isHistoryEligible, historyEnabledFor, HISTORY_TTL_MS, type HistorySeries,
} from './history';
import { pickPowerEntity } from './power';
import {
  CardGridView, StatusBoardView, RoomView, EntityCardView, EntityRowView,
  ClimateView, MediaView, CameraView, BatteriesView, PowerView, EmptyState,
} from './views';
import { DashboardView } from './DashboardView';
import { autoDashboardEntities, isLiveSummary, settleGroups, summaryStates } from './dashboard';
import { useMinuteClock } from './hooks';
import { isMoment } from './utils';
import { HomeStatusView } from './HomeStatusView';
import { watchKind } from './attention';
import { EnergyFlowView } from './EnergyFlowView';
import { TimelineView } from './TimelineView';
import { DetailSheet } from './controls';
import { ConfigSection } from './ConfigSection';
import { isPublishableEntityId } from './shared-state';
import { settingsHaUrl } from './settings';
import { ScaleProvider, useScale } from './scale';
import { tr } from './i18n';
import { ThemeProvider, useTheme, parseColor, resolveColor } from './theme';

export default function HomeAssistantPlugin({ config: rawConfig, style }: PluginComponentProps) {
  // Memo on the primitive fields (compared by value) + a joined entities key
  // so a fresh rawConfig object reference doesn't invalidate the result when
  // the actual contents are unchanged. Without this, every parent render
  // would rebuild `config` and retrigger downstream effects / memos.
  const entitiesKey = Array.isArray(rawConfig.entities)
    ? (rawConfig.entities as string[]).join('\n') : '';
  // Buttons/alerts/look rules are small row objects; a JSON key is the
  // cheapest stable value-compare (same trick as entitiesKey, which can't
  // cover objects).
  const buttonsKey = rawConfig.buttons != null ? JSON.stringify(rawConfig.buttons) : '';
  const alertsKey = rawConfig.alerts != null ? JSON.stringify(rawConfig.alerts) : '';
  const lookRulesKey = rawConfig.lookRules != null ? JSON.stringify(rawConfig.lookRules) : '';
  const statusIgnoreKey = rawConfig.statusIgnore != null ? JSON.stringify(rawConfig.statusIgnore) : '';
  // Read the plugin-level URL once per render and feed it to the memo: it is
  // host state, not part of rawConfig, so without this dep a plugin-settings
  // change would leave already-mounted widgets polling the old server until
  // remount while the StateProvider (which gets settings as a prop) had
  // already switched.
  const settingsUrl = settingsHaUrl();
  const config = React.useMemo(
    () => normalizeConfig(rawConfig),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      rawConfig.view, rawConfig.area,
      rawConfig.refreshInterval, rawConfig.showHeader, rawConfig.showNames,
      rawConfig.showRowDividers, rawConfig.showStatusDots, rawConfig.columns,
      rawConfig.showControls, rawConfig.compactMode, rawConfig.fastUpdates,
      rawConfig.showHistory, rawConfig.autoTones, rawConfig.haIcons, rawConfig.heroColumn, rawConfig.roomTiles,
      rawConfig.statusOpenings, rawConfig.statusBatteries, rawConfig.statusProblems,
      settingsUrl, entitiesKey, buttonsKey, alertsKey, lookRulesKey, statusIgnoreKey,
    ],
  );
  const [states, setStates] = React.useState<HAStateObject[] | null>(() =>
    config.haUrl ? getCachedStates(config.haUrl) : null);
  // Authoritative copy of `states`, updated synchronously by applyStates so
  // code running outside render — the poll tick's reconcile, the fast-merge
  // listener, optimistic patches — always reads the latest applied array. A
  // mirror synced by effect lags a render behind, which let a poll response
  // landing right after an optimistic patch reconcile against the pre-patch
  // array and wipe the patch. Every write to `states` goes through
  // applyStates; never call setStates directly.
  const statesRef = React.useRef(states);
  const applyStates = React.useCallback((
    update: HAStateObject[] | null
      | ((prev: HAStateObject[] | null) => HAStateObject[] | null),
  ) => {
    const next = typeof update === 'function' ? update(statesRef.current) : update;
    if (next === statesRef.current) return;
    statesRef.current = next;
    setStates(next);
  }, []);
  const [home, setHome] = React.useState<HAHome | null>(() =>
    config.haUrl ? getCachedHome(config.haUrl) : null);
  const [homeFailed, setHomeFailed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // The plugin-level URL can change without a remount (see the settingsUrl
  // memo dep above). The held snapshot describes the previous server, and
  // reconcileStates compares last_updated stamps that only order cleanly
  // within one server — carrying it over would let old-server entities win
  // reconciles against the new server (and get cached under its URL). Drop
  // it and reseed from the new URL's cache before its first poll lands.
  const prevUrlRef = React.useRef(config.haUrl);
  React.useEffect(() => {
    if (prevUrlRef.current === config.haUrl) return;
    prevUrlRef.current = config.haUrl;
    applyStates(config.haUrl ? getCachedStates(config.haUrl) : null);
    setHome(config.haUrl ? getCachedHome(config.haUrl) : null);
    setHomeFailed(false);
    setError(null);
  }, [config.haUrl, applyStates]);

  // Data loop — poll /api/states on the configured interval. The server-side
  // proxy + display cache make repeat polls across multiple module instances
  // cheap, but we still debounce here to avoid piling up in flight.
  // normalizeConfig already clamps refreshInterval to [5, 3600] seconds.
  const refreshMs = config.refreshInterval * 1000;

  // Guards setState calls after an optimistic service invocation — a user
  // tapping a card right before the module unmounts (screen change, config
  // save) would otherwise trip a React warning and worse, invoke setStates
  // on a dead component.
  const isMountedRef = React.useRef(true);
  // The effect body must re-arm the ref: under StrictMode's dev double-mount
  // the cleanup runs once against the surviving instance, and a cleanup-only
  // effect would leave the ref false forever — silently disabling every
  // guarded update below (optimistic patches, fast-lane merges).
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);
  React.useEffect(() => {
    // The buttons view renders config rows, not entities — polling every HA
    // state each interval would be pure waste for it.
    if (!config.haUrl || config.view === 'buttons') return;
    let cancelled = false;
    let inflight = false;
    async function tick() {
      if (inflight || cancelled) return;
      inflight = true;
      try {
        // Proxy TTL kept strictly below the interval — with TTL equal to the
        // interval each tick would re-serve the previous tick's snapshot
        // (same rule as the StateProvider's full poll). The interval/2 floor
        // covers the 5s minimum interval, where interval minus 5s hits zero.
        const next = await fetchStates(
          config.haUrl, Math.max(refreshMs / 2, refreshMs - 5_000));
        if (!cancelled) {
          // A snapshot can still predate a service call's optimistic patch or
          // a fast-lane merge (the proxy cache is shared across modules and
          // displays); reconcile instead of replacing wholesale so a stale
          // snapshot can't flip freshly-changed entities backwards.
          const fast = config.fastUpdates ? getFastPollValues(config.haUrl) : null;
          const merged = reconcileStates(statesRef.current, next, fast);
          applyStates(merged);
          setCachedStates(config.haUrl, merged, refreshMs);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Fetch failed');
      } finally {
        inflight = false;
      }
    }
    tick();
    const id = setInterval(tick, refreshMs);
    return () => { cancelled = true; clearInterval(id); };
  }, [config.haUrl, refreshMs, config.view, config.fastUpdates, applyStates]);

  // Filter states down to the configured entities. For single-entity views
  // we let the view pick the first match of the right domain.
  const entitySet = React.useMemo(() => new Set(config.entities), [config.entities]);

  // The dashboard with nothing picked draws the whole house (dashboard.ts);
  // every other view, and a dashboard with picks, shows the picks.
  const autoFill = config.view === 'dashboard' && config.entities.length === 0;
  const visibleStates = React.useMemo(() => {
    if (!states) return [];
    if (autoFill) return settleGroups(autoDashboardEntities(states, home, config.area), states);
    return settleGroups(states, states)
      .filter((s) => entitySet.has(s.entity_id))
      .sort((a, b) => {
        const ai = config.entities.indexOf(a.entity_id);
        const bi = config.entities.indexOf(b.entity_id);
        return ai - bi;
      });
  }, [states, entitySet, config.entities, autoFill, home, config.area]);

  // What the dashboard's top strip counts: the whole house (or the one
  // area) when the board fills itself, otherwise just what it shows.
  const summary = React.useMemo(
    () => summaryStates(settleGroups(states ?? [], states ?? []), visibleStates, home, autoFill, config.area),
    [states, visibleStates, home, autoFill, config.area]);

  // "in 35 min" goes stale on its own, so a module showing a moment redraws
  // on the minute even when no poll brings a change. Home status counts
  // minutes too ("Open for 12m").
  useMinuteClock(config.view === 'home-status' || visibleStates.some(isMoment));

  // Fast lane — a shared 2s state-only poll (see fast-poll.ts) that merges
  // fresh `state` values into the full-poll snapshot, so bus publishes and
  // card badges flip near-immediately instead of waiting out refreshInterval.
  // Merge-only by design: entities unseen by the full poll are skipped (a
  // state-only stub without attributes would break card rendering), and the
  // first full poll runs at mount so that window is tiny. `config.entities`
  // is referentially stable via the entitiesKey memo above.
  // The alerts view watches its rules' entities instead of config.entities
  // (which stays empty for it) — a firing alert should pop within the 2s
  // lane, not wait out the refresh interval.
  // Joined into one string so a poll that changes no ids does not resubscribe.
  const fastIdsKey = React.useMemo(() => {
    const ids = config.view === 'alerts'
      ? config.alerts.map((a) => a.entityId)
      // Batteries can wait for the full poll; a leak cannot.
      : config.view === 'home-status'
        ? (states ?? []).filter((s) => (watchKind(s) ?? 'battery') !== 'battery').map((s) => s.entity_id)
      : autoFill
        ? [...visibleStates, ...summary.filter(isLiveSummary)].map((s) => s.entity_id)
        : config.entities;
    return Array.from(new Set(ids)).filter(isPublishableEntityId).join(',');
  }, [config.view, config.alerts, config.entities, autoFill, visibleStates, summary, states]);
  React.useEffect(() => {
    if (!config.fastUpdates || !config.haUrl) return;
    if (!fastIdsKey) return;
    const ids = fastIdsKey.split(',');
    return subscribeFastPoll(config.haUrl, ids, (updates) => {
      if (!isMountedRef.current) return;
      applyStates((prev) => {
        if (!prev) return prev;
        // The hub notifies every subscriber of every changed ref on the
        // loop; attribute refs (StateProvider demand) carry attribute
        // values, so only plain state refs may merge into card state.
        const fresh = new Map(
          updates.filter((u) => !u.ref.includes(':')).map((u) => [u.ref, u.value]),
        );
        let changed = false;
        const next = prev.map((s) => {
          const value = fresh.get(s.entity_id);
          if (value === undefined || value === s.state) return s;
          changed = true;
          // The state-only lane doesn't carry last_changed; stamp the merge
          // time as an upper bound on the real transition. Cards' relative
          // times read truer, and alert acks recorded against this stamp
          // stay valid when the full poll brings the (earlier) real value.
          return { ...s, state: value, last_changed: new Date().toISOString() };
        });
        return changed ? next : prev;
      });
    });
  }, [config.fastUpdates, config.haUrl, fastIdsKey, applyStates]);

  // Area fetch — only when a view groups by area or picks its own entities
  // and so has to leave out the hidden ones.
  React.useEffect(() => {
    if (!config.haUrl || !HOME_VIEWS.has(config.view)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      let next = HOME_REFRESH_MS;
      try {
        const h = await fetchHome(config.haUrl);
        if (cancelled) return;
        setHomeFailed(false); setHome(h); setCachedHome(config.haUrl, h, HOME_TTL_MS);
      } catch (e) {
        if (cancelled) return;
        // Home Assistant may only be restarting, so ask again soon.
        next = HOME_RETRY_MS;
        setHomeFailed(true);
        // Non-fatal — RoomView falls back to "Other" grouping. Log so an
        // admin debugging a missing-areas bug can see why instead of
        // staring at silently-empty groups.
        window.__HS_SDK__?.emit({
          type: 'log', level: 'warn',
          message: `HA areas fetch failed: ${e instanceof Error ? e.message : 'unknown'}`,
        });
      }
      timer = setTimeout(load, next);
    };
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [config.haUrl, config.view]);

  // Sparkline history — one batched call for every eligible entity, shared
  // across modules via the display cache, never on the fast lane. The 60s
  // re-check mostly probes the cache; a real refetch happens only when the
  // 15-minute TTL lapses (and the quantized window keeps the URL stable so
  // the host proxy's GET cache dedupes across displays too).
  const historyEnabled = historyEnabledFor(config.view, config.showHistory);
  const historyIdsKey = React.useMemo(() => {
    if (!historyEnabled) return '';
    // The hero views draw exactly one entity. Asking for a day of history
    // for every other sensor the module has selected is twenty series
    // fetched and nineteen discarded, every fifteen minutes, on a Pi.
    if (config.view === 'power' || config.view === 'entity-card') {
      const hero = config.view === 'power'
        ? pickPowerEntity(visibleStates)
        : visibleStates[0] ?? null;
      return hero && isHistoryEligible(hero) ? hero.entity_id : '';
    }
    return visibleStates
      .filter(isHistoryEligible)
      .map((s) => s.entity_id)
      .sort()
      .join(',');
  }, [historyEnabled, config.view, visibleStates]);
  const [history, setHistory] = React.useState<Record<string, HistorySeries> | null>(null);
  React.useEffect(() => {
    if (!config.haUrl || !historyIdsKey) { setHistory(null); return; }
    let cancelled = false;
    let inflight = false;
    async function load() {
      if (inflight || cancelled) return;
      const cached = getCachedHistory(config.haUrl, historyIdsKey);
      if (cached) { setHistory(cached); return; }
      inflight = true;
      try {
        const h = await fetchHistory(config.haUrl, historyIdsKey.split(','));
        if (!cancelled) {
          setHistory(h);
          setCachedHistory(config.haUrl, historyIdsKey, h, HISTORY_TTL_MS);
        }
      } catch (e) {
        // Non-fatal: cards simply render without sparklines until a later
        // pass succeeds. Log for the admin debugging a missing-history bug.
        if (!cancelled) {
          window.__HS_SDK__?.emit({
            type: 'log', level: 'warn',
            message: `HA history fetch failed: ${e instanceof Error ? e.message : 'unknown'}`,
          });
        }
      } finally {
        inflight = false;
      }
    }
    load();
    const id = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(id); };
  }, [config.haUrl, historyIdsKey]);
  // NOTE: this component no longer publishes to the shared-state bus. The
  // headless StateProvider (manifest `exports.stateProvider`, mounted once
  // by the host) is the sole publisher, fed the demand-driven key set — the
  // whole visible-instance publish path, its cross-instance clear
  // arbitration, and the `backgroundProvider` setup it required are gone.

  // One fresh /api/states fetch (proxy cache bypassed) shortly after a
  // service call whose response did not include the target entity. HA's
  // response lists only states already committed when the call returned —
  // async integrations commit a beat later, and a command the device rounds
  // to a no-op returns [] outright. Either way there is no optimistic patch,
  // and without this the UI waits out refreshInterval (stretched further by
  // the shared proxy cache) to show what the device actually did. One timer
  // covers a burst of commands; reconcileStates keeps the merge safe if the
  // snapshot races a newer optimistic patch.
  const verifyTimer = React.useRef<number | null>(null);
  const scheduleVerify = React.useCallback(() => {
    if (verifyTimer.current != null) return;
    verifyTimer.current = window.setTimeout(async () => {
      verifyTimer.current = null;
      try {
        const next = await fetchStates(config.haUrl, 0);
        if (!isMountedRef.current) return;
        const fast = config.fastUpdates ? getFastPollValues(config.haUrl) : null;
        const merged = reconcileStates(statesRef.current, next, fast);
        applyStates(merged);
        setCachedStates(config.haUrl, merged, refreshMs);
      } catch {
        // The regular poll remains the correctness fallback.
      }
    }, VERIFY_DELAY_MS);
  }, [config.haUrl, config.fastUpdates, refreshMs, applyStates]);
  // A pending verify belongs to its connection; drop it when the URL changes
  // (and on unmount) so a late snapshot from the old server can't merge in.
  React.useEffect(() => () => {
    if (verifyTimer.current != null) {
      clearTimeout(verifyTimer.current);
      verifyTimer.current = null;
    }
  }, [config.haUrl]);

  // Service caller with optimistic cache-patch. Views pass this down to
  // cards; cards invoke it on tap. Disabled when showControls is off.
  // Per-entity monotonic tokens make the merge last-action-wins: two quick
  // slider releases can resolve out of order, and without the token the
  // earlier response would overwrite the later command's value until the
  // next full poll (the fast lane never repairs attributes).
  const commandSeq = React.useRef(new Map<string, number>());
  const runCommand = React.useCallback(async (
    ids: string[], domain: string, service: string, data: Record<string, unknown> = {},
  ) => {
    const sent = new Map(ids.map((id) => [id, (commandSeq.current.get(id) ?? 0) + 1]));
    for (const [id, seq] of sent) commandSeq.current.set(id, seq);
    try {
      const response = await invokeService(config.haUrl, domain, service, {
        entity_id: ids.length === 1 ? ids[0] : ids, ...data,
      });
      if (!isMountedRef.current) return;
      const isStale = (id: string) => sent.has(id) && commandSeq.current.get(id) !== sent.get(id);
      if (ids.every(isStale)) return;
      const updated = response.filter((u) => !isStale(u.entity_id));
      if (updated.length > 0) {
        patchCachedStates(config.haUrl, updated);
        // Apply directly to local state too — patchCachedStates silently
        // drops the patch when the cache entry has expired (TTL = refresh
        // interval), which would swallow the optimistic UI flip until the
        // next poll. Merging into `states` here keeps the tap responsive.
        applyStates((prev) => {
          if (!prev) return prev;
          const byId = new Map(prev.map((s) => [s.entity_id, s]));
          for (const u of updated) byId.set(u.entity_id, u);
          return Array.from(byId.values());
        });
      }
      const answered = new Set(response.map((u) => u.entity_id));
      if (!ids.every((id) => answered.has(id))) scheduleVerify();
    } catch (e) {
      if (!isMountedRef.current) return;
      window.__HS_SDK__?.emit({ type: 'log', level: 'warn',
        message: `HA ${domain}.${service} failed: ${e instanceof Error ? e.message : 'unknown'}` });
    }
  }, [config.haUrl, applyStates, scheduleVerify]);

  const onCommand = React.useCallback((
    state: HAStateObject, service: string, data?: Record<string, unknown>,
  ) => runCommand([state.entity_id], state.entity_id.split('.')[0], service, data), [runCommand]);

  // One call for all of them, so a room goes dark at once instead of bulb by
  // bulb.
  const onLightsOff = React.useCallback((lights: HAStateObject[]) => {
    if (lights.length > 0) void runCommand(lights.map((s) => s.entity_id), 'light', 'turn_off');
  }, [runCommand]);

  // Buttons view — invoke a configured row's service. Rejections propagate
  // to the tile (it owns the "Didn't work" flash); the log line is for the
  // admin debugging a button that never works.
  const onInvokeButton = React.useCallback(async (row: HAButtonRow) => {
    try {
      const updated = await invokeService(
        config.haUrl, row.domain, row.service, buildServicePayload(row));
      if (!isMountedRef.current) return;
      // Changed states flow into the shared cache so entity views on the
      // same display flip instantly.
      if (updated.length > 0) patchCachedStates(config.haUrl, updated);
    } catch (e) {
      window.__HS_SDK__?.emit({ type: 'log', level: 'warn',
        message: `HA button ${row.domain}.${row.service} failed: ${e instanceof Error ? e.message : 'unknown'}` });
      throw e;
    }
  }, [config.haUrl]);

  // Long-press detail sheet. Track the entity id (not the state object) so
  // the open sheet always renders the freshest state from the poll/fast-lane
  // merges — sliders and the power button reflect live changes.
  const [detailId, setDetailId] = React.useState<string | null>(null);
  const onOpenDetail = React.useCallback(
    (s: HAStateObject) => setDetailId(s.entity_id), []);
  const closeDetail = React.useCallback(() => setDetailId(null), []);
  const detailState = detailId != null && config.showControls
    ? states?.find((s) => s.entity_id === detailId) ?? null
    : null;

  // Look rules and the built-in state tones both recolor entities wherever
  // they render; with neither in play the resolver is undefined and views
  // skip the lookup entirely.
  const lookFor = React.useMemo(
    () => makeLookResolver(config.lookRules, config.autoTones),
    [config.lookRules, config.autoTones],
  );

  return (
    <HaIconsContext.Provider value={config.haIcons}>
      <RootFrame style={style} chromeless={config.view === 'alerts'}>
        {/* The alerts view is invisible while idle — chrome would betray it. */}
        {config.showHeader && config.view !== 'alerts' && (
          <Header config={config} error={error}
            loaded={states != null || config.view === 'buttons'} />
        )}
        {renderBody({ config, visibleStates, summary, home, homeFailed, rawStates: states, error, onCommand, onLightsOff, onOpenDetail, onInvokeButton, history, historyEnabled, lookFor })}
        {detailState && (
          <DetailSheet state={detailState} onCommand={onCommand} onClose={closeDetail} />
        )}
      </RootFrame>
    </HaIconsContext.Provider>
  );
}

// Re-export so the host loader can pick up the config section and state
// provider under their named exports (matching "exports.configSection" /
// "exports.stateProvider" in manifest.json), plus the conventional named
// exports read directly off the IIFE (no manifest entries):
// deriveProvidedKeys feeds the editor's static key picker, searchStateKeys
// powers its friendly condition-builder search.
export { ConfigSection };
export { StateProvider } from './StateProvider';
export { deriveProvidedKeys } from './shared-state';
export { searchStateKeys } from './search';

// ── Helpers ────────────────────────────────────────────────────────────────

const HOME_TTL_MS = 60_000;
const HOME_REFRESH_MS = 10 * 60_000;
const HOME_RETRY_MS = 30_000;

/** Views that need the area registry or the hidden list. */
const HOME_VIEWS: ReadonlySet<HAView> = new Set<HAView>(['room', 'dashboard', 'home-status']);

/** Post-command verify delay — long enough for HA's async integrations to
 *  commit the resulting state change, short enough to feel immediate. */
const VERIFY_DELAY_MS = 1_100;

const VALID_VIEWS: ReadonlySet<HAView> = new Set<HAView>(ALL_VIEWS);

function normalizeConfig(raw: Record<string, unknown>): HAPluginConfig {
  const rawView = raw.view;
  const view: HAView = typeof rawView === 'string' && VALID_VIEWS.has(rawView as HAView)
    ? (rawView as HAView)
    : 'card-grid';
  const rawRefresh = typeof raw.refreshInterval === 'number' ? raw.refreshInterval : 30;
  const rawColumns = typeof raw.columns === 'number' ? raw.columns : 2;
  return {
    view,
    // The plugin-level setting is the ONLY connection source (modules carry
    // no connection config). Injected here — the single normalization choke
    // point — so the settings-sourced URL flows to every haUrl consumer
    // (fast-poll hub keys, display cache keys, camera URLs) without a second
    // connection-identity concept.
    haUrl: settingsHaUrl(),
    entities: Array.isArray(raw.entities) ? (raw.entities as string[]) : [],
    area: (raw.area as string | null | undefined) ?? null,
    // Clamp centrally so every consumer (polling loop, cameras view, preview
    // pane) gets the same range. Floor at 5 s to prevent a DoS loop; cap at
    // 1 h to match the upstream proxy's cacheTtl ceiling.
    refreshInterval: Math.max(5, Math.min(3600, rawRefresh)),
    showHeader: headerShown(view, raw.showHeader),
    showNames: raw.showNames !== false,
    showRowDividers: raw.showRowDividers !== false,
    showStatusDots: raw.showStatusDots !== false,
    columns: Math.max(1, Math.min(4, rawColumns)),
    showControls: raw.showControls !== false,
    compactMode: raw.compactMode === true,
    fastUpdates: raw.fastUpdates !== false,
    showHistory: raw.showHistory === true,
    buttons: normalizeButtons(raw.buttons),
    alerts: normalizeAlerts(raw.alerts),
    lookRules: normalizeLookRules(raw.lookRules),
    autoTones: raw.autoTones !== false,
    haIcons: raw.haIcons !== false,
    heroColumn: raw.heroColumn === true,
    roomTiles: raw.roomTiles === true,
    statusOpenings: raw.statusOpenings !== false,
    statusBatteries: raw.statusBatteries !== false,
    statusProblems: raw.statusProblems !== false,
    statusIgnore: Array.isArray(raw.statusIgnore)
      ? raw.statusIgnore.filter((id): id is string => typeof id === 'string') : [],
  };
}

function RootFrame({ style, chromeless, children }: {
  style: ModuleStyle;
  /** Alerts view: suppress the module surface (background, blur) so the
   *  module is truly invisible while idle — the tiles paint their own
   *  scrims. The host style's background would otherwise leave a dark
   *  rounded rectangle sitting over the photo screen. */
  chromeless?: boolean;
  children: React.ReactNode;
}) {
  const blur = chromeless ? 0 : style.backdropBlur ?? 0;
  const hasBlur = blur > 0;
  const borderWidth = chromeless ? 0 : style.borderWidth ?? 0;
  const shadowSize = chromeless ? 0 : style.shadowSize ?? 0;
  // With blur on, the opacity has to live in the background's alpha channel
  // instead of on the element: an opaque background covers the blurred
  // backdrop completely and Chrome then renders no visible blur at all. Same
  // workaround the host's ModuleWrapper applies to every built-in module.
  // Null when the background color can't be read at all, in which case the
  // element carries the opacity as it always did — a setting that quietly
  // does nothing is worse than a slightly weaker blur.
  const bakedBackground = hasBlur
    ? colorWithAlpha(style.backgroundColor, style.opacity)
    : null;

  return (
    // Everything below takes its sizes from useScale() and its colors from
    // useTheme(); these two providers are the only places the host's Text
    // size and Text color enter the display tree. See scale.tsx / theme.tsx.
    <ScaleProvider fontSize={style.fontSize}>
      <ThemeProvider textColor={style.textColor}>
        <div style={{
          width: '100%', height: '100%', overflow: 'hidden',
          display: 'flex', flexDirection: 'column',
          // Anchors the absolutely-positioned detail-sheet overlay.
          position: 'relative',
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          color: style.textColor,
          backgroundColor: chromeless
            ? 'transparent'
            : bakedBackground ?? style.backgroundColor,
          opacity: bakedBackground ? undefined : style.opacity,
          borderRadius: style.borderRadius,
          padding: style.padding,
          border: borderWidth > 0
            ? `${borderWidth}px solid ${style.borderColor ?? 'rgba(255, 255, 255, 0.15)'}`
            : undefined,
          boxShadow: moduleShadow(shadowSize),
          backdropFilter: hasBlur ? `blur(${blur}px)` : undefined,
          WebkitBackdropFilter: hasBlur ? `blur(${blur}px)` : undefined,
          boxSizing: 'border-box',
        }}>
          {children}
        </div>
      </ThemeProvider>
    </ScaleProvider>
  );
}

/** The host's module shadow, matched to what `buildModuleShadow` gives every
 *  built-in: a hairline top highlight, a cast shadow, and a faint ambient
 *  ring. Reimplemented rather than imported — plugins can't reach into the
 *  host's modules. */
function moduleShadow(size: number): string | undefined {
  if (size <= 0) return undefined;
  const offset = Math.round(size / 2);
  const ambient = Math.round(size / 2);
  return `inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 ${offset}px ${size}px rgba(0, 0, 0, 0.8), 0 0 ${ambient}px rgba(255, 255, 255, 0.04)`;
}

/** Bake an alpha into a color, so a module with backdrop blur can carry its
 *  opacity in the background rather than on the element. Mirrors the host's
 *  `colorWithAlpha`, plus `resolveColor` so the named and modern-syntax
 *  colors the host's picker accepts get baked too. Null when the color can't
 *  be read at all, so the caller can fall back to element opacity. */
function colorWithAlpha(color: string, alpha: number): string | null {
  if (alpha >= 1) return color;
  const resolved = resolveColor(color);
  const rgb = resolved ? parseColor(resolved) : null;
  if (!resolved || !rgb) return null;
  // A background that is already translucent keeps its own alpha, scaled —
  // the plugin's default is rgba(0, 0, 0, 0.35) and must not jump to opaque.
  // Read off the resolved form, since that is where `#rrggbbaa` and
  // `rgb(... / 50%)` turn into an alpha we can see.
  const existing = /^rgba\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+[\s,/]+([\d.]+)\s*\)$/i.exec(resolved.trim());
  const base = existing ? Number(existing[1]) : 1;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${base * alpha})`;
}

function Header({ config, error, loaded }: { config: HAPluginConfig; error: string | null; loaded: boolean }) {
  const u = useScale();
  const t = useTheme();
  const idle = t.fg(0.3);
  const dotColor = error ? t.danger : loaded ? t.ok : idle;
  const title = labelForView(config.view);
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      padding: `${u(14)}px ${u(16)}px ${u(6)}px`, fontSize: u(10),
      letterSpacing: '0.14em',
      color: t.fg(0.45), textTransform: 'uppercase',
      flexShrink: 0,
    }}>
      <span>{title}</span>
      <span title={error ?? tr('status.connected', 'Connected')} style={{
        width: u(6), height: u(6), borderRadius: 99, background: dotColor,
        boxShadow: dotColor !== idle ? `0 0 ${u(6)}px ${dotColor}` : undefined,
      }} />
    </div>
  );
}

function labelForView(v: HAPluginConfig['view']): string {
  switch (v) {
    case 'entity-card': case 'entity-row': return tr('view.entity', 'Entity');
    case 'card-grid': return tr('view.home', 'Home Assistant');
    case 'status-board': return tr('view.statusBoard', 'Status Board');
    case 'room': return tr('view.byArea', 'By Area');
    case 'climate': return tr('view.climate', 'Climate');
    case 'media': return tr('view.nowPlaying', 'Now Playing');
    case 'cameras': return tr('view.cameras', 'Cameras');
    case 'buttons': return tr('view.buttons', 'Buttons');
    case 'alerts': return tr('view.alerts', 'Alerts');
    case 'home-status': return tr('view.homeStatus', 'Home status');
    case 'batteries': return tr('view.batteries', 'Batteries');
    case 'power': return tr('view.power', 'Power');
    case 'dashboard': return tr('view.dashboard', 'Dashboard');
    case 'energy-flow': return tr('view.energyFlow', 'Energy');
    case 'timeline': return tr('view.timeline', 'Today at home');
    default: {
      // A new HAView that isn't handled here is a compile-time error.
      const _exhaustive: never = v;
      void _exhaustive;
      return tr('view.home', 'Home Assistant');
    }
  }
}

function renderBody(args: {
  config: HAPluginConfig;
  visibleStates: HAStateObject[];
  summary: HAStateObject[];
  home: HAHome | null;
  homeFailed: boolean;
  rawStates: HAStateObject[] | null;
  error: string | null;
  onCommand: (state: HAStateObject, service: string, data?: Record<string, unknown>) => void;
  onLightsOff: (lights: HAStateObject[]) => void;
  onOpenDetail: (state: HAStateObject) => void;
  onInvokeButton: (row: HAButtonRow) => Promise<void>;
  history: Record<string, HistorySeries> | null;
  historyEnabled: boolean;
  lookFor?: (s: HAStateObject) => ResolvedLook | undefined;
}) {
  const { config, visibleStates, summary, home, homeFailed, rawStates, error, onCommand, onLightsOff, onOpenDetail, onInvokeButton, history, historyEnabled, lookFor } = args;

  if (!config.haUrl) {
    // Alerts stay invisible even unconfigured — a setup hint painted over a
    // photo screen would defeat the whole "nothing rendered" contract. The
    // editor preview is where an unconfigured alerts module explains itself.
    if (config.view === 'alerts') return null;
    return <EmptyState message={tr('empty.connect', "Connect Home Assistant in this widget's settings to get started.")} />;
  }
  // Buttons need no entity states — skip the loading/empty gates below.
  if (config.view === 'buttons') {
    if (config.buttons.length === 0) {
      return <EmptyState message={tr('empty.addButtons', "Add some buttons in this widget's settings to get started.")} />;
    }
    return (
      <ButtonsView config={config}
        onInvoke={config.showControls ? onInvokeButton : undefined} />
    );
  }
  // Alerts render nothing while connecting, erroring, or idle — the view
  // owns the whole "invisible until a rule fires" contract.
  if (config.view === 'alerts') {
    return <AlertsView config={config} states={rawStates} />;
  }
  if (rawStates == null && error) {
    return <EmptyState message={tr('status.cantReach', "Couldn't reach Home Assistant: {error}", { error })} />;
  }
  if (rawStates == null) {
    return <EmptyState message={tr('status.connecting', 'Connecting…')} />;
  }
  // Without the hidden list yet, home status would flash up things the family
  // hid. If the list cannot be had at all, it goes ahead without it.
  if (config.view === 'home-status' && home == null && !homeFailed) {
    return <EmptyState message={tr('status.connecting', 'Connecting…')} />;
  }
  // Batteries and home status find their own entities, so an empty entity
  // list is their normal state, not a setup gap.
  if (visibleStates.length === 0
    && config.view !== 'cameras' && config.view !== 'batteries'
    && config.view !== 'home-status') {
    if (config.view === 'dashboard' && config.entities.length === 0) {
      // Automatic fill is waiting on the area registry, or the house has no
      // areas to fill from.
      return home == null
        ? <EmptyState message={tr('status.connecting', 'Connecting…')} />
        : <EmptyState message={tr('empty.noAreas', 'Home Assistant has no areas with entities in them yet. Give your devices rooms, or pick entities in the module config.')} />;
    }
    return <EmptyState message={tr('empty.pickEntities', 'No entities selected yet. Pick some in the module config.')} />;
  }

  const viewProps = {
    states: visibleStates,
    allStates: rawStates ?? undefined,
    config,
    summary,
    areas: home?.areas,
    hidden: home?.hidden,
    stale: error != null,
    onCommand: config.showControls ? onCommand : undefined,
    onLightsOff: config.showControls ? onLightsOff : undefined,
    onOpenDetail: config.showControls ? onOpenDetail : undefined,
    history: historyEnabled ? history ?? undefined : undefined,
    lookFor,
  };
  switch (config.view) {
    case 'card-grid': return <CardGridView {...viewProps} />;
    case 'status-board': return <StatusBoardView {...viewProps} />;
    case 'room': return <RoomView {...viewProps} />;
    case 'entity-card': return <EntityCardView {...viewProps} />;
    case 'entity-row': return <EntityRowView {...viewProps} />;
    case 'climate': return <ClimateView {...viewProps} />;
    case 'media': return <MediaView {...viewProps} />;
    case 'cameras': return <CameraView {...viewProps} />;
    case 'home-status': return <HomeStatusView {...viewProps} />;
    case 'batteries': return <BatteriesView {...viewProps} />;
    case 'power': return <PowerView {...viewProps} />;
    case 'dashboard': return <DashboardView {...viewProps} />;
    case 'energy-flow': return <EnergyFlowView {...viewProps} />;
    case 'timeline': return <TimelineView {...viewProps} />;
    default: return <CardGridView {...viewProps} />;
  }
}
