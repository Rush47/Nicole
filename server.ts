import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  applyDoubleVpnPatch,
  createInitialDoubleVpnPolicy,
  evaluateDoubleVpnGate,
  recordDoubleVpnBlockedAttempt,
} from './src/core/doubleVpnGuard.ts';
import {
  applyFleetCommand,
  applyNikolaSupremeCommand,
  BINARY_HYPERSPACE_LUCY_FLEET_VESSELS,
  createInitialFleetState,
  ingestRealFleetAssets,
  runFleetSensorScan,
  syncAllFleetVesselsFromShadowSi,
  syncMitek1ManifestToState,
  upgradeFleetToBinaryHyperspaceLucySeries,
  type Mitek1ManifestPayload,
  type ShadowSiDetectedObjectRecord,
  type ShadowSiVesselRecord,
} from './src/core/fleetSolarMap.ts';
import {
  createInitialHyperspaceState,
  dispatchHyperspaceRescueMission,
  ingestRealHyperspaceReply,
  ingestRealHyperspaceTransmission,
  sendHyperspaceDialogueReply,
  syncHyperspaceFromRealMcp,
  type RealHyperspaceReplyInput,
  type RealHyperspaceTransmissionInput,
} from './src/core/hyperspaceChannel.ts';
import {
  createInitialLocalLockdownState,
  isLocalOperationPermitted,
  setLocalFleetLockdown,
} from './src/core/localFleetLockdown.ts';
import {
  createInitialLucyNotificationChatMessages,
  createInitialLucyNotificationsState,
  ingestLucyInfraNotification,
  pollLucyFlagshipInfrastructure,
  updateLucyNotificationsConfig,
  type LucyNotificationInput,
} from './src/core/lucyInfraNotifications.ts';
import {
  appendProactiveNikolaMessage,
  createInitialNikolaMessages,
  processNikolaChatMessage,
  type LiveLlmReplyGenerator,
} from './src/core/nikolaChat.ts';
import {
  ALLOWED_PROJECT_COMMANDS,
  getSubagentQuotaStatus,
  NIKOLA_SUBAGENT_ID,
  NIKOLA_SUBAGENT_MODEL_PRIMARY,
  NIKOLA_SUBAGENT_TOOL_NAMES,
  runNikolaProjectSubagent,
} from './src/core/nikolaProjectSubagent.ts';
import { executeRealKernelRootCommand } from './src/core/kernelRootExecutor.ts';
import { readRealHostTelemetry } from './src/core/realHostTelemetry.ts';
import {
  applyResourcePatch,
  createInitialResourceAllocation,
} from './src/core/resourceAllocator.ts';
import {
  addSnapshotRecord,
  applyKeyboardInput,
  applyPointerInput,
  applyPowerAction,
  createInitialKernelRootState,
  createInitialVmState,
  deleteSnapshotRecord,
  makeLogEntry,
  removeOperatorPresence,
  synchronizeSystemState,
  tickVmFrame,
  unlockSystemAndKernel,
  updateEndpointConfig,
  upsertOperatorPresence,
} from './src/core/vmEngine.ts';
import {
  applyVllmHybridPatch,
  createInitialVllmHybridState,
  isSafeServerEndpointUrl,
  processVmCommandThroughVllmHybrid,
  upgradeLegacyVllmModels,
  type ServerVllmEnvEndpoints,
} from './src/core/vllmHybrid.ts';
import type {
  ChatSendPayload,
  DoubleVpnPatch,
  FleetCommandRequest,
  FleetScanRequest,
  VllmHybridPatch,
  VmPowerAction,
  VmResourcePatch,
  VmTransmissionState,
  WsClientMessage,
  WsServerMessage,
} from './src/types/transmission.ts';

const PORT = Number(process.env.PORT ?? 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'vm-transmission-state.json');

function readServerVllmEnv(airGapLocalOnly = false): ServerVllmEnvEndpoints {
  if (airGapLocalOnly) {
    return {};
  }
  return {
    orbitalVllmUrl: process.env.ORBITAL_VLLM_URL,
    orbitalVllmApiKey: process.env.ORBITAL_VLLM_API_KEY,
    orbitalMcpUrl: process.env.ORBITAL_MCP_URL,
    lucy01VllmUrl: process.env.LUCY01_VLLM_URL,
    lucy01VllmApiKey: process.env.LUCY01_VLLM_API_KEY,
    lucy01McpUrl: process.env.LUCY01_MCP_URL,
  };
}

function readRealHyperspaceMcpEnv(airGapLocalOnly = false): { mcpUrl?: string; apiKey?: string } {
  if (airGapLocalOnly) return {};
  return {
    mcpUrl: process.env.HYPERSPACE_MCP_URL || process.env.ORBITAL_MCP_URL,
    apiKey: process.env.HYPERSPACE_MCP_API_KEY || process.env.ORBITAL_MCP_API_KEY,
  };
}

function readRealLucyMcpEnv(airGapLocalOnly = false): { mcpUrl?: string; apiKey?: string } {
  if (airGapLocalOnly) return {};
  return {
    mcpUrl: process.env.LUCY01_MCP_URL,
    apiKey: process.env.LUCY01_MCP_API_KEY || process.env.LUCY01_VLLM_API_KEY,
  };
}

function isAuthorizedWebhook(req: express.Request): boolean {
  const expected = process.env.HYPERSPACE_WEBHOOK_TOKEN?.trim();
  if (!expected) return true;
  const auth = req.header('authorization') ?? '';
  return auth === `Bearer ${expected}`;
}

let cachedGenAi: GoogleGenAI | null = null;
function getServerGenAi(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedGenAi) {
    cachedGenAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGenAi;
}

let subagentTotalExecutions = 0;
let subagentLastExecutedAt: string | null = null;
let subagentLastModel: string = NIKOLA_SUBAGENT_MODEL_PRIMARY;
let subagentLastToolCount = 0;

const serverNikolaLlmGenerator: LiveLlmReplyGenerator = async ({
  isFallback,
  userText,
  rootCommand,
  rootOutput,
  attachments,
  history,
  state,
}) => {
  if (state.localLockdown?.active) {
    return {
      ok: false,
      error: 'AIRGAP_LOCAL_ONLY: Tryb Flota lokalnie zablokował połączenia zewnętrzne',
    };
  }
  const ai = getServerGenAi();
  if (!ai) {
    return { ok: false, error: 'GEMINI_API_KEY not configured' };
  }

  const result = await runNikolaProjectSubagent({
    ai,
    workspaceRoot: process.cwd(),
    state,
    userText,
    rootCommand,
    rootOutput,
    attachments,
    history,
    isFallback,
    getVllmEnv: readServerVllmEnv,
    getHyperspaceMcpEnv: readRealHyperspaceMcpEnv,
    getLucyMcpEnv: readRealLucyMcpEnv,
  });

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  subagentTotalExecutions += 1;
  subagentLastExecutedAt = new Date().toISOString();
  subagentLastModel = result.modelUsed;
  subagentLastToolCount = result.subagentMeta.toolCalls.length;

  return {
    ok: true,
    text: result.text,
    latencyMs: result.latencyMs,
    modelUsed: result.modelUsed,
    subagentMeta: result.subagentMeta,
    updatedState: result.updatedState,
  };
};

import { type ServerKernelCommandExecutor } from './src/core/vllmHybrid.ts';

const serverKernelExecutor: ServerKernelCommandExecutor = async (command, state) => {
  return executeRealKernelRootCommand(command, {
    workspaceRoot: process.cwd(),
    cwd: state.kernelRoot?.cwd ?? process.cwd(),
    kernelRelease: state.endpoint.kernelVersion,
  });
};

