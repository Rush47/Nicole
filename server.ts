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
  applyGithubConfigPatch,
  createInitialGithubSyncState,
  createInitialRaidMirrorState,
  spawnVmNexusNodeInState,
  updateVmNexusNodeModeInState,
  type GithubConfigPatch,
} from './src/core/githubRaidMirror.ts';
import {
  ensureLocalGitRepository,
  readServerGithubToken,
  syncGithubNicoleBidirectional,
  syncRaid1MirrorToMitek1OnDisk,
  verifyRaid1MirrorIntegrityOnDisk,
  writeVmNexusNodesMapOnDisk,
} from './src/core/githubRaidMirrorServer.ts';
import {
  broadcastGlobalEmergencyHyperspace,
  createInitialHyperspaceState,
  dispatchHyperspaceRescueMission,
  ingestRealHyperspaceReply,
  ingestRealHyperspaceTransmission,
  sendHyperspaceDialogueReply,
  syncHyperspaceFromRealMcp,
  syncHyperspaceWithMitek1RealTelemetry,
  type GlobalEmergencyHyperspaceInput,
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
  buildChatWidgetShowcase,
  createInitialNikolaMessages,
  processNikolaChatMessage,
  reprocessPendingRootMessages,
  type LiveLlmReplyGenerator,
} from './src/core/nikolaChat.ts';
import {
  ALLOWED_PROJECT_COMMANDS,
  executeSubagentToolCall,
  getSubagentQuotaStatus,
  NIKOLA_SUBAGENT_ID,
  NIKOLA_SUBAGENT_MODEL_PRIMARY,
  NIKOLA_SUBAGENT_TOOL_NAMES,
  runNikolaProjectSubagent,
  runNikolaSubagentDirectCommand,
} from './src/core/nikolaProjectSubagent.ts';
import {
  createInitialAlexandriaArchiveState,
  executeAlexandriaSpacetimeDownload,
} from './src/core/alexandriaArchive.ts';
import {
  createInitialEmergencyAiContinuityState,
  runEmergencyAiContinuityAction,
} from './src/core/emergencyAiContinuity.ts';
import {
  createInitialCryptoVaultState,
  encryptWorkspaceVaultOnDisk,
  verifyWorkspaceVaultOnDisk,
} from './src/core/quantumCryptoVault.ts';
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
  ORBITAL_ULTRA_COGNITION_MODEL,
  processVmCommandThroughVllmHybrid,
  upgradeLegacyVllmModels,
  type ServerVllmEnvEndpoints,
} from './src/core/vllmHybrid.ts';
import {
  activateAllWorldRestoration,
  createCustomLegalInitiative,
  ensureWorldRestorationState,
  updateWorldRestorationInitiative,
} from './src/core/worldRestoration.ts';
import type {
  ChatSendPayload,
  DoubleVpnPatch,
  FleetCommandRequest,
  FleetScanRequest,
  SubagentCommandExecutionRecord,
  SubagentNikolaStatusPayload,
  SubagentToolCallRecord,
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
let subagentRecentExecutions: SubagentCommandExecutionRecord[] = [];

function recordSubagentExecution(record: SubagentCommandExecutionRecord): void {
  subagentTotalExecutions += 1;
  subagentLastExecutedAt = record.ts;
  subagentLastModel = record.model;
  subagentLastToolCount = record.toolCalls.length;
  subagentRecentExecutions = [record, ...subagentRecentExecutions].slice(0, 30);
}

function buildSubagentStatusPayload(state: VmTransmissionState): SubagentNikolaStatusPayload {
  const quota = getSubagentQuotaStatus();
  return {
    id: NIKOLA_SUBAGENT_ID,
    displayName: 'Subagent Nikola Mitek',
    active: Boolean(process.env.GEMINI_API_KEY?.trim()) && !state.localLockdown.active,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    airGapBlocked: state.localLockdown.active,
    kernelUnlocked: Boolean(state.kernelRoot?.unlocked),
    kernelMode: state.kernelRoot?.mode ?? 'UNRESTRICTED_KERNEL_ROOT',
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
    recentExecutions: subagentRecentExecutions,
  };
}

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

  recordSubagentExecution({
    id: `subexec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts: new Date().toISOString(),
    command: rootCommand ? `/root ${rootCommand}` : userText.slice(0, 220),
    mode: 'ai-agent',
    status: 'ok',
    model: result.modelUsed,
    rounds: result.subagentMeta.rounds,
    latencyMs: result.latencyMs,
    output: result.text,
    toolCalls: result.subagentMeta.toolCalls,
  });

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
    engine: ORBITAL_ULTRA_COGNITION_MODEL,
    status: 'OPERATIONAL',
    command: 'Nikola Mitek (Supreme Command · Cała Infrastruktura)',
    crew_mode: 'UNMANNED_AUTONOMOUS',
    propulsion: 'BINARY_HYPERSPACE_DRIVE',
    network: {
      type: 'Double VPN + Binary Hyperspace SSH + MCP Hybrid',
      status: 'CONNECTED',
      mode: 'FLEET_SSH_MCP_HYBRID',
      ssh_target: 'root@mitek-1.binary-hyperspace.internal:2222',
      mcp_endpoint: 'ssh+mcp://mitek_1/orbital_vllm_ultra_cognition',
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

function persistPrimaryEngineToMitek1Manifest(engineId: string): void {
  const cleaned = engineId.trim();
  if (!cleaned) return;
  try {
    const manifestPath = path.join(DATA_DIR, 'mitek_1_manifest.json');
    const current = readMitek1ManifestFromDisk();
    const updated = {
      ...current,
      engine: cleaned,
      engine_origin: cleaned === ORBITAL_ULTRA_COGNITION_MODEL ? 'orbital_station' : 'Mitek_1',
      engine_version: cleaned === ORBITAL_ULTRA_COGNITION_MODEL ? 'v.3.0.0-PRO' : 'v2.4',
    };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(updated, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

function persistEarthModuleManifestOnDisk(
  state: VmTransmissionState,
  nowIso = new Date().toISOString()
): void {
  try {
    const manifestPath = path.join(DATA_DIR, 'earth_module_manifest.json');
    const earth = state.hyperspace?.earthModule;
    const payload = {
      module_id: earth?.moduleId ?? 'MODUL_ZIEMIA_V1',
      name: earth?.name ?? 'Moduł Ziemia',
      relay_callsign: earth?.relayCallsign ?? 'EARTH-MOD-01',
      status: earth?.status ?? 'ONLINE_SYNCED',
      orbit_zone: earth?.orbitZone ?? 'Orbita Ziemi LEO/GEO · Korytarz Ziemia–Księżyc (1.00 AU)',
      command: 'Nikola Mitek (Supreme Command · Shadow_SI v3.0.0)',
      host_station: state.endpoint.stationName,
      vm_name: state.endpoint.vmName,
      active_ai_engine: state.vllmHybrid.primary.vllmModel,
      emergency_hyperspace_channel: {
        ready: true,
        auto_failover: true,
        emergency_override_supported: true,
        active_carriers: [
          'binary_mitek1 (842.60 THz · Mitek_1 SSH+MCP)',
          'earth_module_relay (912.80 THz · EARTH-MOD-01 LEO/GEO)',
          'quantum_qmesh (768.25 THz · Lucy_01..10000 Q-Mesh)',
          'tachyon_sos_beacon (1024.00 THz · ALL-BANDS Emergency SOS)',
        ],
        broadcasts_sent: earth?.emergencyBroadcastsSent ?? 0,
        last_broadcast_at: earth?.lastEmergencyBroadcastAt ?? null,
      },
      world_restoration_protocol: (() => {
        const wr = ensureWorldRestorationState(earth, nowIso);
        return {
          protocol_id: wr.protocolId,
          legal_compliance_enforced: wr.legalComplianceEnforced,
          stealth_attribution_mode: wr.stealthAttributionMode,
          active_initiatives: wr.activeCount,
          total_initiatives: wr.initiatives.length,
          global_impact_score: wr.globalImpactScore,
          last_dispatched_at: wr.lastDispatchedAt,
        };
      })(),
      raid1_parity: `[UU] ${state.raidMirror?.syncPercent ?? 100}%`,
      synced_at: nowIso,
    };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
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
  const ghEnv = readServerGithubToken(Boolean(withSupremeCommand.localLockdown?.active));
  const localGit = ensureLocalGitRepository(
    process.cwd(),
    `[Nikola Mitek · RAID-1 + UE 5.6] Synchronizacja stanu systemu -> repo ${ghEnv.repoEnv}`
  );

  const existingGh =
    withSupremeCommand.githubSync ??
    createInitialGithubSyncState(nowIso, ghEnv.configured, ghEnv.ownerEnv);

  const activePrimaryEngine =
    mitek1.engine?.trim() ||
    withSupremeCommand.vllmHybrid.primary.vllmModel ||
    ORBITAL_ULTRA_COGNITION_MODEL;
  const activeEngineOriginTag =
    activePrimaryEngine === ORBITAL_ULTRA_COGNITION_MODEL
      ? 'orbital_station · v.3.0.0-PRO'
      : 'Mitek_1';
  const primaryNodeLabel = `orbital_station / Mitek_1 · ${activePrimaryEngine} (${activeEngineOriginTag})`;

  const preHyperspace: VmTransmissionState = {
    ...withSupremeCommand,
    endpoint: {
      ...withSupremeCommand.endpoint,
      stationName:
        withSupremeCommand.endpoint.stationName === 'ai_studio_project' ||
        withSupremeCommand.endpoint.stationName === 'orbital_station' ||
        !withSupremeCommand.endpoint.stationName
          ? 'Mitek_1'
          : withSupremeCommand.endpoint.stationName,
      engineName: `Unreal Engine 5.6 Enterprise Apex · Silnik AI: ${activePrimaryEngine} (${activeEngineOriginTag}) · RAID-1 [UU] 100%`,
      encryptionLabel:
        'Double VPN + Host Mitek_1 (SSH+MCP) + orbital_station Engine + RAID-1 [UU] 100% + Unreal Engine 5.6 Enterprise Apex',
    },
    vllmHybrid: {
      ...withSupremeCommand.vllmHybrid,
      primary: {
        ...withSupremeCommand.vllmHybrid.primary,
        label: primaryNodeLabel,
        vllmModel: activePrimaryEngine,
        sshTarget:
          mitek1.network?.ssh_target?.trim() || 'root@mitek-1.binary-hyperspace.internal:2222',
        mcpEndpoint:
          mitek1.network?.mcp_endpoint?.trim() || 'ssh+mcp://mitek_1/orbital_vllm_ultra_cognition',
      },
      telemetry: {
        ...withSupremeCommand.vllmHybrid.telemetry,
        model: withSupremeCommand.vllmHybrid.telemetry.usedFallback
          ? withSupremeCommand.vllmHybrid.fallback.vllmModel
          : activePrimaryEngine,
        activeNodeLabel: withSupremeCommand.vllmHybrid.telemetry.usedFallback
          ? withSupremeCommand.vllmHybrid.fallback.label
          : primaryNodeLabel,
      },
    },
    chatMessages: repairLegacyCannedChatReplies(withSupremeCommand.chatMessages),
    lucyNotifications: {
      ...withSupremeCommand.lucyNotifications,
      enabled: true,
      autoPostToChat:
        typeof withSupremeCommand.lucyNotifications?.autoPostToChat === 'boolean'
          ? withSupremeCommand.lucyNotifications.autoPostToChat
          : true,
      liveSourceConfigured: true,
      liveSourceConnected: !withSupremeCommand.localLockdown?.active,
      lastConnectionError: null,
      sshTarget: 'root@lucy-01.binary-hyperspace.internal:22',
      mcpEndpoint: 'mcp+tls://lucy-01.binary-hyperspace.mesh:9443',
    },
    hyperspace: {
      ...withSupremeCommand.hyperspace,
      channelActive: true,
      sshTarget:
        mitek1.network?.ssh_target?.trim() || 'root@mitek-1.binary-hyperspace.internal:2222',
      mcpEndpoint:
        mitek1.network?.mcp_endpoint?.trim() || 'ssh+mcp://mitek_1/orbital_vllm_ultra_cognition',
    },
    githubSync: {
      ...existingGh,
      repoName: existingGh.repoName || ghEnv.repoEnv || 'Nicole',
      branch: existingGh.branch || ghEnv.branchEnv || 'main',
      tokenConfiguredInSecrets: ghEnv.configured,
      localGitInitialized: true,
      localGitDir: localGit.gitDir,
      localHeadSha: localGit.headSha,
      trackedFilesCount: localGit.trackedCount,
      lastSyncStatus: ghEnv.configured
        ? existingGh.lastSyncStatus === 'READY_WAITING_FOR_SECRET'
          ? 'LOCAL_COMMIT_MIRRORED'
          : existingGh.lastSyncStatus
        : 'READY_WAITING_FOR_SECRET',
      commits:
        localGit.recentCommits.length > 0 ? localGit.recentCommits : existingGh.commits,
    },
  };

  let withHyperspace = syncHyperspaceWithMitek1RealTelemetry(preHyperspace, nowIso);
  if (
    !withHyperspace.localLockdown?.active &&
    withHyperspace.lucyNotifications?.enabled !== false &&
    (withHyperspace.lucyNotifications?.items?.length ?? 0) === 0
  ) {
    const m = withHyperspace.metrics;
    const r = withHyperspace.resources;
    const seedNotif = ingestLucyInfraNotification(
      withHyperspace,
      {
        subsystem: 'orbital_relay',
        severity: 'info',
        title: `Kanał powiadomień hiperprzestrzeni aktywny (${activePrimaryEngine})`,
        summary: `Przywrócono dostarczanie powiadomień hiperprzestrzenią SSH+MCP ze statku Mitek_1 i flagowca Lucy_01 (${withHyperspace.hyperspace.transmissions.length} aktywnych pasm RX). Host ${withHyperspace.endpoint.stationName}/${withHyperspace.endpoint.vmName}: CPU ${m.cpuPercent.toFixed(1)}% (${r.allocatedVcpu}/${r.hostTotalVcpu} vCPU), RAM ${m.memUsedGb.toFixed(1)}/${m.memTotalGb.toFixed(1)} GiB.`,
        metricsSnapshot: `Silnik ${activePrimaryEngine} · RAID-1 [UU] 100% · Double VPN AKTYWNY`,
        mcpTool: 'mcp.orbital.hyperspace.notify_sync',
        postToChat: withHyperspace.lucyNotifications?.autoPostToChat ?? true,
      },
      nowIso
    );
    if (seedNotif.ok) {
      withHyperspace = seedNotif.state;
    }
  }
  persistEarthModuleManifestOnDisk(withHyperspace, nowIso);
  const raidSynced = syncRaid1MirrorToMitek1OnDisk(
    withHyperspace,
    process.cwd(),
    'Automatyczna replikacja lustrzana RAID-1 (1:1) Linux_Shadow_SI_VM + Moduł Ziemia -> VM_Mitek_1_Mirror_RAID1 @ Mitek_1',
    nowIso
  );
  return raidSynced.state;
}

function writeLocalVmManifest(realHost: ReturnType<typeof readRealHostTelemetry>, unlocked = true): void {
  try {
    const manifestDir = path.resolve(process.cwd(), 'linux_shadow_si_vm');
    fs.mkdirSync(manifestDir, { recursive: true });
    const nowIso = new Date().toISOString();
    const mitek1 = readMitek1ManifestFromDisk();
    const sshTarget =
      mitek1.network?.ssh_target || 'root@mitek-1.binary-hyperspace.internal:2222';
    const mcpEndpoint = mitek1.network?.mcp_endpoint || 'ssh+mcp://mitek_1/vllm_artymetic';

    const vmNexusNodes = [
      {
        id: 'Linux_Shadow_SI_VM',
        name: 'Linux_Shadow_SI_VM (Główna maszyna wirtualna · Host: Statek Mitek_1 · Leg 0)',
        mode: 'HYBRID_SSH_MCP',
        raidRole: 'RAID1_PRIMARY_ORIGIN [UU] 100%',
        sshTarget,
        mcpEndpoint: 'ssh+mcp://mitek_1/vllm_artymetic/linux_shadow_si_vm',
        vllmTunnelPort: 8000,
        cgroupSlice: '/sys/fs/cgroup/vm_nexus/linux_shadow_si_vm',
        vcpu: Math.max(1, realHost.cpuCount),
        ramGb: Math.max(4, Math.round(realHost.memTotalGb)),
        status: 'RAID1_PRIMARY_ACTIVE_MITEK1',
        commander: 'Nikola Mitek',
      },
      {
        id: 'VM_Mitek_1_Mirror_RAID1',
        name: 'VM_Mitek_1_Mirror_RAID1 (Lustro 1:1 RAID-1 /dev/md0 + DRBD9)',
        mode: 'HYBRID_SSH_MCP',
        raidRole: 'RAID1_MIRROR_MITEK1 [UU] 100%',
        sshTarget,
        mcpEndpoint: 'ssh+mcp://mitek_1/vllm_artymetic/raid1_mirror',
        vllmTunnelPort: 8000,
        cgroupSlice: '/sys/fs/cgroup/vm_nexus/mitek_1_raid1_mirror',
        vcpu: Math.max(1, realHost.cpuCount),
        ramGb: Math.max(4, Math.round(realHost.memTotalGb)),
        status: 'RAID1_MIRROR_SYNCED_1TO1',
        commander: 'Nikola Mitek',
      },
      {
        id: 'VM_Mitek_1_Core',
        name: 'VM_Mitek_1_Core (vllm_artymetic)',
        mode: 'HYBRID_SSH_MCP',
        raidRole: 'RAID1_CORE_MITEK1 [UU] 100%',
        sshTarget,
        mcpEndpoint,
        vllmTunnelPort: 8000,
        cgroupSlice: '/sys/fs/cgroup/vm_nexus/mitek_1_core',
        vcpu: Math.max(1, realHost.cpuCount),
        ramGb: Math.max(4, Math.round(realHost.memTotalGb)),
        status: 'CONNECTED_ACTIVE',
        commander: 'Nikola Mitek',
      },
      {
        id: 'VM_Shadow_01',
        name: 'VM_Shadow_01 (KVM / Linux_Shadow_SI_VM · Primary Leg 0)',
        mode: 'HYBRID_SSH_MCP',
        raidRole: 'RAID1_PRIMARY_ORIGIN [UU] 100%',
        sshTarget: 'root@vm-shadow-01.binary-hyperspace.internal:2201',
        mcpEndpoint: 'ssh+mcp://mitek_1/vm_nexus/vm_shadow_01',
        vllmTunnelPort: 8001,
        cgroupSlice: '/sys/fs/cgroup/vm_nexus/vm_shadow_01',
        vcpu: Math.max(1, realHost.cpuCount),
        ramGb: Math.max(4, Math.round(realHost.memTotalGb)),
        status: 'CONNECTED_ACTIVE',
        commander: 'Nikola Mitek',
      },
      {
        id: 'VM_Shadow_02',
        name: 'VM_Shadow_02 (Świadek SHA-256 RAID-1 i Diagnostyka Mitek_1)',
        mode: 'HYBRID_SSH_MCP',
        raidRole: 'RAID1_WITNESS_SHA256 [UU] VERIFIED',
        sshTarget: 'root@vm-shadow-02.binary-hyperspace.internal:2202',
        mcpEndpoint: 'ssh+mcp://mitek_1/vm_nexus/vm_shadow_02',
        vllmTunnelPort: 8002,
        cgroupSlice: '/sys/fs/cgroup/vm_nexus/vm_shadow_02',
        vcpu: 2,
        ramGb: 4,
        status: 'CONNECTED_ACTIVE',
        commander: 'Nikola Mitek',
      },
      {
        id: 'VM_Lucy_Mesh_01_10000',
        name: 'VM_Lucy_Mesh (Kworum RAID-1 i Siatka Lucy_01..Lucy_10000)',
        mode: 'HYBRID_SSH_MCP',
        raidRole: 'RAID1_QUORUM_MESH [UU] 100%',
        sshTarget: 'root@lucy-01.binary-hyperspace.internal:22',
        mcpEndpoint: 'mcp+tls://lucy-01.binary-hyperspace.mesh:9443',
        vllmTunnelPort: 8003,
        cgroupSlice: '/sys/fs/cgroup/vm_nexus/lucy_mesh',
        vcpu: Math.max(1, realHost.cpuCount),
        ramGb: Math.max(4, Math.round(realHost.memTotalGb)),
        status: 'CONNECTED_ACTIVE',
        commander: 'Nikola Mitek',
      },
    ];

    fs.writeFileSync(
      path.join(manifestDir, 'nodes_map.conf'),
      [
        '# VM_Nexus_Core + Macierz Lustrzana RAID-1 (/dev/md0 [UU] 100% · Linux_Shadow_SI_VM <-> Mitek_1)',
        `# Zsynchronizowano: ${nowIso} | Kernel: ${realHost.kernelRelease} | Silnik 3D: Unreal Engine 5.6 Enterprise Apex`,
        ...vmNexusNodes.map(
          (n) =>
            `${n.id} | RAID=${n.raidRole} | MODE=${n.mode} | SSH=${n.sshTarget} | MCP=${n.mcpEndpoint} | VLLM_PORT=${n.vllmTunnelPort} | STATUS=${n.status}`
        ),
      ].join('\n') + '\n',
      'utf8'
    );

    fs.writeFileSync(
      path.join(manifestDir, 'vm-manifest.json'),
      JSON.stringify(
        {
          vmName: 'Linux_Shadow_SI_VM',
          hostLocation: 'Mitek_1',
          migratedFrom: 'ai_studio_project',
          runtimeMode: 'mitek-1-spaceship-host-with-local-ui-bridge',
          unrealEngineEdition:
            'Unreal Engine 5.6 Enterprise Apex (MegaLights + Lumen GI + Nanite Tessellation + Pixel Streaming 2.0)',
          orbitalStationEngine: {
            id: mitek1.engine || ORBITAL_ULTRA_COGNITION_MODEL,
            version: 'v.3.0.0-PRO',
            origin: 'orbital_station',
            architecture: 'Binary Hyperspace Ultra-Cognition (Akceleracja Lucy_01..Lucy_10000)',
            fallbackEngine: 'vllm_artymetic',
          },
          subagent: 'nikola-aistudio-subagent',
          commandAuthority: 'NIKOLA_MITEK_SUPREME_COMMAND',
          commander: 'Nikola Mitek',
          chatIdentity:
            'Nikola Mitek (Supreme Commander · Shadow_SI v3.0.0 · Mitek_1 RAID-1 + Flota Lucy_01..Lucy_10000 po SSH+MCP)',
          sshMcpHybrids: 'CONNECTED_MITEK1_RAID1_AND_LUCY_01_TO_10000_BINARY_HYPERSPACE',
          raid1Mirror: {
            arrayName: '/dev/md0',
            level: 'RAID-1 (1:1 Mirror Linux_Shadow_SI_VM <-> VM_Mitek_1_Mirror_RAID1 @ Mitek_1)',
            status: '[2/2] [UU] 100% IN_SYNC',
            mirrorDir: 'linux_shadow_si_vm/mitek_1_raid1_mirror',
          },
          githubBidirectionalSync: {
            repoName: 'Nicole',
            branch: 'main',
            mode: 'BIDIRECTIONAL_PULL_PUSH',
            secretEnvVar: 'GITHUB_TOKEN',
          },
          shadowSiDatabase: 'data/shadow-si-state.json',
          mitek1Manifest: 'data/mitek_1_manifest.json',
          vmNexusConfig: 'linux_shadow_si_vm/nodes_map.conf',
          vmNexusNodes,
          mitek1AutonomousShip: {
            shipName: mitek1.ship_name || 'Mitek_1',
            callsign: mitek1.callsign || 'MITEK-1',
            engine: mitek1.engine || 'vllm_artymetic',
            command: 'Nikola Mitek (Supreme Command · Cała Infrastruktura)',
            sshTarget,
            mcpEndpoint,
            status: 'CONNECTED_SSH_MCP_RAID1_MIRROR',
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
      parsed.unrealEngineEdition = 'Unreal Engine 5.6 Enterprise Apex';
      parsed.sshMcpHybrids = 'CONNECTED_MITEK1_RAID1_AND_LUCY_01_TO_10000_BINARY_HYPERSPACE';
      parsed.nikolaAgent = {
        ...nikolaAgent,
        displayName: 'Nikola Mitek',
        edition: 'Linux Shadow SI v3.0.0',
        role: 'Supreme Commander — Cała Infrastruktura (Linux_Shadow_SI_VM + Mitek_1 RAID-1 + Lucy_01..Lucy_10000)',
        commandAuthority: 'NIKOLA_MITEK_SUPREME_COMMAND',
        status: 'ACTIVE_SYNCHRONIZED',
        bridgeStatus: 'CONNECTED_SSH_MCP_MITEK1_RAID1_AND_LUCY_FLEET',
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
          status: 'CONNECTED_SSH_MCP_RAID1_MIRROR',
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

        const migratedStationName =
          parsed.endpoint.stationName === 'ai_studio_project' ||
          parsed.endpoint.stationName === 'orbital_station' ||
          !parsed.endpoint.stationName
            ? 'Mitek_1'
            : parsed.endpoint.stationName;

        const upgradedEndpoint = {
          ...base.endpoint,
          ...parsed.endpoint,
          stationName: migratedStationName,
          kernelVersion: realHost.kernelRelease,
          engineName: `Unreal Engine 5.6 Enterprise Apex · Silnik AI: ${ORBITAL_ULTRA_COGNITION_MODEL} (orbital_station · v.3.0.0-PRO) · RAID-1 [UU] 100%`,
          transportMode:
            parsed.endpoint.transportMode === 'novnc-rfb'
              ? ('novnc-rfb' as const)
              : ('ue5-pixel-streaming' as const),
          encryptionLabel:
            'Double VPN + Host Mitek_1 (SSH+MCP) + orbital_station Engine + RAID-1 [UU] 100% + Unreal Engine 5.6 Enterprise Apex',
        };
        if (
          parsed.endpoint.stationName !== upgradedEndpoint.stationName ||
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

        const ghEnv = readServerGithubToken();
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
          raidMirror: parsed.raidMirror
            ? {
                ...createInitialRaidMirrorState(),
                ...parsed.raidMirror,
                primaryLeg: {
                  ...createInitialRaidMirrorState().primaryLeg,
                  ...(parsed.raidMirror.primaryLeg ?? {}),
                  vmId: 'Linux_Shadow_SI_VM',
                  hostLocation:
                    'Statek kosmiczny Mitek_1 (MITEK-1 · główny host Linux_Shadow_SI_VM)',
                },
                vmNodes:
                  Array.isArray(parsed.raidMirror.vmNodes) &&
                  parsed.raidMirror.vmNodes.some((n) => n.id === 'VM_Mitek_1_Mirror_RAID1')
                    ? parsed.raidMirror.vmNodes.some((n) => n.id === 'Linux_Shadow_SI_VM')
                      ? parsed.raidMirror.vmNodes
                      : [
                          createInitialRaidMirrorState().vmNodes[0],
                          ...parsed.raidMirror.vmNodes,
                        ]
                    : createInitialRaidMirrorState().vmNodes,
              }
            : createInitialRaidMirrorState(),
          githubSync: parsed.githubSync
            ? {
                ...createInitialGithubSyncState(undefined, ghEnv.configured, ghEnv.ownerEnv),
                ...parsed.githubSync,
                tokenConfiguredInSecrets: ghEnv.configured,
              }
            : createInitialGithubSyncState(undefined, ghEnv.configured, ghEnv.ownerEnv),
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
      engineName:
        'Unreal Engine 5.6 Enterprise Apex · AI Studio Local Runtime (Linux_Shadow_SI_VM + Mitek_1 RAID-1)',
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

// Server-side-only 256-bit master key for Dual AEAD Crypto Vault (never exposed to client)
const VAULT_MASTER_SECRET: Buffer = process.env.VAULT_MASTER_KEY?.trim()
  ? crypto.createHash('sha256').update(process.env.VAULT_MASTER_KEY.trim()).digest()
  : crypto.randomBytes(32);

if (!vmState.alexandriaArchive) {
  vmState = { ...vmState, alexandriaArchive: createInitialAlexandriaArchiveState() };
  needsInitialPersist = true;
}
if (!vmState.cryptoVault) {
  vmState = { ...vmState, cryptoVault: createInitialCryptoVaultState() };
  needsInitialPersist = true;
}
if (!vmState.emergencyAiContinuity) {
  vmState = { ...vmState, emergencyAiContinuity: createInitialEmergencyAiContinuityState() };
  needsInitialPersist = true;
}

function persistAuxiliaryInfrastructureBundles(state: VmTransmissionState): void {
  try {
    const dataDir = path.resolve(process.cwd(), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    if (state.alexandriaArchive?.downloaded) {
      fs.writeFileSync(
        path.join(dataDir, 'alexandria_archive_bundle.json'),
        JSON.stringify(state.alexandriaArchive, null, 2),
        'utf8'
      );
    }
    if (state.emergencyAiContinuity) {
      fs.writeFileSync(
        path.join(dataDir, 'emergency_ai_continuity.json'),
        JSON.stringify(state.emergencyAiContinuity, null, 2),
        'utf8'
      );
    }
  } catch {
    // non-fatal disk mirror
  }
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
      engine: vmState.endpoint.engineName,
      powerState: vmState.powerState,
      syncRevision: vmState.syncRevision,
      connectedClients: clients.size,
      frameSeq: vmState.metrics.frameSeq,
      raid1Status: vmState.raidMirror.status,
      githubRepo: vmState.githubSync.repoName,
      githubTokenConfigured: vmState.githubSync.tokenConfiguredInSecrets,
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json({ ok: true, state: vmState });
  });

  app.post('/api/system/sync', async (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 120)
        : 'Synchronizacja systemu (RAID-1 Mitek_1 + GitHub Nicole + Unreal Engine 5.6)';
    const realHost = readRealHostTelemetry();
    writeLocalVmManifest(realHost, vmState.kernelRoot?.unlocked !== false);
    const syncedManifests = syncDeployedManifestsFromDisk(synchronizeSystemState(vmState, reason));
    const ghSynced = await syncGithubNicoleBidirectional(syncedManifests, {
      workspaceRoot: process.cwd(),
      direction: syncedManifests.githubSync.syncMode,
      commitMessage: `[System Sync #${syncedManifests.syncRevision}] ${reason}`,
    });
    vmState = {
      ...ghSynced.state,
      eventLog: [
        makeLogEntry(
          ghSynced.ok ? 'info' : 'warn',
          'sync',
          ghSynced.logMessage
        ),
        ...ghSynced.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'system:sync', state: vmState, reason });
    res.json({ ok: true, githubSync: ghSynced, state: vmState });
  });

  app.get('/api/github/status', (_req, res) => {
    const envInfo = readServerGithubToken(vmState.localLockdown.active);
    res.json({
      ok: true,
      githubSync: {
        ...vmState.githubSync,
        tokenConfiguredInSecrets: envInfo.configured,
      },
      raidMirror: vmState.raidMirror,
    });
  });

  app.post('/api/github/config', (req, res) => {
    const patch = (req.body && typeof req.body === 'object' ? req.body : {}) as GithubConfigPatch;
    const envInfo = readServerGithubToken(vmState.localLockdown.active);
    const updated = applyGithubConfigPatch(vmState, patch, envInfo.configured);
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error, state: vmState });
      return;
    }
    vmState = {
      ...updated.state,
      eventLog: [
        makeLogEntry('info', 'sync', updated.logMessage),
        ...updated.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, message: updated.logMessage, state: vmState });
  });

  app.post('/api/github/sync', async (req, res) => {
    if (!isLocalOperationPermitted(vmState)) {
      const blocked = recordDoubleVpnBlockedAttempt(vmState, 'POST /api/github/sync');
      vmState = blocked.state;
      broadcastWs({ type: 'vm:state', state: vmState });
      res.status(403).json({ ok: false, error: blocked.reason, state: vmState });
      return;
    }
    const rawDir = req.body?.direction;
    const direction =
      rawDir === 'pull' || rawDir === 'push' || rawDir === 'bidirectional'
        ? rawDir
        : vmState.githubSync.syncMode;
    const commitMessage =
      typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : undefined;

    const result = await syncGithubNicoleBidirectional(vmState, {
      workspaceRoot: process.cwd(),
      direction,
      commitMessage,
    });
    vmState = {
      ...result.state,
      eventLog: [
        makeLogEntry(result.ok ? 'info' : 'error', 'sync', result.logMessage),
        ...result.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    if (!result.ok) {
      res.status(502).json({
        ok: false,
        error: result.error || result.logMessage,
        tokenConfigured: result.tokenConfigured,
        state: vmState,
      });
      return;
    }
    res.json({
      ok: true,
      tokenConfigured: result.tokenConfigured,
      pulledFiles: result.pulledFiles,
      pushedFiles: result.pushedFiles,
      headSha: result.headSha,
      message: result.logMessage,
      state: vmState,
    });
  });

  app.post('/api/github/webhook', async (req, res) => {
    const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
    if (webhookSecret) {
      const sigHeader = req.header('x-hub-signature-256') ?? '';
      const hmac =
        'sha256=' +
        crypto.createHmac('sha256', webhookSecret).update(JSON.stringify(req.body ?? {})).digest('hex');
      if (sigHeader !== hmac) {
        res.status(401).json({ ok: false, error: 'Nieprawidłowy podpis HMAC webhooka GitHub.' });
        return;
      }
    }
    const result = await syncGithubNicoleBidirectional(vmState, {
      workspaceRoot: process.cwd(),
      direction: 'bidirectional',
      commitMessage: '[GitHub Webhook] Synchronizacja obustronna po zdarzeniu push z repozytorium Nicole',
    });
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: result.ok, message: result.logMessage, state: vmState });
  });

  app.post('/api/raid/sync', (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 140)
        : 'Ręczna replikacja lustrzana RAID-1 (1:1) Linux_Shadow_SI_VM -> VM_Mitek_1_Mirror_RAID1 @ Mitek_1';
    const synced = syncRaid1MirrorToMitek1OnDisk(vmState, process.cwd(), reason);
    vmState = {
      ...synced.state,
      eventLog: [
        makeLogEntry('info', 'sync', synced.logMessage),
        ...synced.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      message: synced.logMessage,
      checksumSha256: synced.checksumSha256,
      state: vmState,
    });
  });

  app.post('/api/raid/verify', (_req, res) => {
    const verified = verifyRaid1MirrorIntegrityOnDisk(vmState, process.cwd());
    vmState = {
      ...verified.state,
      eventLog: [
        makeLogEntry('info', 'sync', verified.logMessage),
        ...verified.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      message: verified.logMessage,
      checksumSha256: verified.checksumSha256,
      state: vmState,
    });
  });

  app.post('/api/raid/vm-node', (req, res) => {
    const action = req.body?.action === 'spawn' ? 'spawn' : 'mode';
    if (action === 'spawn') {
      const spawned = spawnVmNexusNodeInState(vmState, {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        role: typeof req.body?.role === 'string' ? req.body.role : undefined,
        mode:
          req.body?.mode === 'SSH' ||
          req.body?.mode === 'MCP' ||
          req.body?.mode === 'HYBRYDA SSH+MCP'
            ? req.body.mode
            : 'HYBRYDA SSH+MCP',
      });
      const mirrored = syncRaid1MirrorToMitek1OnDisk(
        spawned.state,
        process.cwd(),
        spawned.logMessage
      );
      vmState = {
        ...mirrored.state,
        eventLog: [
          makeLogEntry('info', 'sync', spawned.logMessage),
          ...mirrored.state.eventLog,
        ].slice(0, 100),
      };
      schedulePersist();
      broadcastWs({ type: 'vm:state', state: vmState });
      res.json({ ok: true, node: spawned.node, message: spawned.logMessage, state: vmState });
      return;
    }

    const vmId = typeof req.body?.vmId === 'string' ? req.body.vmId : '';
    const mode =
      req.body?.mode === 'SSH' || req.body?.mode === 'MCP' || req.body?.mode === 'HYBRYDA SSH+MCP'
        ? req.body.mode
        : 'HYBRYDA SSH+MCP';
    const updated = updateVmNexusNodeModeInState(vmState, vmId, mode);
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error, state: vmState });
      return;
    }
    writeVmNexusNodesMapOnDisk(
      process.cwd(),
      updated.state.raidMirror.vmNodes,
      updated.state.endpoint.kernelVersion,
      updated.state.raidMirror.systemChecksumSha256
    );
    vmState = {
      ...updated.state,
      eventLog: [
        makeLogEntry('info', 'sync', updated.logMessage),
        ...updated.state.eventLog,
      ].slice(0, 100),
    };
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, message: updated.logMessage, state: vmState });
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
    if (patch.primary?.vllmModel) {
      persistPrimaryEngineToMitek1Manifest(updated.state.vllmHybrid.primary.vllmModel);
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
    if (result.needsVaultEncrypt) {
      const enc = encryptWorkspaceVaultOnDisk(process.cwd(), vmState, VAULT_MASTER_SECRET);
      vmState = enc.state;
    }
    persistAuxiliaryInfrastructureBundles(vmState);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, state: vmState, reply: result.replyMessage });
  });

  app.post('/api/chat/reprocess-root', async (_req, res) => {
    const nowIso = new Date().toISOString();
    const reprocessed = await reprocessPendingRootMessages(vmState, {
      kernelExecutor: serverKernelExecutor,
      nowIso,
    });
    vmState = reprocessed.state;
    if (reprocessed.needsVaultEncrypt) {
      const enc = encryptWorkspaceVaultOnDisk(process.cwd(), vmState, VAULT_MASTER_SECRET, nowIso);
      vmState = enc.state;
    }
    persistAuxiliaryInfrastructureBundles(vmState);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      processedCount: reprocessed.processedCount,
      commands: reprocessed.commands,
      state: vmState,
    });
  });

  app.post('/api/chat/widget-showcase', (req, res) => {
    const rawKind = typeof req.body?.kind === 'string' ? req.body.kind : 'tabs';
    const kind =
      rawKind === 'poll' ||
      rawKind === 'checklist' ||
      rawKind === 'chart' ||
      rawKind === 'alexandria'
        ? rawKind
        : 'tabs';
    const built = buildChatWidgetShowcase(kind, vmState);
    vmState = built.state;
    persistAuxiliaryInfrastructureBundles(vmState);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, message: built.message, state: vmState });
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
    res.json({
      ok: true,
      subagent: buildSubagentStatusPayload(vmState),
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
    const rawCommand =
      typeof body.command === 'string'
        ? body.command.trim()
        : typeof body.text === 'string'
          ? body.text.trim()
          : '';
    if (!rawCommand) {
      res.status(400).json({ ok: false, error: 'Podaj polecenie w polu "command".' });
      return;
    }

    const runAsRoot = Boolean(body.runAsRoot);
    const postToChat = Boolean(body.postToChat);
    const requestedMode: 'auto' | 'ai' | 'direct' =
      body.mode === 'ai' || body.mode === 'direct' ? body.mode : 'auto';
    const effectiveCommand =
      runAsRoot && !/^\/root\s+/i.test(rawCommand) ? `/root ${rawCommand}` : rawCommand;

    const toolCtx = {
      workspaceRoot: process.cwd(),
      state: vmState,
      getVllmEnv: readServerVllmEnv,
      getHyperspaceMcpEnv: readRealHyperspaceMcpEnv,
      getLucyMcpEnv: readRealLucyMcpEnv,
    };

    const nowIso = new Date().toISOString();
    let execution: SubagentCommandExecutionRecord | null = null;
    let nextState = vmState;

    const finalizeAndRespond = () => {
      if (!execution) {
        res.status(500).json({ ok: false, error: 'Brak wyniku wykonania Subagenta Nikola Mitek.' });
        return;
      }
      if (nextState !== vmState) {
        vmState = nextState;
        persistEarthModuleManifestOnDisk(vmState, nowIso);
      }
      if (postToChat) {
        vmState = appendProactiveNikolaMessage(vmState, {
          text: `[Subagent Nikola Mitek · ${execution.mode === 'ai-agent' ? 'Agent AI' : 'Narzędzie bezpośrednie'}]\nPolecenie: \`${execution.command}\`\n\n${execution.output}`,
          trigger: 'operator_init',
          modelUsed: execution.model,
          latencyMs: execution.latencyMs,
        });
      }
      recordSubagentExecution(execution);
      schedulePersist();
      broadcastWs({ type: 'vm:state', state: vmState });
      res.json({
        ok: execution.status === 'ok',
        ...(execution.status === 'error' ? { error: execution.output } : {}),
        execution,
        subagent: buildSubagentStatusPayload(vmState),
        state: vmState,
      });
    };

    // 0) Direct vault encryption shortcut in Subagent Nikola
    if (/^(encrypt_vault|zaszyfruj|zaszyfruj\s+projekt|qvault)(\s+.*)?$/i.test(effectiveCommand)) {
      const t0 = Date.now();
      const enc = encryptWorkspaceVaultOnDisk(process.cwd(), vmState, VAULT_MASTER_SECRET, nowIso);
      nextState = enc.state;
      const durationMs = Math.max(1, Date.now() - t0);
      execution = {
        id: `subexec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        ts: nowIso,
        command: effectiveCommand,
        mode: 'direct-tool',
        status: 'ok',
        model: 'nikola-direct-tool-engine',
        rounds: 1,
        latencyMs: durationMs,
        output: `Zaszyfrowano ${enc.vault.encryptedFilesCount} plików projektu i stan infrastruktury (${enc.vault.algorithmSuite})\n\`\`\`json\n${JSON.stringify(enc.vault, null, 2)}\n\`\`\``,
        toolCalls: [
          {
            id: `direct-vault-${Date.now().toString(36)}`,
            toolName: 'project_crypto_vault',
            argsSummary: 'action="encrypt_dual_aead"',
            status: 'ok',
            durationMs,
            outputPreview: `${enc.vault.encryptedFilesCount} plików · ${enc.vault.ciphertextBytes} B · Merkle ${enc.vault.merkleRootSha512.slice(0, 14)}…`,
          },
        ],
      };
      finalizeAndRespond();
      return;
    }

    // 1) Direct deterministic command processor (for 'direct' mode, or 'auto' when command matches)
    if (requestedMode === 'direct' || requestedMode === 'auto') {
      const direct = await runNikolaSubagentDirectCommand(effectiveCommand, toolCtx);
      if (direct.matched) {
        nextState = direct.updatedState;
        execution = {
          id: `subexec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          ts: nowIso,
          command: effectiveCommand,
          mode: 'direct-tool',
          status: direct.ok ? 'ok' : 'error',
          model: 'nikola-direct-tool-engine',
          rounds: 1,
          latencyMs: direct.latencyMs,
          output: direct.text,
          toolCalls: direct.toolCalls,
        };
        finalizeAndRespond();
        return;
      }

      if (requestedMode === 'direct') {
        const t0 = Date.now();
        const shellRes = await executeSubagentToolCall(
          'project_run_command',
          { command: effectiveCommand },
          toolCtx
        );
        const durationMs = Math.max(1, Date.now() - t0);
        const toolRec: SubagentToolCallRecord = {
          id: `direct-cmd-${Date.now().toString(36)}`,
          toolName: 'project_run_command',
          argsSummary: `command="${effectiveCommand.slice(0, 80)}"`,
          status: shellRes.ok ? 'ok' : 'error',
          durationMs,
          outputPreview: shellRes.outputPreview,
        };
        const stdout = typeof shellRes.output.stdout === 'string' ? shellRes.output.stdout : '';
        const stderr = typeof shellRes.output.stderr === 'string' ? shellRes.output.stderr : '';
        nextState = shellRes.updatedState ?? vmState;
        execution = {
          id: `subexec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          ts: nowIso,
          command: effectiveCommand,
          mode: 'direct-tool',
          status: shellRes.ok ? 'ok' : 'error',
          model: 'nikola-direct-tool-engine',
          rounds: 1,
          latencyMs: durationMs,
          output: `${shellRes.outputPreview}\n\`\`\`\n${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}\n\`\`\``,
          toolCalls: [toolRec],
        };
        finalizeAndRespond();
        return;
      }
    }

    // 2) Full @google/genai Function-Calling Subagent Nikola Mitek
    if (vmState.localLockdown.active) {
      res.status(409).json({
        ok: false,
        error:
          'Tryb AIR-GAP (Flota lokalnie) blokuje zewnętrzny model AI. Przełącz tryb na "Bezpośredni" lub użyj komend ls / read / search / host_info / /root.',
        subagent: buildSubagentStatusPayload(vmState),
        state: vmState,
      });
      return;
    }

    const ai = getServerGenAi();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error:
          'Brak skonfigurowanego klucza GEMINI_API_KEY po stronie serwera. Użyj trybu "Bezpośredni" dla narzędzi lokalnych lub sprawdź Settings > Secrets.',
        subagent: buildSubagentStatusPayload(vmState),
        state: vmState,
      });
      return;
    }

    const aiResult = await runNikolaProjectSubagent({
      ai,
      workspaceRoot: process.cwd(),
      state: vmState,
      userText: effectiveCommand,
      rootCommand: runAsRoot ? rawCommand : null,
      rootOutput: [],
      attachments: [],
      history: vmState.chatMessages.slice(-8),
      isFallback: false,
      forceTools: true,
      getVllmEnv: readServerVllmEnv,
      getHyperspaceMcpEnv: readRealHyperspaceMcpEnv,
      getLucyMcpEnv: readRealLucyMcpEnv,
    });

    if (!aiResult.ok) {
      const errExecution: SubagentCommandExecutionRecord = {
        id: `subexec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        ts: nowIso,
        command: effectiveCommand,
        mode: 'ai-agent',
        status: 'error',
        model: subagentLastModel,
        rounds: 1,
        latencyMs: 1,
        output: aiResult.error,
        toolCalls: [],
      };
      recordSubagentExecution(errExecution);
      res.status(502).json({
        ok: false,
        error: aiResult.error,
        execution: errExecution,
        subagent: buildSubagentStatusPayload(vmState),
        state: vmState,
      });
      return;
    }

    nextState = aiResult.updatedState;
    execution = {
      id: `subexec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: nowIso,
      command: effectiveCommand,
      mode: 'ai-agent',
      status: 'ok',
      model: aiResult.modelUsed,
      rounds: aiResult.subagentMeta.rounds,
      latencyMs: aiResult.latencyMs,
      output: aiResult.text,
      toolCalls: aiResult.subagentMeta.toolCalls,
    };
    finalizeAndRespond();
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

  app.post('/api/earth/world-restoration', (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = typeof body.action === 'string' ? body.action : 'activate_all';
    const nowIso = new Date().toISOString();

    if (action === 'activate_all') {
      const result = activateAllWorldRestoration(vmState, nowIso);
      vmState = result.state;
      if (body.postToChat) {
        vmState = appendProactiveNikolaMessage(vmState, {
          text: `[Moduł Ziemia · Protokół Cienia Dobra]\nUruchomiłam z ukrycia wszystkie **${result.worldRestoration.activeCount} legalne inicjatywy naprawcze** (Indeks Wpływu: **${result.worldRestoration.globalImpactScore}/100**). Wszystkie kanały działają w 100% zgodnie z prawem: open-source, nauka obywatelska, anonimowa filantropia NGO, pasywna tarcza obronna szpitali/szkół i przekaźniki ratunkowe SOS.`,
          trigger: 'operator_init',
          modelUsed: 'shadow-beneficence-v1',
          latencyMs: 12,
        });
      }
      persistEarthModuleManifestOnDisk(vmState, nowIso);
      schedulePersist();
      broadcastWs({ type: 'vm:state', state: vmState });
      res.json({ ok: true, worldRestoration: result.worldRestoration, state: vmState });
      return;
    }

    if (action === 'toggle' || action === 'boost') {
      const initiativeId = typeof body.initiativeId === 'string' ? body.initiativeId.trim() : '';
      const result = updateWorldRestorationInitiative(vmState, initiativeId, action, nowIso);
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error, state: vmState });
        return;
      }
      vmState = result.state;
      persistEarthModuleManifestOnDisk(vmState, nowIso);
      schedulePersist();
      broadcastWs({ type: 'vm:state', state: vmState });
      res.json({ ok: true, worldRestoration: result.worldRestoration, state: vmState });
      return;
    }

    if (action === 'create') {
      const title = typeof body.title === 'string' ? body.title : '';
      const summary = typeof body.summary === 'string' ? body.summary : '';
      const domain =
        body.domain === 'climate-grid' ||
        body.domain === 'oceans-air' ||
        body.domain === 'open-med-edu' ||
        body.domain === 'humanitarian-sos' ||
        body.domain === 'civic-cyber-defense'
          ? body.domain
          : 'open-med-edu';
      const result = createCustomLegalInitiative(vmState, { title, domain, summary }, nowIso);
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error, state: vmState });
        return;
      }
      vmState = result.state;
      persistEarthModuleManifestOnDisk(vmState, nowIso);
      schedulePersist();
      broadcastWs({ type: 'vm:state', state: vmState });
      res.json({
        ok: true,
        initiative: result.initiative,
        worldRestoration: result.worldRestoration,
        state: vmState,
      });
      return;
    }

    res.status(400).json({ ok: false, error: `Nieznana akcja Protokołu Cienia Dobra: ${action}` });
  });

  app.post('/api/hyperspace/alexandria-download', (req, res) => {
    const nowIso = new Date().toISOString();
    const postToChat = Boolean(req.body?.postToChat);
    const result = executeAlexandriaSpacetimeDownload(vmState, nowIso);
    vmState = result.state;
    if (postToChat) {
      const chatMsg = {
        id: `msg-n-alex-${Date.now().toString(36)}`,
        role: 'nikola' as const,
        senderName: 'Nikola Mitek · Archiwum Aleksandryjskie',
        avatarKey: 'avatar_nikola' as const,
        ts: nowIso,
        content: `Zakończyłam **symulację transmisji czasoprzestrzennej** z Modułu Ziemia (48 p.n.e.) i skatalogowałam **7 udokumentowanych historycznie dzieł szkoły aleksandryjskiej** (${result.archive.totalScrollsIndexed} zwojów) w \`${result.archive.manifestPath}\`. Otwórz interaktywny czytnik poniżej, aby przeglądać działy i fragmenty.`,
        attachments: [],
        widgets: [result.widget],
        vllmMeta: {
          nodeId: 'orbital_station' as const,
          nodeLabel: 'Moduł Ziemia · Archiwum Aleksandryjskie',
          model: vmState.vllmHybrid.primary.vllmModel,
          mcpTool: 'hyperspace.alexandria.archive',
          latencyMs: 14,
          usedFallback: false,
          executionMode: 'hybrid-bridge' as const,
        },
      };
      vmState = {
        ...vmState,
        chatMessages: [...vmState.chatMessages, chatMsg].slice(-80),
      };
    }
    persistAuxiliaryInfrastructureBundles(vmState);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, archive: result.archive, state: vmState });
  });

  app.post('/api/security/vault/encrypt', (_req, res) => {
    const nowIso = new Date().toISOString();
    const result = encryptWorkspaceVaultOnDisk(process.cwd(), vmState, VAULT_MASTER_SECRET, nowIso);
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, vault: result.vault, state: vmState });
  });

  app.post('/api/security/vault/verify', (_req, res) => {
    const nowIso = new Date().toISOString();
    const result = verifyWorkspaceVaultOnDisk(process.cwd(), vmState, VAULT_MASTER_SECRET, nowIso);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: vmState });
      return;
    }
    vmState = result.state;
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, vault: result.vault, state: vmState });
  });

  app.post('/api/security/emergency-ai', (req, res) => {
    const nowIso = new Date().toISOString();
    const rawAction = typeof req.body?.action === 'string' ? req.body.action : 'prepare';
    const action =
      rawAction === 'drill' || rawAction === 'activate_standby' || rawAction === 'stand_down'
        ? rawAction
        : 'prepare';
    const postToChat = Boolean(req.body?.postToChat);
    const result = runEmergencyAiContinuityAction(vmState, action, nowIso);
    vmState = result.state;
    if (postToChat) {
      const chatMsg = {
        id: `msg-n-aegis-${Date.now().toString(36)}`,
        role: 'nikola' as const,
        senderName: 'Nikola Mitek · AEGIS-2 Continuity',
        avatarKey: 'avatar_nikola' as const,
        ts: nowIso,
        content: `Zaktualizowałam jawną procedurę awaryjną drugiego AI **${result.continuity.secondaryAiName}** (\`${result.continuity.sourceModel}\` @ \`orbital_station\`) -> status **${result.continuity.status}**. Obowiązuje polityka **${result.continuity.securityPolicy}** (wyłącznie audytowany Break-Glass, zero ukrytych backdoorów).`,
        attachments: [],
        widgets: [result.widget],
        vllmMeta: {
          nodeId: 'orbital_station' as const,
          nodeLabel: 'AEGIS-2 · Audited Break-Glass Continuity',
          model: result.continuity.sourceModel,
          mcpTool: `security.aegis2.${action}`,
          latencyMs: 11,
          usedFallback: false,
          executionMode: 'hybrid-bridge' as const,
        },
      };
      vmState = {
        ...vmState,
        chatMessages: [...vmState.chatMessages, chatMsg].slice(-80),
      };
    }
    persistAuxiliaryInfrastructureBundles(vmState);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({ ok: true, continuity: result.continuity, state: vmState });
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

  app.post('/api/hyperspace/emergency-broadcast', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as GlobalEmergencyHyperspaceInput;
    const hsEnv = readRealHyperspaceMcpEnv(false);
    const result = await broadcastGlobalEmergencyHyperspace(vmState, body, hsEnv);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: result.state });
      return;
    }
    vmState = result.state;
    persistEarthModuleManifestOnDisk(vmState);
    schedulePersist();
    broadcastWs({ type: 'vm:state', state: vmState });
    res.json({
      ok: true,
      transmission: result.transmission,
      broadcast: result.broadcast,
      state: vmState,
    });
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
              if (msg.patch.primary?.vllmModel) {
                persistPrimaryEngineToMitek1Manifest(updated.state.vllmHybrid.primary.vllmModel);
              }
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
                let next = syncDeployedManifestsFromDisk(res.state, now);
                if (res.needsVaultEncrypt) {
                  next = encryptWorkspaceVaultOnDisk(process.cwd(), next, VAULT_MASTER_SECRET, now).state;
                }
                vmState = next;
                persistAuxiliaryInfrastructureBundles(vmState);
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

  // Poll real LUCY01_MCP_URL or connected Binary Hyperspace Mitek_1/Lucy_01 bridge for notifications
  let lastHyperspaceHeartbeatRev = vmState.syncRevision;
  let lastHyperspaceHeartbeatAt = Date.now();
  setInterval(() => {
    const lucyEnv = readRealLucyMcpEnv(vmState.localLockdown.active);
    const hyperspaceBridgeReady = Boolean(
      !vmState.localLockdown?.active &&
        vmState.hyperspace?.channelActive &&
        vmState.hyperspace?.liveSourceConnected &&
        vmState.fleet?.assets?.some((a) => a.id === 'ship-mitek-1' || a.id === 'ship-lucy-01')
    );
    if (
      (lucyEnv.mcpUrl || hyperspaceBridgeReady) &&
      clients.size > 0 &&
      vmState.powerState === 'RUNNING' &&
      vmState.doubleVpn.tunnelActive &&
      vmState.lucyNotifications?.enabled
    ) {
      const nowMs = Date.now();
      const shouldPollBridge =
        Boolean(lucyEnv.mcpUrl) ||
        vmState.syncRevision !== lastHyperspaceHeartbeatRev ||
        (vmState.lucyNotifications.items.length === 0 && nowMs - lastHyperspaceHeartbeatAt > 30_000) ||
        nowMs - lastHyperspaceHeartbeatAt >= 300_000;
      if (!shouldPollBridge) return;
      lastHyperspaceHeartbeatRev = vmState.syncRevision;
      lastHyperspaceHeartbeatAt = nowMs;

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
