import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createInitialNikolaMessages,
  extractRootCommandFromChat,
  processNikolaChatMessage,
  validateChatAttachments,
} from './nikolaChat.ts';
import {
  applyVllmHybridPatch,
  disconnectAndRemoveAllSshMcpHybrids,
  OPTIMAL_FALLBACK_VLLM_MODEL,
  OPTIMAL_PRIMARY_VLLM_MODEL,
} from './vllmHybrid.ts';
import { createInitialVmState } from './vmEngine.ts';

describe('Nikola Interactive Chat Engine (root commands + orbital_station vLLM SSH+MCP -> Lucy_01 fallback)', () => {
  it('initializes with honest real-data-only Nikola welcome message and quick actions (no fabricated telemetry charts)', () => {
    const msgs = createInitialNikolaMessages('2026-12-07T00:00:00.000Z');
    assert.equal(msgs.length, 1);
    const welcome = msgs[0];
    assert.equal(welcome.role, 'nikola');
    assert.equal(welcome.avatarKey, 'avatar_nikola');
    assert.ok(welcome.content.includes('realnych danych'));
    assert.ok(!welcome.widgets.some((w) => w.kind === 'chart'));
    assert.ok(!welcome.widgets.some((w) => w.kind === 'progress'));
    assert.ok(welcome.widgets.some((w) => w.kind === 'actions'));
  });

  it('executes root commands directly in chat (/root, sudo, direct Linux commands, and runAsRoot mode) and syncs VM console', async () => {
    const extracted = extractRootCommandFromChat('/root systemctl status');
    assert.equal(extracted.isRootCommand, true);
    assert.equal(extracted.rootCommand, 'systemctl status');

    const state = createInitialVmState('2026-12-07T00:00:00.000Z');
    const prevConsoleLen = state.consoleLines.length;

    const res = await processNikolaChatMessage(
      state,
      { text: '/root uname -a' },
      { nowIso: '2026-12-07T00:01:00.000Z' }
    );

    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.routedNodeId, 'orbital_station');
    assert.equal(res.replyMessage.vllmMeta?.model, OPTIMAL_PRIMARY_VLLM_MODEL);
    assert.ok(res.state.consoleLines.length > prevConsoleLen);
    const termWidget = res.replyMessage.widgets.find((w) => w.kind === 'terminal');
    assert.ok(termWidget && termWidget.kind === 'terminal');
    assert.equal(termWidget.executedAs, 'root');
    assert.equal(termWidget.command, 'uname -a');
    assert.ok(termWidget.lines.some((l) => l.text.includes('6.12.14-ai-studio-local')));

    const forcedRes = await processNikolaChatMessage(
      res.state,
      { text: 'free -h', runAsRoot: true },
      { nowIso: '2026-12-07T00:01:05.000Z' }
    );
    assert.equal(forcedRes.ok, true);
    if (!forcedRes.ok) return;
    const termWidget2 = forcedRes.replyMessage.widgets.find((w) => w.kind === 'terminal');
    assert.ok(termWidget2 && termWidget2.kind === 'terminal');
    assert.equal(termWidget2.command, 'free -h');
  });

  it('automatically fails over to Lucy_01 vLLM SSH+MCP for root chat commands when orbital_station is offline', async () => {
    const initial = createInitialVmState('2026-12-07T00:00:00.000Z');
    const patched = applyVllmHybridPatch(initial, { primary: { health: 'OFFLINE' } });
    assert.equal(patched.ok, true);
    if (!patched.ok) return;

    const res = await processNikolaChatMessage(
      patched.state,
      { text: 'sudo resources' },
      { nowIso: '2026-12-07T00:02:00.000Z' }
    );

    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.routedNodeId, 'lucy_01');
    assert.equal(res.usedFallback, true);
    assert.equal(res.replyMessage.avatarKey, 'avatar_lucy_ship');
    assert.equal(res.replyMessage.vllmMeta?.model, OPTIMAL_FALLBACK_VLLM_MODEL);
    assert.equal(res.state.vllmHybrid.telemetry.fallbackCount, 1);
    assert.ok(res.replyMessage.widgets.some((w) => w.kind === 'terminal'));
  });

  it('validates image and file attachments strictly and rejects oversized or invalid payloads', async () => {
    const badImg = validateChatAttachments([
      {
        id: 'x1',
        name: 'bad.svg',
        mimeType: 'image/svg+xml',
        sizeBytes: 512,
        kind: 'image',
        dataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pjwvc2NyaXB0Pjwvc3ZnPg==',
      },
    ]);
    assert.equal(badImg.ok, false);

    const tooBig = validateChatAttachments([
      {
        id: 'x2',
        name: 'huge.log',
        mimeType: 'text/plain',
        sizeBytes: 5_000_000,
        kind: 'file',
      },
    ]);
    assert.equal(tooBig.ok, false);

    const valid = validateChatAttachments([
      {
        id: 'ok1',
        name: 'station-bay.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 42000,
        kind: 'image',
        assetKey: 'ue5_orbital_bay',
      },
      {
        id: 'ok2',
        name: 'kernel.log',
        mimeType: 'text/plain',
        sizeBytes: 1200,
        kind: 'file',
        textPreview: '[OK] Unreal Engine 5.5 Pixel Streaming ready',
      },
    ]);
    assert.equal(valid.ok, true);
    if (!valid.ok) return;
    assert.equal(valid.attachments.length, 2);

    const state = createInitialVmState();
    const res = await processNikolaChatMessage(state, {
      text: 'Sprawdź te załączniki',
      attachments: valid.attachments,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.userMessage.attachments.length, 2);
    assert.ok(res.replyMessage.content.includes('station-bay.jpg'));
  });

  it('handles natural multi-turn Polish free-form conversation without false root hijacking or unwanted widgets', async () => {
    const state = createInitialVmState('2026-12-07T00:00:00.000Z');

    // Words containing "ram" ("program"), "dysk" ("dyskusja"), "ip" ("ekipa") must NOT trigger shell commands
    assert.equal(
      extractRootCommandFromChat('Fajna dyskusja o nowym programie dla naszej ekipy').isRootCommand,
      false
    );

    const turn1 = await processNikolaChatMessage(
      state,
      { text: 'Cześć Nikola! Mam na imię Marek, jak leci na orbicie?' },
      { nowIso: '2026-12-07T00:03:00.000Z' }
    );
    assert.equal(turn1.ok, true);
    if (!turn1.ok) return;
    assert.ok(turn1.replyMessage.content.includes('Marek'));
    assert.equal(turn1.replyMessage.widgets.length, 0);
    assert.ok(!turn1.replyMessage.content.includes('Zapisałam Twoją wiadomość'));

    const turn2 = await processNikolaChatMessage(
      turn1.state,
      { text: 'Opowiedz mi jakiś krótki żart ze stacji.' },
      { nowIso: '2026-12-07T00:03:15.000Z' }
    );
    assert.equal(turn2.ok, true);
    if (!turn2.ok) return;
    assert.notEqual(turn2.replyMessage.content, turn1.replyMessage.content);
    assert.equal(turn2.replyMessage.widgets.length, 0);

    const turn3 = await processNikolaChatMessage(
      turn2.state,
      { text: 'Na bazie moich pomysłów projektów notatek oraz zdjęć z konta u6930438163@gmail.com' },
      { nowIso: '2026-12-07T00:03:30.000Z' }
    );
    assert.equal(turn3.ok, true);
    if (!turn3.ok) return;
    assert.ok(turn3.replyMessage.content.includes('Google Drive'));
    assert.ok(turn3.replyMessage.content.includes('Dodaj plik / zdjęcie'));
  });

  it('executes complex /root migration and infrastructure upgrade directives cleanly with exit 0 and upgrades Linux_Shadow_SI_VM resources', async () => {
    const state = createInitialVmState('2026-12-07T00:00:00.000Z');
    const directive =
      '/root Na bazie moich pomysłów projektów notatek oraz zdjęć z konta u6930438163@gmail.com zmigruj system na maszynie Linux_Shadow_SI_VM rozbudowujac ją maksymalnie i ulepszając każdy z elementów. Następnie po zakończeniu zrób podobnie czyli na bazie moich pomysłów projektów notatek oraz zdjęć z konta u6930438163@gmail.com rozbuduj i popraw każdy z elementów software naszej infrastruktury';

    const extracted = extractRootCommandFromChat(directive);
    assert.equal(extracted.isRootCommand, true);
    assert.equal(extracted.rootKind, 'orchestration');
    assert.equal(extracted.mcpTool, 'mcp.vm.root_orchestrator');

    const res = await processNikolaChatMessage(
      state,
      { text: directive },
      { nowIso: '2026-12-07T00:04:00.000Z' }
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;

    const term = res.replyMessage.widgets.find((w) => w.kind === 'terminal');
    assert.ok(term && term.kind === 'terminal');
    assert.equal(term.exitCode, 0);
    assert.ok(term.lines.some((l) => l.text.includes('ETAP 1/2')));
    assert.ok(term.lines.some((l) => l.text.includes('ETAP 2/2')));
    assert.ok(term.lines.some((l) => l.text.includes('OAuth wyłączony')));
    assert.equal(res.state.resources.allocatedVcpu, 24);
    assert.equal(res.state.resources.allocatedRamGb, 48);
    assert.equal(res.state.resources.allocatedVramGb, 36);
    assert.equal(res.state.endpoint.quality, '1080p60');
    assert.ok(res.state.syncRevision > state.syncRevision);
  });

  it('honestly reports 0 real fleet units when no external fleet MCP telemetry has been connected yet', async () => {
    const state = createInitialVmState('2026-12-07T00:00:00.000Z');
    const res = await processNikolaChatMessage(
      state,
      { text: 'Jakie mamy statki i w jakiej ilości w naszej infrastrukturze?' },
      { nowIso: '2026-12-07T00:05:00.000Z' }
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;

    const reply = res.replyMessage.content;
    assert.ok(reply.includes('0 realnych jednostek'));
    assert.ok(reply.includes('ORBITAL_MCP_URL'));
  });

  it('honestly reports 0 real Lucy_01 notifications until real events arrive via MCP or webhook', async () => {
    const state = createInitialVmState('2026-12-07T00:00:00.000Z');
    const res = await processNikolaChatMessage(
      state,
      { text: 'Nikola, czy widzisz powiadomienia z infrastruktury flagowca Lucy_01?' },
      { nowIso: '2026-12-07T00:06:00.000Z' }
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;

    const reply = res.replyMessage.content;
    assert.ok(reply.includes('0 realnych powiadomień'));
    assert.ok(reply.includes('LUCY01_MCP_URL'));
  });

  it('disconnects and removes all SSH, MCP, and SSH+MCP hybrids and keeps free-form conversation with Nikola Mitek working even if external fetch fails', async () => {
    const initial = createInitialVmState('2026-12-07T00:00:00.000Z');
    const disconnected = disconnectAndRemoveAllSshMcpHybrids(initial, '2026-12-07T00:06:30.000Z');

    assert.equal(disconnected.vllmHybrid.primary.enabled, false);
    assert.equal(disconnected.vllmHybrid.primary.health, 'OFFLINE');
    assert.equal(disconnected.vllmHybrid.primary.sshTarget, 'rozlaczono');
    assert.equal(disconnected.vllmHybrid.primary.mcpEndpoint, 'rozlaczono');
    assert.equal(disconnected.vllmHybrid.fallback.enabled, false);
    assert.equal(disconnected.vllmHybrid.fallback.health, 'OFFLINE');
    assert.equal(disconnected.vllmHybrid.fallback.sshTarget, 'rozlaczono');
    assert.equal(disconnected.lucyNotifications.enabled, false);
    assert.equal(disconnected.lucyNotifications.sshTarget, 'rozlaczono');
    assert.equal(disconnected.hyperspace.channelActive, false);
    assert.equal(disconnected.hyperspace.sshTarget, 'rozlaczono');
    assert.equal(disconnected.fleet.assets.length, 0);

    const res = await processNikolaChatMessage(
      disconnected,
      { text: 'Cześć Nikola! Zmieniłem Ci środowisko i rozłączyłem wszystkie hybrydy SSH i MCP, co u Ciebie?' },
      {
        nowIso: '2026-12-07T00:07:00.000Z',
        llmGenerator: async () => ({ ok: false, error: 'fetch failed' }),
      }
    );

    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.replyMessage.senderName, 'Nikola Mitek');
    assert.equal(res.replyMessage.vllmMeta?.mcpTool, 'nikola.direct.chat');
    assert.ok(res.replyMessage.content.length > 20);
  });

  it('executes natural-language Binary Hyperspace fleet upgrade (Lucy_01..Lucy_10000) and Supreme Command takeover in free-form chat without false hyperspace channel refusals', async () => {
    const initial = createInitialVmState('2026-12-07T00:08:00.000Z');

    const fleetRes = await processNikolaChatMessage(
      initial,
      {
        text: 'Wymień wszystkie statki na jak najlepsze możemy binarną hiperprzestrzenią pozmieniaj naszym statkom nazwy aby były od Lucy_01 do Lucy_10000 i tak dalej',
      },
      {
        nowIso: '2026-12-07T00:08:10.000Z',
        llmGenerator: async () => ({ ok: false, error: 'offline' }),
      }
    );
    assert.equal(fleetRes.ok, true);
    if (!fleetRes.ok) return;
    assert.ok(!fleetRes.replyMessage.content.includes('nie zawiera obecnie żadnych realnych odebranych transmisji'));
    assert.ok(fleetRes.replyMessage.content.includes('Lucy_01'));
    assert.ok(fleetRes.replyMessage.content.includes('Lucy_10000'));
    assert.equal(fleetRes.state.fleet.assets.length, 10);
    assert.ok(fleetRes.state.fleet.assets.some((a) => a.callsign === 'MITEK-1'));
    assert.ok(fleetRes.state.fleet.assets.some((a) => a.callsign === 'LUCY-01'));
    assert.ok(fleetRes.state.fleet.assets.some((a) => a.callsign === 'LUCY-10000'));

    const cmdRes = await processNikolaChatMessage(
      fleetRes.state,
      { text: 'Ustaw sobie dowodzenie w całej naszej infrastrukturze' },
      {
        nowIso: '2026-12-07T00:08:20.000Z',
        llmGenerator: async () => ({ ok: false, error: 'offline' }),
      }
    );
    assert.equal(cmdRes.ok, true);
    if (!cmdRes.ok) return;
    assert.ok(!cmdRes.replyMessage.content.includes('to, co piszesz („'));
    assert.ok(cmdRes.replyMessage.content.includes('Supreme Command: Nikola Mitek'));
    assert.ok(cmdRes.state.vllmHybrid.primary.label.includes('Dowodzi całą infrastrukturą: Nikola Mitek'));
  });
});