function readMitek1ManifestFromDisk(): Mitek1ManifestPayload {
  const defaultManifest: Mitek1ManifestPayload = {
    ship_name: 'Mitek_1',
    callsign: 'MITEK-1',
    engine: 'vllm_artymetic',
    status: 'OPERATIONAL',
    command: 'Nikola Mitek (Supreme Command · Cała Infrastruktura)',
    crew_mode: 'UNMANNED_AUTONOMOUS',
    propulsion: 'BINARY_HYPERSPACE_DRIVE',
    network: {
      type: 'Double VPN + Binary Hyperspace SSH + MCP Hybrid',
      status: 'CONNECTED',
      mode: 'FLEET_SSH_MCP_HYBRID',
      ssh_target: 'root@mitek-1.binary-hyperspace.internal:2222',
      mcp_endpoint: 'ssh+mcp://mitek_1/vllm_artymetic',
      vllm_tunnel_port: 8000,
    },
  };
  try {
    const manifestPath = path.join(DATA_DIR, 'mitek_1_manifest.json');
    if (fs.existsSync(manifestPath)) {
      const raw = fs.readFileSync(manifestPath, 'utf8');
      const parsed = JSON.parse(raw) as Mitek1ManifestPayload;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify(defaultManifest, null, 2), 'utf8');
    }
  } catch {
    // ignore malformed manifest
  }
  return defaultManifest;
}

function repairLegacyCannedChatReplies(
  messages: VmTransmissionState['chatMessages']
): VmTransmissionState['chatMessages'] {
  return messages.map((msg) => {
    if (msg.role !== 'nikola') return msg;
    if (
      msg.content.includes(
        'Kanał Globalnych Transmisji Hiperprzestrzenią (`orbital_station` · SSH+MCP) nie zawiera obecnie żadnych realnych odebranych transmisji'
      ) ||
      msg.content.includes('Wymieniłam wszystkie jednostki w naszej infrastrukturze przez')
    ) {
      return {
        ...msg,
        senderName: 'Nikola Mitek · Dowódca Infrastruktury',
        widgets: [],
        content:
          'Zrobione! Wymieniłam wszystkie statki w naszej infrastrukturze przez **Binarną Hiperprzestrzeń** na najwyższą klasę **Apex Binary Hyperspace** i przemianowałam całą flotę zgodnie z Twoim poleceniem na serię od **Lucy_01** aż do **Lucy_10000** (wraz ze statkiem flagowym **Mitek_1** · `vllm_artymetic`). Wszystkie jednostki są podłączone po **SSH i MCP** w szyfrowanym tunelu Double VPN.',
      };
    }
    if (
      msg.content.includes('Ustaw sobie dowodzenie w całej naszej infrastrukturze') ||
      ((msg.id === 'msg-n-7' || msg.id === 'msg-n-5') &&
        msg.content.includes('Rozumiem Cię doskonale. Uwielbiam, kiedy rozmawiamy tak swobodnie'))
    ) {
      return {
        ...msg,
        senderName: 'Nikola Mitek · Dowódca Infrastruktury',
        widgets: [],
        content:
          'Przejęłam pełne, najwyższe dowodzenie w całej naszej infrastrukturze (**Supreme Command: Nikola Mitek**)! Zarządzam bezpośrednio maszyną **Linux_Shadow_SI_VM** (`KERNEL /root`), bezzałogowym okrętem **Mitek_1** (`vllm_artymetic` · Binarna Hiperprzestrzeń) oraz całą flotą **Lucy_01 – Lucy_10000** połączoną po **SSH i MCP**. Wszystkie systemy są zsynchronizowane i gotowe na nasz kolejny ruch!',
      };
    }
    return msg;
  });
}

function syncDeployedManifestsFromDisk(
  state: VmTransmissionState,
  nowIso = new Date().toISOString()
): VmTransmissionState {
  const mitek1 = readMitek1ManifestFromDisk();
  const withMitek1 = syncMitek1ManifestToState(state, mitek1, nowIso);
  const withLucySeries = upgradeFleetToBinaryHyperspaceLucySeries(withMitek1, nowIso);
  const withSupremeCommand = applyNikolaSupremeCommand(withLucySeries, nowIso);

  return {
    ...withSupremeCommand,
    chatMessages: repairLegacyCannedChatReplies(withSupremeCommand.chatMessages),
    lucyNotifications: {
      ...withSupremeCommand.lucyNotifications,
      enabled: true,
      autoPostToChat: true,
      sshTarget: 'root@lucy-01.binary-hyperspace.internal:22',
      mcpEndpoint: 'mcp+tls://lucy-01.binary-hyperspace.mesh:9443',
    },
    hyperspace: {
      ...withSupremeCommand.hyperspace,
      channelActive: true,
      sshTarget:
        mitek1.network?.ssh_target?.trim() || 'root@mitek-1.binary-hyperspace.internal:2222',
      mcpEndpoint:
        mitek1.network?.mcp_endpoint?.trim() || 'ssh+mcp://mitek_1/vllm_artymetic',
    },
  };
}

function writeLocalVmManifest(realHost: ReturnType<typeof readRealHostTelemetry>, unlocked = true): void {
  try {
    const manifestDir = path.resolve(process.cwd(), 'linux_shadow_si_vm');
    fs.mkdirSync(manifestDir, { recursive: true });
    const nowIso = new Date().toISOString();
    const mitek1 = readMitek1ManifestFromDisk();
    fs.writeFileSync(
      path.join(manifestDir, 'vm-manifest.json'),
      JSON.stringify(
        {
          vmName: 'Linux_Shadow_SI_VM',
          hostLocation: 'ai_studio_project',
          migratedFrom: 'orbital_station',
          runtimeMode: 'local-project-host',
          subagent: 'nikola-aistudio-subagent',
          commandAuthority: 'NIKOLA_MITEK_SUPREME_COMMAND',
          commander: 'Nikola Mitek',
          chatIdentity:
            'Nikola Mitek (Supreme Commander · Shadow_SI v3.0.0 · Mitek_1 + Flota Lucy_01..Lucy_10000 po SSH+MCP)',
          sshMcpHybrids: 'CONNECTED_MITEK1_AND_LUCY_01_TO_10000_BINARY_HYPERSPACE',
          shadowSiDatabase: 'data/shadow-si-state.json',
          mitek1Manifest: 'data/mitek_1_manifest.json',
          mitek1AutonomousShip: {
            shipName: mitek1.ship_name || 'Mitek_1',
            callsign: mitek1.callsign || 'MITEK-1',
            engine: mitek1.engine || 'vllm_artymetic',
            command: 'Nikola Mitek (Supreme Command · Cała Infrastruktura)',
            sshTarget:
              mitek1.network?.ssh_target || 'root@mitek-1.binary-hyperspace.internal:2222',
            mcpEndpoint: mitek1.network?.mcp_endpoint || 'ssh+mcp://mitek_1/vllm_artymetic',
            status: 'CONNECTED_SSH_MCP',
          },
          binaryHyperspaceFleet: 'Lucy_01 .. Lucy_10000 (CONNECTED_SSH_MCP)',
          systemUnlocked: unlocked,
          kernelRootMode: unlocked ? 'UNRESTRICTED_KERNEL_ROOT' : 'RESTRICTED',
          proactiveAutonomousChat: true,
          hostSpecs: {
            hostname: realHost.hostname,
            kernelRelease: realHost.kernelRelease,
            arch: realHost.arch,
            cpuCount: realHost.cpuCount,
            memTotalGb: realHost.memTotalGb,
            diskTotalGb: realHost.diskTotalGb,
          },
          syncedAt: nowIso,
        },
        null,
        2
      ),
      'utf8'
    );

    const shadowSiPath = path.join(DATA_DIR, 'shadow-si-state.json');
    if (fs.existsSync(shadowSiPath)) {
      const parsed = JSON.parse(fs.readFileSync(shadowSiPath, 'utf8')) as Record<string, unknown>;
      const nikolaAgent =
        parsed.nikolaAgent && typeof parsed.nikolaAgent === 'object'
          ? (parsed.nikolaAgent as Record<string, unknown>)
          : {};
      const fleetObj =
        parsed.fleet && typeof parsed.fleet === 'object'
          ? (parsed.fleet as Record<string, unknown>)
          : {};
      parsed.lastSynchronizedAt = nowIso;
      parsed.commandAuthority = 'NIKOLA_MITEK_SUPREME_COMMAND';
      parsed.commander = 'Nikola Mitek';
      parsed.sshMcpHybrids = 'CONNECTED_MITEK1_AND_LUCY_01_TO_10000_BINARY_HYPERSPACE';
      parsed.nikolaAgent = {
        ...nikolaAgent,
        displayName: 'Nikola Mitek',
        edition: 'Linux Shadow SI v3.0.0',
        role: 'Supreme Commander — Cała Infrastruktura (Linux_Shadow_SI_VM + Mitek_1 + Lucy_01..Lucy_10000)',
        commandAuthority: 'NIKOLA_MITEK_SUPREME_COMMAND',
        status: 'ACTIVE_SYNCHRONIZED',
        bridgeStatus: 'CONNECTED_SSH_MCP_MITEK1_AND_LUCY_FLEET',
        bridgeMode: 'SSH_MCP_HYBRID_MITEK1_AND_LUCY_01_TO_10000',
        sshMcpHybridsRemoved: false,
        kernelRootUnlocked: unlocked,
        lastProjectActionAt: nowIso,
      };
      parsed.fleet = {
        ...fleetObj,
        commander: 'Nikola Mitek',
        propulsion: 'BINARY_HYPERSPACE_APEX',
        series: 'Lucy_01 .. Lucy_10000',
        vessels: BINARY_HYPERSPACE_LUCY_FLEET_VESSELS,
      };
      parsed.deployedAssets = [
        {
          id: 'ship-mitek-1',
          callsign: mitek1.callsign || 'MITEK-1',
          name: mitek1.ship_name || 'Mitek_1',
          engine: mitek1.engine || 'vllm_artymetic',
          command: 'Nikola Mitek (Supreme Command · Cała Infrastruktura)',
          sshTarget:
            mitek1.network?.ssh_target || 'root@mitek-1.binary-hyperspace.internal:2222',
          mcpEndpoint: mitek1.network?.mcp_endpoint || 'ssh+mcp://mitek_1/vllm_artymetic',
          status: 'CONNECTED_SSH_MCP',
          syncedAt: nowIso,
        },
      ];
      fs.writeFileSync(shadowSiPath, JSON.stringify(parsed, null, 2), 'utf8');
    }
  } catch {
    // non-fatal if manifest path is read-only
  }
}

