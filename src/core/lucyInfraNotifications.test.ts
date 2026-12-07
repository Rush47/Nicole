import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createInitialLucyNotificationsState,
  formatLucyNotificationsForAiContext,
  ingestLucyInfraNotification,
  pollLucyFlagshipInfrastructure,
  updateLucyNotificationsConfig,
} from './lucyInfraNotifications.ts';
import { createInitialVmState } from './vmEngine.ts';

describe('Lucy_01 Flagship Infrastructure SSH+MCP Notification Engine (Real Data Only)', () => {
  it('starts with ZERO fake alerts and reports unconfigured status honestly to AI', () => {
    const state = createInitialVmState('2026-12-07T10:00:00.000Z');
    assert.ok(state.lucyNotifications);
    assert.equal(state.lucyNotifications.items.length, 0);
    assert.equal(state.lucyNotifications.totalReceived, 0);

    const aiContext = formatLucyNotificationsForAiContext(state);
    assert.ok(aiContext.includes('BRAK odebranych realnych powiadomień'));
  });

  it('ingests real push notifications and posts a visible AI card to chat', () => {
    const state = createInitialVmState('2026-12-07T10:00:00.000Z');
    const prevChatLen = state.chatMessages.length;

    const res = ingestLucyInfraNotification(
      state,
      {
        subsystem: 'vllm_cluster',
        severity: 'warn',
        title: 'Wysokie użycie pamięci GPU na węźle Lucy_01',
        summary: 'Realny alert z monitoringu agenta SSH+MCP.',
        metricsSnapshot: 'VRAM 91% · temp 74 C',
      },
      '2026-12-07T10:05:00.000Z'
    );

    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.notification.flagship, 'Lucy_01');
    assert.equal(res.state.chatMessages.length, prevChatLen + 1);

    const posted = res.state.chatMessages[res.state.chatMessages.length - 1];
    assert.equal(posted.notificationMeta?.visibleToAi, true);
    assert.ok(formatLucyNotificationsForAiContext(res.state).includes('Wysokie użycie pamięci GPU'));
  });

  it('returns error without fake alerts when LUCY01_MCP_URL is not configured, and polls real MCP server when configured', async () => {
    const state = createInitialVmState('2026-12-07T10:00:00.000Z');
    const unconfigured = await pollLucyFlagshipInfrastructure(state, 'next', {});
    assert.equal(unconfigured.ok, false);
    assert.equal(unconfigured.added.length, 0);

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '1',
          result: {
            structuredContent: {
              notifications: [
                {
                  subsystem: 'double_vpn',
                  severity: 'info',
                  title: 'Tunel WireGuard zsynchronizowany',
                  summary: 'Realny pakiet statusu z LUCY01_MCP_URL.',
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const live = await pollLucyFlagshipInfrastructure(state, 'next', {
      mcpUrl: 'https://lucy01.example.com/mcp',
      fetchImpl: mockFetch,
    });
    assert.equal(live.ok, true);
    assert.equal(live.added.length, 1);

    const acked = updateLucyNotificationsConfig(live.state, { ackAll: true, autoPostToChat: false });
    assert.equal(acked.lucyNotifications.unreadCount, 0);
    assert.equal(acked.lucyNotifications.autoPostToChat, false);

    const standalone = createInitialLucyNotificationsState('2026-12-07T10:00:00.000Z');
    assert.equal(standalone.items.length, 0);
  });

  it('delivers live real telemetry notifications over connected Mitek_1 + Lucy_01 Binary Hyperspace SSH+MCP bridge', async () => {
    const { syncMitek1ManifestToState } = await import('./fleetSolarMap.ts');
    const { syncHyperspaceWithMitek1RealTelemetry } = await import('./hyperspaceChannel.ts');

    const base = createInitialVmState('2026-12-07T10:00:00.000Z');
    const withMitek = syncMitek1ManifestToState(
      base,
      {
        ship_name: 'Mitek_1',
        callsign: 'MITEK-1',
        engine: 'Orbital_VLLM_Ultra_Cognition',
        network: {
          ssh_target: 'root@mitek-1.binary-hyperspace.internal:2222',
          mcp_endpoint: 'ssh+mcp://mitek_1/orbital_vllm_ultra_cognition',
        },
      },
      '2026-12-07T10:01:00.000Z'
    );
    const connected = syncHyperspaceWithMitek1RealTelemetry(withMitek, '2026-12-07T10:01:00.000Z');

    const polled = await pollLucyFlagshipInfrastructure(connected, 'all', {
      nowIso: '2026-12-07T10:02:00.000Z',
    });
    assert.equal(polled.ok, true);
    assert.equal(polled.added.length, 5);
    assert.equal(polled.state.lucyNotifications.liveSourceConnected, true);
    const categories = new Set(polled.added.map((a) => a.reportCategory));
    assert.deepEqual(
      categories,
      new Set(['attack_defense', 'mission', 'research', 'transmission', 'critical_ops'])
    );
    assert.ok(polled.added.some((a) => a.title.includes('Orbital_VLLM_Ultra_Cognition')));
    assert.ok(
      polled.state.chatMessages.some((m) => m.notificationMeta?.notificationId === polled.added[0].id)
    );
  });
});
