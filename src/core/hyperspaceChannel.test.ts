import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dispatchHyperspaceRescueMission,
  formatHyperspaceTransmissionsForAiContext,
  ingestRealHyperspaceReply,
  ingestRealHyperspaceTransmission,
  sendHyperspaceDialogueReply,
  syncHyperspaceFromRealMcp,
} from './hyperspaceChannel.ts';
import { setLocalFleetLockdown } from './localFleetLockdown.ts';
import { createInitialVmState } from './vmEngine.ts';

describe('Global Hyperspace Transmissions Channel (Real Data Only · SSH+MCP @ orbital_station)', () => {
  it('starts with ZERO fake transmissions and explicitly tells AI not to fabricate signals', () => {
    const state = createInitialVmState('2026-12-07T14:00:00.000Z');
    assert.ok(state.hyperspace);
    assert.equal(state.hyperspace.stationOrigin, 'orbital_station');
    assert.equal(state.hyperspace.transmissions.length, 0);
    assert.equal(state.hyperspace.totalReceived, 0);

    const aiCtx = formatHyperspaceTransmissionsForAiContext(state);
    assert.ok(aiCtx.includes('BRAK odebranych realnych transmisji'));
    assert.ok(!aiCtx.includes('SSV-ORION-9'));
  });

  it('refuses to fabricate transmissions, replies, or rescue confirmations when no real MCP endpoint is configured', async () => {
    const state = createInitialVmState('2026-12-07T14:00:00.000Z');
    const scanRes = await syncHyperspaceFromRealMcp(state, {});
    assert.equal(scanRes.ok, false);
    assert.equal(scanRes.state.hyperspace.transmissions.length, 0);

    const ingested = ingestRealHyperspaceTransmission(
      state,
      {
        id: 'real-tx-1',
        callsign: 'REAL-UNIT-01',
        senderName: 'Stacja Testowa',
        originSector: 'Orbita LEO',
        priority: 'open',
        title: 'Test realnego odbioru',
        message: 'Pakiet testowy z zewnętrznego mostka.',
      },
      '2026-12-07T14:01:00.000Z'
    );
    assert.equal(ingested.ok, true);
    if (!ingested.ok) return;

    const replyWithoutMcp = await sendHyperspaceDialogueReply(
      ingested.state,
      'real-tx-1',
      'Odpowiedź testowa',
      {}
    );
    assert.equal(replyWithoutMcp.ok, false);

    const rescueWithoutMcp = await dispatchHyperspaceRescueMission(
      ingested.state,
      'real-tx-1',
      undefined,
      {}
    );
    assert.equal(rescueWithoutMcp.ok, false);
  });

  it('ingests real transmissions and replies from a live MCP JSON-RPC 2.0 server and exposes them to AI', async () => {
    const state = createInitialVmState('2026-12-07T14:00:00.000Z');

    const mockMcpFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        params?: { name?: string };
      };
      const tool = body.params?.name;
      if (tool === 'mcp.orbital.hyperspace.scan') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: '1',
            result: {
              structuredContent: {
                transmissions: [
                  {
                    id: 'mcp-live-1',
                    callsign: 'NODE-REAL-7',
                    senderName: 'Operator Zdalny',
                    originSector: 'Sektor 7',
                    priority: 'distress',
                    title: 'Realny alert z serwera MCP',
                    message: 'Awaria przekaźnika w węźle 7.',
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (tool === 'mcp.orbital.hyperspace.tx') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: '2',
            result: {
              structuredContent: {
                delivered: true,
                remoteReply: {
                  senderLabel: 'Operator Zdalny (NODE-REAL-7)',
                  text: 'Potwierdzam odbiór wiadomości z orbital_station.',
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '3',
          result: {
            structuredContent: {
              missionId: 'mcp-rescue-99',
              assignedShipId: 'unit-r1',
              assignedShipName: 'Jednostka Ratunkowa R1',
              assignedCallsign: 'RESCUE-R1',
              etaMinutes: 12,
              note: 'Potwierdzono dyspozycję z realnego MCP.',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const mcpConfig = {
      mcpUrl: 'https://orbital-mcp.example.com/mcp',
      fetchImpl: mockMcpFetch,
    };

    const scanned = await syncHyperspaceFromRealMcp(state, mcpConfig, '2026-12-07T14:02:00.000Z');
    assert.equal(scanned.ok, true);
    if (!scanned.ok) return;
    assert.equal(scanned.added.length, 1);
    assert.equal(scanned.state.hyperspace.transmissions[0].callsign, 'NODE-REAL-7');

    const replied = await sendHyperspaceDialogueReply(
      scanned.state,
      'mcp-live-1',
      'Przyjęto, sprawdzamy telemetrię.',
      { ...mcpConfig, nowIso: '2026-12-07T14:03:00.000Z' }
    );
    assert.equal(replied.ok, true);
    if (!replied.ok) return;
    assert.equal(replied.remoteEntry?.text, 'Potwierdzam odbiór wiadomości z orbital_station.');

    const pushedReply = ingestRealHyperspaceReply(
      replied.state,
      'mcp-live-1',
      { senderLabel: 'Operator Zdalny (NODE-REAL-7)', text: 'Dodatkowy raport.' },
      '2026-12-07T14:03:30.000Z'
    );
    assert.equal(pushedReply.ok, true);
    if (!pushedReply.ok) return;

    const rescued = await dispatchHyperspaceRescueMission(
      pushedReply.state,
      'mcp-live-1',
      undefined,
      { ...mcpConfig, nowIso: '2026-12-07T14:04:00.000Z' }
    );
    assert.equal(rescued.ok, true);
    if (!rescued.ok) return;
    assert.equal(rescued.mission.missionId, 'mcp-rescue-99');

    const aiCtx = formatHyperspaceTransmissionsForAiContext(rescued.state);
    assert.ok(aiCtx.includes('NODE-REAL-7'));
    assert.ok(aiCtx.includes('Jednostka Ratunkowa R1'));

    // Air-Gap blocks external hyperspace operations
    const locked = setLocalFleetLockdown(rescued.state, true).state;
    const blockedScan = await syncHyperspaceFromRealMcp(locked, mcpConfig);
    assert.equal(blockedScan.ok, false);
  });
});