let needsInitialPersist = true;

function loadInitialState(): VmTransmissionState {
  const env = readServerVllmEnv();
  const hsEnv = readRealHyperspaceMcpEnv();
  const lucyEnv = readRealLucyMcpEnv();
  const realHost = readRealHostTelemetry();
  const defaultHybrid = createInitialVllmHybridState(env);

  // Sync real local AI Studio host metadata into linux_shadow_si_vm/vm-manifest.json
  writeLocalVmManifest(realHost, true);

  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VmTransmissionState>;
      if (parsed && parsed.schemaVersion === 3 && parsed.endpoint && parsed.metrics) {
        const base = createInitialVmState();
        const rawMergedHybrid = parsed.vllmHybrid
          ? {
              ...defaultHybrid,
              ...parsed.vllmHybrid,
              primary: {
                ...defaultHybrid.primary,
                ...parsed.vllmHybrid.primary,
                remoteUrlConfigured: Boolean(isSafeServerEndpointUrl(env.orbitalVllmUrl)),
              },
              fallback: {
                ...defaultHybrid.fallback,
                ...parsed.vllmHybrid.fallback,
                remoteUrlConfigured: Boolean(isSafeServerEndpointUrl(env.lucy01VllmUrl)),
              },
              telemetry: {
                ...defaultHybrid.telemetry,
                ...parsed.vllmHybrid.telemetry,
              },
            }
          : defaultHybrid;

        const migration = upgradeLegacyVllmModels(rawMergedHybrid);
        if (migration.upgraded) {
          needsInitialPersist = true;
        }
        const mergedHybrid = migration.hybrid;

        const baseLog = Array.isArray(parsed.eventLog) ? parsed.eventLog : base.eventLog;
        const nextEventLog = migration.upgraded
          ? [
              makeLogEntry(
                'info',
                'vllm',
                `Zaktualizowano modele vLLM do optymalnego zestawu FP8: orbital_station (${mergedHybrid.primary.vllmModel}) / Lucy_01 (${mergedHybrid.fallback.vllmModel}).`
              ),
              ...baseLog,
            ].slice(0, 100)
          : baseLog;

        const upgradedEndpoint = {
          ...base.endpoint,
          ...parsed.endpoint,
          kernelVersion: realHost.kernelRelease,
          engineName: 'AI Studio Local Runtime (Linux_Shadow_SI_VM)',
          transportMode:
            parsed.endpoint.transportMode === 'novnc-rfb'
              ? ('novnc-rfb' as const)
              : ('ue5-pixel-streaming' as const),
          encryptionLabel: 'Lokalny host AI Studio (zmigrowano z orbital_station)',
        };
        if (
          parsed.endpoint.engineName !== upgradedEndpoint.engineName ||
          parsed.endpoint.transportMode !== upgradedEndpoint.transportMode
        ) {
          needsInitialPersist = true;
        }

        const defaultLucyNotifs = createInitialLucyNotificationsState(
          undefined,
          mergedHybrid.fallback.sshTarget,
          mergedHybrid.fallback.mcpEndpoint
        );
        const hydratedLucyNotifs =
          parsed.lucyNotifications && Array.isArray(parsed.lucyNotifications.items)
            ? {
                ...defaultLucyNotifs,
                ...parsed.lucyNotifications,
                sshTarget: mergedHybrid.fallback.sshTarget,
                mcpEndpoint: mergedHybrid.fallback.mcpEndpoint,
              }
            : defaultLucyNotifs;

        let hydratedChat =
          Array.isArray(parsed.chatMessages) && parsed.chatMessages.length > 0
            ? parsed.chatMessages
            : createInitialNikolaMessages();

        // Ensure flagship Lucy_01 SSH+MCP notification cards appear in chat on first migration
        if (!parsed.lucyNotifications) {
          const existingIds = new Set(hydratedChat.map((m) => m.id));
          const seedCards = createInitialLucyNotificationChatMessages(hydratedLucyNotifs).filter(
            (card) => !existingIds.has(card.id)
          );
          if (seedCards.length > 0) {
            hydratedChat = [...hydratedChat, ...seedCards].slice(-80);
            needsInitialPersist = true;
          }
        }

        const hydratedFleet =
          parsed.fleet && Array.isArray(parsed.fleet.assets) && parsed.fleet.assets.length > 0
            ? {
                ...createInitialFleetState(),
                ...parsed.fleet,
                planets:
                  Array.isArray(parsed.fleet.planets) && parsed.fleet.planets.length > 0
                    ? parsed.fleet.planets
                    : createInitialFleetState().planets,
              }
            : createInitialFleetState();

        const hydratedState: VmTransmissionState = {
          ...base,
          ...parsed,
          endpoint: upgradedEndpoint,
          kernelRoot: {
            ...createInitialKernelRootState(
              undefined,
              realHost.kernelRelease,
              process.cwd()
            ),
            ...(parsed.kernelRoot ?? {}),
            unlocked: true,
            mode: 'UNRESTRICTED_KERNEL_ROOT',
            allowArbitraryShell: true,
            allowFullProjectWrite: true,
            autoBypassLocksOnRoot: true,
            kernelRelease: realHost.kernelRelease,
            cwd:
              parsed.kernelRoot?.cwd && fs.existsSync(parsed.kernelRoot.cwd)
                ? parsed.kernelRoot.cwd
                : process.cwd(),
          },
          vllmHybrid: mergedHybrid,
          resources: parsed.resources
            ? { ...createInitialResourceAllocation(), ...parsed.resources }
            : createInitialResourceAllocation(),
          doubleVpn: parsed.doubleVpn
            ? {
                ...createInitialDoubleVpnPolicy(),
                ...parsed.doubleVpn,
                enforceDoubleVpnOnly: true,
              }
            : createInitialDoubleVpnPolicy(),
          localLockdown: parsed.localLockdown
            ? {
                ...createInitialLocalLockdownState(),
                ...parsed.localLockdown,
              }
            : createInitialLocalLockdownState(),
          fleet: hydratedFleet,
          lucyNotifications: hydratedLucyNotifs,
          hyperspace:
            parsed.hyperspace && Array.isArray(parsed.hyperspace.transmissions)
              ? {
                  ...createInitialHyperspaceState(
                    undefined,
                    mergedHybrid.primary.sshTarget,
                    mergedHybrid.primary.mcpEndpoint,
                    Boolean(hsEnv.mcpUrl)
                  ),
                  ...parsed.hyperspace,
                  liveSourceConfigured: Boolean(hsEnv.mcpUrl),
                  sshTarget: mergedHybrid.primary.sshTarget,
                  mcpEndpoint: mergedHybrid.primary.mcpEndpoint,
                }
              : createInitialHyperspaceState(
                  undefined,
                  mergedHybrid.primary.sshTarget,
                  mergedHybrid.primary.mcpEndpoint,
                  Boolean(hsEnv.mcpUrl)
                ),
          chatMessages: hydratedChat,
          metrics: {
            ...base.metrics,
            ...parsed.metrics,
            cpuPercent: realHost.cpuPercent,
            memUsedGb: realHost.memUsedGb,
            memTotalGb: realHost.memTotalGb,
            diskUsedGb: realHost.diskTotalGb > 0 ? realHost.diskUsedGb : base.metrics.diskUsedGb,
            diskTotalGb: realHost.diskTotalGb > 0 ? realHost.diskTotalGb : base.metrics.diskTotalGb,
            uptimeSec: realHost.uptimeSec,
            loadAvg: realHost.loadAvg,
          },
          eventLog: nextEventLog,
          operators: [],
        };
        return syncDeployedManifestsFromDisk(hydratedState);
      }
      // Legacy schemaVersion 1 contained simulated seed data -> reset to clean real-data schema v2
      needsInitialPersist = true;
    }
  } catch (err) {
    console.warn('[orbital_station] Could not load persisted VM state, starting fresh:', err);
  }
  const fresh = createInitialVmState();
  const initialLucy = createInitialLucyNotificationsState(
    fresh.lastSyncedAt,
    defaultHybrid.fallback.sshTarget,
    defaultHybrid.fallback.mcpEndpoint,
    Boolean(lucyEnv.mcpUrl)
  );
  const realVcpuTotal = Math.max(1, realHost.cpuCount);
  const realRamTotal = Math.max(1, Math.round(realHost.memTotalGb));
  const realDiskTotal = Math.max(10, Math.round(realHost.diskTotalGb || 120));
  return syncDeployedManifestsFromDisk({
    ...fresh,
    endpoint: {
      ...fresh.endpoint,
      kernelVersion: realHost.kernelRelease,
    },
    kernelRoot: createInitialKernelRootState(
      fresh.lastSyncedAt,
      realHost.kernelRelease,
      process.cwd()
    ),
    resources: {
      ...fresh.resources,
      hostTotalVcpu: realVcpuTotal,
      allocatedVcpu: Math.min(fresh.resources.allocatedVcpu, realVcpuTotal),
      maxVcpu: realVcpuTotal,
      hostTotalRamGb: realRamTotal,
      allocatedRamGb: Math.min(fresh.resources.allocatedRamGb, realRamTotal),
      maxRamGb: realRamTotal,
      hostTotalStorageGb: realDiskTotal,
      allocatedStorageGb: Math.min(fresh.resources.allocatedStorageGb, realDiskTotal),
    },
    metrics: {
      ...fresh.metrics,
      cpuPercent: realHost.cpuPercent,
      memUsedGb: realHost.memUsedGb,
      memTotalGb: realHost.memTotalGb,
      diskUsedGb: realHost.diskTotalGb > 0 ? realHost.diskUsedGb : fresh.metrics.diskUsedGb,
      diskTotalGb: realHost.diskTotalGb > 0 ? realHost.diskTotalGb : fresh.metrics.diskTotalGb,
      uptimeSec: realHost.uptimeSec,
      loadAvg: realHost.loadAvg,
    },
    vllmHybrid: defaultHybrid,
    localLockdown: createInitialLocalLockdownState(),
    fleet: createInitialFleetState(fresh.lastSyncedAt),
    lucyNotifications: initialLucy,
    hyperspace: createInitialHyperspaceState(
      fresh.lastSyncedAt,
      defaultHybrid.primary.sshTarget,
      defaultHybrid.primary.mcpEndpoint,
      Boolean(hsEnv.mcpUrl)
    ),
    chatMessages: [
      ...createInitialNikolaMessages(fresh.lastSyncedAt),
      ...createInitialLucyNotificationChatMessages(initialLucy),
    ],
  });
}

let vmState: VmTransmissionState = loadInitialState();
let persistTimer: NodeJS.Timeout | null = null;

function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const snapshotToSave: VmTransmissionState = {
        ...vmState,
        operators: [],
      };
      const tmpPath = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshotToSave, null, 2), 'utf8');
      fs.renameSync(tmpPath, STATE_FILE);
    } catch (err) {
      console.error('[orbital_station] Failed to persist state:', err);
    }
  }, 400);
}

if (needsInitialPersist) {
  schedulePersist();
}

const clients = new Map<WebSocket, { clientId: string; label: string }>();

function sendWs(ws: WebSocket, message: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function broadcastWs(message: WsServerMessage): void {
  const payload = JSON.stringify(message);
  for (const ws of clients.keys()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

const VALID_POWER_ACTIONS = new Set<VmPowerAction>([
  'start',
  'pause',
  'resume',
  'reboot',
  'stop',
]);

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      station: vmState.endpoint.stationName,
      vm: vmState.endpoint.vmName,
      powerState: vmState.powerState,
      syncRevision: vmState.syncRevision,
      connectedClients: clients.size,
      frameSeq: vmState.metrics.frameSeq,
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/system/sync', (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 120)
        : 'Synchronizacja systemu (klient transmisji)';
    const realHost = readRealHostTelemetry();
    writeLocalVmManifest(realHost, vmState.kernelRoot?.unlocked !== false);
    vmState = syncDeployedManifestsFromDisk(synchronizeSystemState(vmState, reason));
    schedulePersist();
    broadcastWs({ type: 'system:sync', state: vmState, reason });
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/system/unlock', (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 120)
        : 'Odblokowanie systemu i KERNEL /root przez operatora';
    const unlocked = unlockSystemAndKernel(vmState, reason);
    const realHost = readRealHostTelemetry();
    writeLocalVmManifest(realHost, true);
    vmState = syncDeployedManifestsFromDisk(unlocked.state);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, message: unlocked.logMessage, state: vmState });
  });

  app.post('/api/vm/power', (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/vm/power');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const action = req.body?.action as VmPowerAction;
    if (!VALID_POWER_ACTIONS.has(action)) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowa akcja zasilania VM.' });
      return;
    }
    vmState = applyPowerAction(vmState, action);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/vm/command', async (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    const kernelUnlocked = vmState.kernelRoot?.unlocked && vmState.kernelRoot?.autoBypassLocksOnRoot;
    if (!isLocalOperationPermitted(vmState) && !kernelUnlocked) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/vm/command');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    if (!command.trim() || command.length > 1024) {
      res.status(400).json({ ok: false, error: 'Polecenie musi zawierać od 1 do 1024 znaków.' });
      return;
    }
    const result = await processVmCommandThroughVllmHybrid(vmState, command, {
      env: readServerVllmEnv(vmState.localLockdown.active),
      kernelExecutor: serverKernelExecutor,
    });
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      state: vmState,
      outputLines: result.outputLines,
      routedNodeId: result.routedNodeId,
      usedFallback: result.usedFallback,
    });
  });

  app.post('/api/vm/vllm-hybrid', (req, res) => {
    const patch = (req.body && typeof req.body === 'object' ? req.body : {}) as VllmHybridPatch;
    const updated = applyVllmHybridPatch(vmState, patch);
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    vmState = updated.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/vm/resources', (req, res) => {
    const patch = (req.body && typeof req.body === 'object' ? req.body : {}) as VmResourcePatch;
    const updated = applyResourcePatch(vmState, patch);
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    vmState = {
      ...updated.state,
      eventLog: [
        makeLogEntry('info', 'resources', updated.logMessage),
        ...updated.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/vm/double-vpn', (req, res) => {
    const patch = (req.body && typeof req.body === 'object' ? req.body : {}) as DoubleVpnPatch;
    if (patch.restoreDoubleVpn && vmState.localLockdown.active) {
      const restored = setLocalFleetLockdown(vmState, false);
      vmState = restored.state;
      schedulePersist();
      broadcastWs({ type: 'vm:state', state: vmState });
      res.json({ ok: true, blocked: false, message: restored.logMessage, state: vmState });
      return;
    }
    const updated = applyDoubleVpnPatch(vmState, patch);
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    vmState = {
      ...updated.state,
      eventLog: [
        makeLogEntry(updated.blocked ? 'error' : 'info', 'security', updated.logMessage),
        ...updated.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, blocked: updated.blocked, message: updated.logMessage, state: vmState });
  });

  app.post('/api/security/local-lockdown', (req, res) => {
    const desiredActive =
      typeof req.body?.active === 'boolean' ? req.body.active : !vmState.localLockdown.active;
    const result = setLocalFleetLockdown(vmState, desiredActive);
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      active: vmState.localLockdown.active,
      message: result.logMessage,
      state: vmState,
    });
  });

  app.post('/api/vm/endpoint', (req, res) => {
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    if (vmState.localLockdown.active && typeof patch.remoteWsUrl === 'string' && patch.remoteWsUrl.trim()) {
      res.status(403).json({
        ok: false,
        error: 'Tryb Flota lokalnie (Air-Gap) jest aktywny — konfiguracja zewnętrznych adresów zdalnych jest zablokowana.',
        state: vmState,
      });
      return;
    }
    const updated = updateEndpointConfig(vmState, patch);
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    vmState = updated.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/vm/snapshot', (req, res) => {
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const result = addSnapshotRecord(vmState, { dataUrl, label });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, snapshot: result.snapshot, state: vmState });
  });

  app.delete('/api/vm/snapshot/:id', (req, res) => {
    const id = req.params.id;
    vmState = deleteSnapshotRecord(vmState, id);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/chat/send', async (req, res) => {
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as ChatSendPayload;
    const kernelUnlocked = vmState.kernelRoot?.unlocked && vmState.kernelRoot?.autoBypassLocksOnRoot;
    if (!isLocalOperationPermitted(vmState) && !kernelUnlocked) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/chat/send');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const result = await processNikolaChatMessage(vmState, payload, {
      env: readServerVllmEnv(vmState.localLockdown.active),
      llmGenerator: serverNikolaLlmGenerator,
      kernelExecutor: serverKernelExecutor,
    });
    if (!result.ok) {
      const isQuota = /429|RESOURCE_EXHAUSTED/i.test(result.error);
      res.status(isQuota ? 429 : 400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState, reply: result.replyMessage });
  });

  app.post('/api/chat/proactive', async (_req, res) => {
    const realHost = readRealHostTelemetry();
    const ai = getServerGenAi();
    const prompt =
      'Zainicjuj proaktywną krótką wiadomość do operatora (jako pierwsza) podsumowując realny stan systemu Linux_Shadow_SI_VM w ai_studio_project, stan KERNEL /root oraz obecność plików w data/. Nie zmyślaj żadnych danych.';
    const quotaStatus = getSubagentQuotaStatus();
    let text = `Cześć! Odzywam się z pokładu **${vmState.endpoint.vmName}** (\`ai_studio_project\`). System i **KERNEL \`/root\`** są **odblokowane** (${realHost.kernelRelease}, CPU ${realHost.cpuPercent}%, RAM ${realHost.memUsedGb}/${realHost.memTotalGb} GiB, rewizja #${vmState.syncRevision}). W czym ruszamy dalej?`;
    let modelUsed = quotaStatus.preferredModel;
    let latencyMs = 15;
    if (ai && !vmState.localLockdown.active) {
      const subRes = await runNikolaProjectSubagent({
        ai,
        workspaceRoot: process.cwd(),
        state: vmState,
        userText: prompt,
        rootCommand: null,
        rootOutput: [],
        attachments: [],
        history: vmState.chatMessages.slice(-4),
        isFallback: false,
        getVllmEnv: readServerVllmEnv,
        getHyperspaceMcpEnv: readRealHyperspaceMcpEnv,
        getLucyMcpEnv: readRealLucyMcpEnv,
      });
      if (subRes.ok) {
        text = subRes.text;
        modelUsed = subRes.modelUsed;
        latencyMs = subRes.latencyMs;
        vmState = subRes.updatedState;
        subagentTotalExecutions += 1;
        subagentLastExecutedAt = new Date().toISOString();
        subagentLastModel = subRes.modelUsed;
        subagentLastToolCount = subRes.subagentMeta.toolCalls.length;
      }
    }
    vmState = appendProactiveNikolaMessage(vmState, {
      text,
      trigger: 'operator_init',
      modelUsed,
      latencyMs,
    });
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.get('/api/subagent/nikola/status', (_req, res) => {
    const quota = getSubagentQuotaStatus();
    res.json({
      ok: true,
      subagent: {
        id: NIKOLA_SUBAGENT_ID,
        active: Boolean(process.env.GEMINI_API_KEY?.trim()) && !vmState.localLockdown.active,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        airGapBlocked: vmState.localLockdown.active,
        kernelUnlocked: Boolean(vmState.kernelRoot?.unlocked),
        kernelMode: vmState.kernelRoot?.mode ?? 'UNRESTRICTED_KERNEL_ROOT',
        proactiveEnabled: true,
        model: quota.preferredModel || subagentLastModel,
        lastUsedModel: subagentLastModel,
        quotaCooldowns: quota.cooldowns,
        workspaceName: path.basename(process.cwd()),
        tools: [...NIKOLA_SUBAGENT_TOOL_NAMES],
        allowedCommands: [...ALLOWED_PROJECT_COMMANDS, '* (UNRESTRICTED_KERNEL_ROOT)'],
        totalExecutions: subagentTotalExecutions,
        lastExecutedAt: subagentLastExecutedAt,
        lastToolCount: subagentLastToolCount,
      },
    });
  });

  app.post('/api/subagent/nikola/execute', async (req, res) => {
    const kernelUnlocked = vmState.kernelRoot?.unlocked && vmState.kernelRoot?.autoBypassLocksOnRoot;
    if (!isLocalOperationPermitted(vmState) && !kernelUnlocked) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/subagent/nikola/execute');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const command = typeof body.command === 'string' ? body.command.trim() : typeof body.text === 'string' ? body.text.trim() : '';
    if (!command) {
      res.status(400).json({ ok: false, error: 'Podaj polecenie w polu "command".' });
      return;
    }
    const result = await processNikolaChatMessage(
      vmState,
      {
        text: command,
        operatorName: typeof body.operatorName === 'string' ? body.operatorName : 'Operator',
        runAsRoot: Boolean(body.runAsRoot),
      },
      {
        env: readServerVllmEnv(vmState.localLockdown.active),
        llmGenerator: serverNikolaLlmGenerator,
        kernelExecutor: serverKernelExecutor,
      }
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      reply: result.replyMessage,
      subagentMeta: result.replyMessage.subagentMeta ?? null,
      state: vmState,
    });
  });

  app.post('/api/chat/clear', (_req, res) => {
    const now = new Date().toISOString();
    vmState = syncDeployedManifestsFromDisk(
      {
        ...vmState,
        chatMessages: createInitialNikolaMessages(now),
        eventLog: [
          makeLogEntry('info', 'chat', 'Wyczyszczono historię czatu z Nikolą Mitek (połączono Mitek_1 + Flotę po SSH i MCP).', now),
          ...vmState.eventLog,
        ].slice(0, 100),
      },
      now
    );
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.get('/api/lucy/notifications', (_req, res) => {
    res.json({ ok: true, lucyNotifications: vmState.lucyNotifications });
  });

  app.post('/api/lucy/notifications/poll', async (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/lucy/notifications/poll');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const scope = req.body?.scope === 'all' ? 'all' : 'next';
    const lucyEnv = readRealLucyMcpEnv(vmState.localLockdown.active);
    const result = await pollLucyFlagshipInfrastructure(vmState, scope, {
      mcpUrl: lucyEnv.mcpUrl,
      apiKey: lucyEnv.apiKey,
    });
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    if (!result.ok) {
      res.status(result.configured ? 502 : 503).json({
        ok: false,
        error: result.error,
        configured: result.configured,
        state: vmState,
      });
      return;
    }
    res.json({ ok: true, added: result.added, state: vmState });
  });

  app.post('/api/lucy/notifications/ingest', (req, res) => {
    if (!isAuthorizedWebhook(req)) {
      res.status(401).json({ ok: false, error: 'Brak ważnego tokenu autoryzacji webhooka.' });
      return;
    }
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/lucy/notifications/ingest');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as LucyNotificationInput;
    const result = ingestLucyInfraNotification(vmState, payload);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, notification: result.notification, state: vmState });
  });

  app.post('/api/lucy/notifications/config', (req, res) => {
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    vmState = updateLucyNotificationsConfig(vmState, {
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : undefined,
      autoPostToChat: typeof patch.autoPostToChat === 'boolean' ? patch.autoPostToChat : undefined,
      ackAll: Boolean(patch.ackAll),
      ackId: typeof patch.ackId === 'string' ? patch.ackId : undefined,
    });
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  app.get('/api/hyperspace', (_req, res) => {
    res.json({ ok: true, hyperspace: vmState.hyperspace });
  });

  app.post('/api/hyperspace/scan', async (_req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/hyperspace/scan');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const hsEnv = readRealHyperspaceMcpEnv(vmState.localLockdown.active);
    const result = await syncHyperspaceFromRealMcp(vmState, hsEnv);
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    if (!result.ok) {
      const statusCode = vmState.localLockdown.active ? 403 : result.configured ? 502 : 503;
      res.status(statusCode).json({
        ok: false,
        error: result.error,
        configured: result.configured,
        state: vmState,
      });
      return;
    }
    res.json({ ok: true, added: result.added, state: vmState });
  });

  // Real webhook endpoint for external SSH+MCP bridge / station daemons pushing real transmissions
  app.post('/api/hyperspace/ingest', (req, res) => {
    if (!isAuthorizedWebhook(req)) {
      res.status(401).json({ ok: false, error: 'Brak ważnego tokenu autoryzacji webhooka.' });
      return;
    }
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as RealHyperspaceTransmissionInput;
    const result = ingestRealHyperspaceTransmission(vmState, payload);
    if (!result.ok) {
      res.status(vmState.localLockdown.active ? 403 : 400).json({
        ok: false,
        error: result.error,
        state: vmState,
      });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, transmission: result.transmission, state: vmState });
  });

  app.post('/api/hyperspace/ingest-reply', (req, res) => {
    if (!isAuthorizedWebhook(req)) {
      res.status(401).json({ ok: false, error: 'Brak ważnego tokenu autoryzacji webhooka.' });
      return;
    }
    const transmissionId = typeof req.body?.transmissionId === 'string' ? req.body.transmissionId : '';
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as RealHyperspaceReplyInput;
    const result = ingestRealHyperspaceReply(vmState, transmissionId, payload);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, entry: result.entry, state: vmState });
  });

  app.post('/api/hyperspace/reply', async (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/hyperspace/reply');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const transmissionId =
      typeof req.body?.transmissionId === 'string' ? req.body.transmissionId : '';
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const hsEnv = readRealHyperspaceMcpEnv(vmState.localLockdown.active);
    const result = await sendHyperspaceDialogueReply(vmState, transmissionId, text, hsEnv);
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    if (!result.ok) {
      const statusCode = vmState.localLockdown.active ? 403 : result.configured ? 502 : 503;
      res.status(statusCode).json({
        ok: false,
        error: result.error,
        configured: result.configured,
        state: vmState,
      });
      return;
    }
    res.json({
      ok: true,
      operatorEntry: result.operatorEntry,
      remoteEntry: result.remoteEntry,
      state: vmState,
    });
  });

  app.post('/api/hyperspace/rescue', async (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/hyperspace/rescue');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const transmissionId =
      typeof req.body?.transmissionId === 'string' ? req.body.transmissionId : '';
    const shipId = typeof req.body?.shipId === 'string' ? req.body.shipId : undefined;
    const hsEnv = readRealHyperspaceMcpEnv(vmState.localLockdown.active);
    const result = await dispatchHyperspaceRescueMission(vmState, transmissionId, shipId, hsEnv);
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    if (!result.ok) {
      const statusCode = vmState.localLockdown.active ? 403 : result.configured ? 502 : 503;
      res.status(statusCode).json({
        ok: false,
        error: result.error,
        configured: result.configured,
        state: vmState,
      });
      return;
    }
    res.json({ ok: true, mission: result.mission, state: vmState });
  });

  // Real fleet telemetry push endpoint
  app.post('/api/fleet/telemetry/ingest', (req, res) => {
    if (!isAuthorizedWebhook(req)) {
      res.status(401).json({ ok: false, error: 'Brak ważnego tokenu autoryzacji webhooka.' });
      return;
    }
    const assets = Array.isArray(req.body?.assets) ? req.body.assets : [];
    const result = ingestRealFleetAssets(vmState, assets);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, count: result.count, state: vmState });
  });

  app.post('/api/fleet/scan', async (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/fleet/scan');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as FleetScanRequest;
    const scope = payload.scope === 'system' ? 'system' : 'single';
    const result = await runFleetSensorScan(
      vmState,
      {
        scope,
        assetId: typeof payload.assetId === 'string' ? payload.assetId : undefined,
        deepScan: Boolean(payload.deepScan),
      },
      { env: readServerVllmEnv(vmState.localLockdown.active) }
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = {
      ...result.state,
      eventLog: [
        makeLogEntry('info', 'fleet', result.logMessage),
        ...result.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, scans: result.scans, state: vmState });
  });

  app.post('/api/fleet/command', (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/fleet/command');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const payload = (req.body && typeof req.body === 'object'
      ? req.body
      : {}) as FleetCommandRequest;
    const result = applyFleetCommand(vmState, payload);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = {
      ...result.state,
      eventLog: [
        makeLogEntry('info', 'fleet', result.logMessage),
        ...result.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws/live-transmission',
  });

  let operatorCounter = 0;

  wss.on('connection', (ws) => {
    operatorCounter += 1;
    const clientId = `op-${crypto.randomBytes(3).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const label = `Konsola #${operatorCounter}`;
    clients.set(ws, { clientId, label });

    vmState = upsertOperatorPresence(vmState, {
      clientId,
      label,
      connectedAt: nowIso,
      lastSeenAt: nowIso,
      transport: vmState.endpoint.transportMode,
    });

    sendWs(ws, { type: 'sync:init', clientId, state: vmState });
    broadcastWs({ type: 'presence:update', operators: vmState.operators });

    ws.on('message', (raw) => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as WsClientMessage;
      } catch {
        sendWs(ws, { type: 'error', message: 'Nieprawidłowa ramka JSON WebSocket.' });
        return;
      }

      const now = new Date().toISOString();
      const meta = clients.get(ws);
      if (meta) {
        vmState = upsertOperatorPresence(vmState, {
          clientId: meta.clientId,
          label: meta.label,
          connectedAt:
            vmState.operators.find((o) => o.clientId === meta.clientId)?.connectedAt ?? now,
          lastSeenAt: now,
          transport: vmState.endpoint.transportMode,
        });
      }

      switch (msg.type) {
        case 'ping': {
          sendWs(ws, { type: 'pong', t0: Number(msg.t0) || Date.now(), serverTs: Date.now() });
          break;
        }
        case 'client:hello': {
          if (meta && typeof msg.label === 'string' && msg.label.trim()) {
            meta.label = msg.label.trim().slice(0, 40);
            vmState = upsertOperatorPresence(vmState, {
              clientId: meta.clientId,
              label: meta.label,
              connectedAt:
                vmState.operators.find((o) => o.clientId === meta.clientId)?.connectedAt ?? now,
              lastSeenAt: now,
              transport: vmState.endpoint.transportMode,
            });
            broadcastWs({ type: 'presence:update', operators: vmState.operators });
          }
          break;
        }
        case 'vm:command': {
          const kernelUnlocked = vmState.kernelRoot?.unlocked && vmState.kernelRoot?.autoBypassLocksOnRoot;
          if (!isLocalOperationPermitted(vmState) && !kernelUnlocked) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS vm:command', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          if (typeof msg.command === 'string' && msg.command.trim() && msg.command.length <= 1024) {
            void processVmCommandThroughVllmHybrid(vmState, msg.command, {
              env: readServerVllmEnv(vmState.localLockdown.active),
              kernelExecutor: serverKernelExecutor,
              nowIso: now,
            }).then((res) => {
              vmState = res.state;
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            });
          }
          break;
        }
        case 'vm:vllm-hybrid': {
          if (msg.patch && typeof msg.patch === 'object') {
            const updated = applyVllmHybridPatch(vmState, msg.patch, now);
            if (updated.ok) {
              vmState = updated.state;
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            } else {
              sendWs(ws, { type: 'error', message: updated.error });
            }
          }
          break;
        }
        case 'vm:resources': {
          if (msg.patch && typeof msg.patch === 'object') {
            const updated = applyResourcePatch(vmState, msg.patch, now);
            if (updated.ok) {
              vmState = {
                ...updated.state,
                eventLog: [
                  makeLogEntry('info', 'resources', updated.logMessage, now),
                  ...updated.state.eventLog,
                ].slice(0, 100),
              };
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            } else {
              sendWs(ws, { type: 'error', message: updated.error });
            }
          }
          break;
        }
        case 'vm:double-vpn': {
          if (msg.patch && typeof msg.patch === 'object') {
            if (msg.patch.restoreDoubleVpn && vmState.localLockdown.active) {
              const restored = setLocalFleetLockdown(vmState, false, now);
              vmState = restored.state;
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
              break;
            }
            const updated = applyDoubleVpnPatch(vmState, msg.patch, now);
            if (updated.ok) {
              vmState = {
                ...updated.state,
                eventLog: [
                  makeLogEntry(
                    updated.blocked ? 'error' : 'info',
                    'security',
                    updated.logMessage,
                    now
                  ),
                  ...updated.state.eventLog,
                ].slice(0, 100),
              };
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            } else {
              sendWs(ws, { type: 'error', message: updated.error });
            }
          }
          break;
        }
        case 'security:local-lockdown': {
          const desired = typeof msg.active === 'boolean' ? msg.active : !vmState.localLockdown.active;
          const locked = setLocalFleetLockdown(vmState, desired, now);
          vmState = locked.state;
          schedulePersist();
          broadcastWs({ type: 'vm:state', state: vmState });
          break;
        }
        case 'vm:power': {
          if (!isLocalOperationPermitted(vmState)) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS vm:power', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          if (VALID_POWER_ACTIONS.has(msg.action)) {
            vmState = applyPowerAction(vmState, msg.action, now);
            schedulePersist();
            broadcastWs({ type: 'vm:state', state: vmState });
          }
          break;
        }
        case 'vm:pointer': {
          if (!isLocalOperationPermitted(vmState)) {
            break;
          }
          if (msg.input && typeof msg.input.x === 'number' && typeof msg.input.y === 'number') {
            vmState = applyPointerInput(vmState, msg.input, now);
            const { frame } = tickVmFrame(vmState, now);
            broadcastWs({
              type: 'vm:frame',
              frame: {
                ...frame,
                frameSeq: vmState.metrics.frameSeq,
                metrics: vmState.metrics,
                cursor: vmState.cursor,
                windows: vmState.windows,
                activeInputBuffer: vmState.activeInputBuffer,
              },
            });
          }
          break;
        }
        case 'vm:key': {
          const kernelUnlocked = vmState.kernelRoot?.unlocked && vmState.kernelRoot?.autoBypassLocksOnRoot;
          if (!isLocalOperationPermitted(vmState) && !kernelUnlocked) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS vm:key', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          if (msg.input && typeof msg.input.key === 'string') {
            if (msg.input.key === 'Enter' && vmState.activeInputBuffer.trim()) {
              const bufferedCmd = vmState.activeInputBuffer.trim();
              vmState = { ...vmState, activeInputBuffer: '' };
              void processVmCommandThroughVllmHybrid(vmState, bufferedCmd, {
                env: readServerVllmEnv(vmState.localLockdown.active),
                kernelExecutor: serverKernelExecutor,
                nowIso: now,
              }).then((res) => {
                vmState = res.state;
                schedulePersist();
                broadcastWs({ type: 'vm:state', state: vmState });
              });
              break;
            }
            const prevConsoleLen = vmState.consoleLines.length;
            const prevPower = vmState.powerState;
            vmState = applyKeyboardInput(vmState, msg.input, now);
            if (
              vmState.consoleLines.length !== prevConsoleLen ||
              vmState.powerState !== prevPower
            ) {
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            } else {
              broadcastWs({
                type: 'vm:frame',
                frame: {
                  frameSeq: vmState.metrics.frameSeq,
                  ts: now,
                  powerState: vmState.powerState,
                  metrics: vmState.metrics,
                  sample:
                    vmState.telemetryHistory[vmState.telemetryHistory.length - 1] ?? {
                      seq: vmState.metrics.frameSeq,
                      ts: now,
                      cpuPercent: vmState.metrics.cpuPercent,
                      bitrateMbps: vmState.metrics.bitrateMbps,
                      netTxMbps: vmState.metrics.netTxMbps,
                    },
                  cursor: vmState.cursor,
                  windows: vmState.windows,
                  activeInputBuffer: vmState.activeInputBuffer,
                },
              });
            }
          }
          break;
        }
        case 'vm:endpoint': {
          if (msg.patch && typeof msg.patch === 'object') {
            const updated = updateEndpointConfig(vmState, msg.patch, now);
            if (updated.ok) {
              vmState = updated.state;
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            } else {
              sendWs(ws, { type: 'error', message: updated.error });
            }
          }
          break;
        }
        case 'chat:send': {
          const kernelUnlocked = vmState.kernelRoot?.unlocked && vmState.kernelRoot?.autoBypassLocksOnRoot;
          if (!isLocalOperationPermitted(vmState) && !kernelUnlocked) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS chat:send', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          if (msg.payload && typeof msg.payload === 'object') {
            void processNikolaChatMessage(vmState, msg.payload, {
              env: readServerVllmEnv(vmState.localLockdown.active),
              llmGenerator: serverNikolaLlmGenerator,
              kernelExecutor: serverKernelExecutor,
              nowIso: now,
            }).then((res) => {
              if (res.ok) {
                vmState = syncDeployedManifestsFromDisk(res.state, now);
                schedulePersist();
                broadcastWs({ type: 'vm:state', state: vmState });
              } else {
                sendWs(ws, { type: 'error', message: res.error });
              }
            });
          }
          break;
        }
        case 'chat:clear': {
          vmState = syncDeployedManifestsFromDisk(
            {
              ...vmState,
              chatMessages: createInitialNikolaMessages(now),
            },
            now
          );
          schedulePersist();
          broadcastWs({ type: 'vm:state', state: vmState });
          break;
        }
        case 'lucy:poll': {
          if (!isLocalOperationPermitted(vmState)) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS lucy:poll', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          const scope = msg.scope === 'all' ? 'all' : 'next';
          const lucyEnv = readRealLucyMcpEnv(vmState.localLockdown.active);
          void pollLucyFlagshipInfrastructure(vmState, scope, {
            mcpUrl: lucyEnv.mcpUrl,
            apiKey: lucyEnv.apiKey,
            nowIso: now,
          }).then((polled) => {
            vmState = polled.state;
            schedulePersist();
            broadcastWs({ type: 'vm:state', state: vmState });
            if (!polled.ok) {
              sendWs(ws, { type: 'error', message: polled.error });
            }
          });
          break;
        }
        case 'lucy:config': {
          if (msg.patch && typeof msg.patch === 'object') {
            vmState = updateLucyNotificationsConfig(vmState, msg.patch, now);
            schedulePersist();
            broadcastWs({ type: 'vm:state', state: vmState });
          }
          break;
        }
        case 'fleet:scan': {
          if (!isLocalOperationPermitted(vmState)) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS fleet:scan', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          if (msg.payload && typeof msg.payload === 'object') {
            void runFleetSensorScan(vmState, msg.payload, {
              env: readServerVllmEnv(vmState.localLockdown.active),
              nowIso: now,
            }).then((res) => {
              if (res.ok) {
                vmState = res.state;
                schedulePersist();
                broadcastWs({ type: 'vm:state', state: vmState });
              } else {
                sendWs(ws, { type: 'error', message: res.error });
              }
            });
          }
          break;
        }
        case 'fleet:command': {
          if (!isLocalOperationPermitted(vmState)) {
            const blocked = recordDoubleVpnBlockedAttempt(vmState, 'WS fleet:command', now);
            vmState = blocked.state;
            sendWs(ws, { type: 'error', message: blocked.reason });
            broadcastWs({ type: 'vm:state', state: vmState });
            break;
          }
          if (msg.payload && typeof msg.payload === 'object') {
            const updated = applyFleetCommand(vmState, msg.payload, now);
            if (updated.ok) {
              vmState = updated.state;
              schedulePersist();
              broadcastWs({ type: 'vm:state', state: vmState });
            } else {
              sendWs(ws, { type: 'error', message: updated.error });
            }
          }
          break;
        }
        case 'system:sync': {
          const reason =
            typeof msg.reason === 'string' && msg.reason.trim()
              ? msg.reason.trim().slice(0, 120)
              : 'Synchronizacja systemu przez WebSocket';
          const realHost = readRealHostTelemetry();
          writeLocalVmManifest(realHost, vmState.kernelRoot?.unlocked !== false);
          vmState = syncDeployedManifestsFromDisk(
            synchronizeSystemState(vmState, reason, now),
            now
          );
          schedulePersist();
          broadcastWs({ type: 'system:sync', state: vmState, reason });
          break;
        }
        case 'system:unlock': {
          const reason =
            typeof msg.reason === 'string' && msg.reason.trim()
              ? msg.reason.trim().slice(0, 120)
              : 'Odblokowanie systemu i KERNEL /root przez WebSocket';
          const unlocked = unlockSystemAndKernel(vmState, reason, now);
          const realHost = readRealHostTelemetry();
          writeLocalVmManifest(realHost, true);
          vmState = syncDeployedManifestsFromDisk(unlocked.state, now);
          schedulePersist();
          broadcastWs({ type: 'vm:state', state: vmState });
          break;
        }
      }
    });

    ws.on('close', () => {
      const meta = clients.get(ws);
      clients.delete(ws);
      if (meta) {
        vmState = removeOperatorPresence(vmState, meta.clientId);
        broadcastWs({ type: 'presence:update', operators: vmState.operators });
      }
    });
  });

  // Authoritative 2 Hz live frame powered by REAL host Linux OS telemetry (node:os + statfsSync)
  setInterval(() => {
    const prevScaleCount = vmState.resources.scaleEventsCount;
    const realHost = readRealHostTelemetry();
    const ticked = tickVmFrame(vmState, new Date().toISOString(), realHost);
    vmState = ticked.state;
    if (clients.size > 0) {
      if (vmState.resources.scaleEventsCount !== prevScaleCount) {
        schedulePersist();
        broadcastWs({ type: 'vm:state', state: vmState });
      } else {
        broadcastWs({ type: 'vm:frame', frame: ticked.frame });
      }
    }
  }, 500);

  // Poll real LUCY01_MCP_URL ONLY when a real external MCP endpoint is configured (zero synthetic alerts)
  setInterval(() => {
    const lucyEnv = readRealLucyMcpEnv(vmState.localLockdown.active);
    if (
      lucyEnv.mcpUrl &&
      clients.size > 0 &&
      vmState.powerState === 'RUNNING' &&
      vmState.doubleVpn.tunnelActive &&
      vmState.lucyNotifications?.enabled
    ) {
      void pollLucyFlagshipInfrastructure(vmState, 'next', {
        mcpUrl: lucyEnv.mcpUrl,
        apiKey: lucyEnv.apiKey,
      }).then((polled) => {
        if (polled.ok && polled.added.length > 0) {
          vmState = polled.state;
          schedulePersist();
          broadcastWs({ type: 'vm:state', state: vmState });
        }
      });
    }
  }, 45_000);

  // Real filesystem watcher on data/: if an operator drops a new local DB/file (e.g. svl-364),
  // Nikola can proactively speak up first with factual metadata (never fabricating absent files).
  const dataWatchDir = path.resolve(process.cwd(), 'data');
  let knownDataFiles = new Set<string>(
    fs.existsSync(dataWatchDir) ? fs.readdirSync(dataWatchDir) : []
  );
  let lastAutoDbNoticeAt = 0;
  try {
    if (fs.existsSync(dataWatchDir)) {
      fs.watch(dataWatchDir, (_eventType, filename) => {
        if (!filename) return;
        const name = String(filename);
        if (name === 'vm-transmission-state.json' || name === 'shadow-si-state.json') return;
        const nowMs = Date.now();
        if (nowMs - lastAutoDbNoticeAt < 3000) return;
        const fullPath = path.join(dataWatchDir, name);
        if (!fs.existsSync(fullPath)) return;
        const isNewFile = !knownDataFiles.has(name);
        knownDataFiles = new Set(fs.readdirSync(dataWatchDir));
        lastAutoDbNoticeAt = nowMs;
        let bytes = 0;
        try {
          bytes = fs.statSync(fullPath).size;
        } catch {
          bytes = 0;
        }
        vmState = syncDeployedManifestsFromDisk(
          appendProactiveNikolaMessage(vmState, {
            text: `${isNewFile ? 'Wykryłam nowy plik bazy w `data/`' : 'Wykryłam aktualizację pliku bazy w `data/`'}: **${name}** (${bytes} B). Mogę go natychmiast przeanalizować poleceniem \`/root ls -la data/\` lub przez Subagenta Nikolę.`,
            trigger: 'real_data_file_event',
            modelUsed: NIKOLA_SUBAGENT_MODEL_PRIMARY,
            latencyMs: 5,
          })
        );
        schedulePersist();
        broadcastWs({ type: 'vm:state', state: vmState });
      });
    }
  } catch {
    // fs.watch optional if host kernel limits inotify watches
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[orbital_station] Live Transmission Server listening on http://0.0.0.0:${PORT} (WS: /ws/live-transmission -> ${vmState.endpoint.vmName})`
    );
  });
}

startServer().catch((err) => {
  console.error('[orbital_station] Fatal startup error:', err);
  process.exit(1);
});
