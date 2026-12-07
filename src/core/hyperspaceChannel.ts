import type {
  HyperspaceChannelState,
  HyperspaceDialogueEntry,
  HyperspacePriority,
  HyperspaceRescueMission,
  HyperspaceTransmission,
  VmEventLogEntry,
  VmTransmissionState,
} from '../types/transmission';
import { applyFleetCommand } from './fleetSolarMap';
import { ingestLucyInfraNotification } from './lucyInfraNotifications';
import { callRealMcpTool } from './realMcpBridge';

export interface RealHyperspaceMcpConfig {
  mcpUrl?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface RealHyperspaceTransmissionInput {
  id?: string;
  ts?: string;
  callsign: string;
  senderName: string;
  originSector: string;
  targetPlanetId?: string;
  orbitAu?: number;
  frequencyThz?: string;
  signalStrengthDb?: number;
  priority?: HyperspacePriority;
  title: string;
  message: string;
  sshRoute?: string;
  mcpTool?: string;
}

export interface RealHyperspaceReplyInput {
  sender?: 'remote' | 'rescue_team';
  senderLabel: string;
  text: string;
  sshMcpRoute?: string;
  mcpTool?: string;
  ts?: string;
}

const VALID_PRIORITIES = new Set<HyperspacePriority>(['distress', 'urgent', 'open', 'encrypted']);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function buildOrbitalSshRoute(state?: Pick<VmTransmissionState, 'vllmHybrid'>): string {
  const prim = state?.vllmHybrid?.primary;
  const target = prim?.sshTarget || 'operator@orbital-station.internal:22';
  const port = prim?.sshTunnelPort || 8000;
  return /:\d+$/.test(target) ? `ssh://${target} (tunel :${port})` : `ssh://${target}:${port}`;
}

/**
 * Initializes the Global Hyperspace Transmissions channel with ZERO fake/hardcoded transmissions.
 * Real signals arrive strictly via a live MCP endpoint (HYPERSPACE_MCP_URL / ORBITAL_MCP_URL)
 * or real push ingestion (POST /api/hyperspace/ingest).
 */
export function createInitialHyperspaceState(
  _nowIso = new Date().toISOString(),
  sshTarget = 'operator@orbital-station.internal:22',
  mcpEndpoint = 'ssh+mcp://orbital_station/hyperspace-global',
  liveSourceConfigured = false
): HyperspaceChannelState {
  return {
    channelActive: true,
    stationOrigin: 'orbital_station',
    sshTarget,
    mcpEndpoint,
    liveSourceConfigured,
    liveSourceConnected: false,
    lastConnectionError: null,
    selectedTransmissionId: '',
    totalReceived: 0,
    rescueMissionsDispatched: 0,
    lastScanAt: null,
    transmissions: [],
  };
}

/**
 * Validates and ingests a genuine incoming hyperspace transmission received from
 * an external MCP server or real webhook bridge.
 */
export function ingestRealHyperspaceTransmission(
  state: VmTransmissionState,
  input: RealHyperspaceTransmissionInput,
  nowIso = new Date().toISOString()
):
  | { ok: true; state: VmTransmissionState; transmission: HyperspaceTransmission }
  | { ok: false; error: string } {
  if (state.localLockdown?.active) {
    return {
      ok: false,
      error:
        'Tryb Flota lokalnie (Air-Gap) jest aktywny — przyjmowanie zewnętrznych transmisji jest zablokowane przez firewall.',
    };
  }

  const callsign = (input.callsign || '').trim().slice(0, 48);
  const senderName = (input.senderName || '').trim().slice(0, 120);
  const originSector = (input.originSector || '').trim().slice(0, 120);
  const title = (input.title || '').trim().slice(0, 160);
  const message = (input.message || '').trim().slice(0, 2000);

  if (!callsign || !senderName || !message) {
    return {
      ok: false,
      error: 'Realna transmisja wymaga pól: callsign, senderName oraz message.',
    };
  }

  const priority: HyperspacePriority =
    input.priority && VALID_PRIORITIES.has(input.priority) ? input.priority : 'open';
  const ts = typeof input.ts === 'string' && input.ts.trim() ? input.ts.trim() : nowIso;
  const sshRoute = (input.sshRoute || buildOrbitalSshRoute(state)).trim().slice(0, 180);
  const mcpTool = (input.mcpTool || 'mcp.orbital.hyperspace.rx').trim().slice(0, 96);
  const id = (input.id || makeId('hs-real')).trim().slice(0, 64);

  const current =
    state.hyperspace ??
    createInitialHyperspaceState(
      nowIso,
      state.vllmHybrid.primary.sshTarget,
      state.vllmHybrid.primary.mcpEndpoint
    );

  // Deduplicate by ID if already ingested
  const existing = current.transmissions.find((t) => t.id === id);
  if (existing) {
    return { ok: true, state, transmission: existing };
  }

  const transmission: HyperspaceTransmission = {
    id,
    ts,
    callsign,
    senderName,
    originSector: originSector || 'Sektor nieokreślony',
    targetPlanetId: (input.targetPlanetId || 'earth').trim().slice(0, 40),
    orbitAu: typeof input.orbitAu === 'number' && Number.isFinite(input.orbitAu) ? input.orbitAu : 1.0,
    frequencyThz: (input.frequencyThz || 'brak pomiaru częstotliwości').trim().slice(0, 64),
    signalStrengthDb:
      typeof input.signalStrengthDb === 'number' && Number.isFinite(input.signalStrengthDb)
        ? input.signalStrengthDb
        : 0,
    priority,
    title: title || `Transmisja od ${callsign}`,
    message,
    sshRoute,
    mcpTool,
    dialogue: [
      {
        id: makeId('hs-dlg'),
        ts,
        sender: 'remote',
        senderLabel: `${senderName} (${callsign})`,
        text: message,
        sshMcpRoute: sshRoute,
        mcpTool,
      },
    ],
    rescueMission: null,
    visibleToAi: true,
  };

  const logEntry: VmEventLogEntry = {
    id: makeId('evt-hs-rx'),
    ts: nowIso,
    level: priority === 'distress' ? 'warn' : 'info',
    category: 'fleet',
    message: `[Hiperprzestrzeń RX] Odebrano realną transmisję od ${callsign}: "${transmission.title}"`,
  };

  const nextState: VmTransmissionState = {
    ...state,
    hyperspace: {
      ...current,
      liveSourceConnected: true,
      lastConnectionError: null,
      selectedTransmissionId: transmission.id,
      totalReceived: current.totalReceived + 1,
      lastScanAt: nowIso,
      transmissions: [transmission, ...current.transmissions].slice(0, 40),
    },
    eventLog: [logEntry, ...state.eventLog].slice(0, 100),
  };

  return { ok: true, state: nextState, transmission };
}

/**
 * Appends a genuine incoming reply from the remote party to an existing transmission thread.
 */
export function ingestRealHyperspaceReply(
  state: VmTransmissionState,
  transmissionId: string,
  input: RealHyperspaceReplyInput,
  nowIso = new Date().toISOString()
):
  | { ok: true; state: VmTransmissionState; entry: HyperspaceDialogueEntry }
  | { ok: false; error: string } {
  const hs = state.hyperspace;
  const target = hs?.transmissions.find((t) => t.id === transmissionId);
  if (!target) {
    return { ok: false, error: `Nie znaleziono transmisji o ID: ${transmissionId}` };
  }
  const text = (input.text || '').trim().slice(0, 2000);
  if (!text) {
    return { ok: false, error: 'Treść odebranej odpowiedzi nie może być pusta.' };
  }

  const sshRoute = (input.sshMcpRoute || buildOrbitalSshRoute(state)).trim().slice(0, 180);
  const entry: HyperspaceDialogueEntry = {
    id: makeId('hs-rx'),
    ts: input.ts || nowIso,
    sender: input.sender === 'rescue_team' ? 'rescue_team' : 'remote',
    senderLabel: (input.senderLabel || `${target.senderName} (${target.callsign})`).trim().slice(0, 120),
    text,
    sshMcpRoute: sshRoute,
    mcpTool: (input.mcpTool || 'mcp.orbital.hyperspace.rx').trim().slice(0, 96),
  };

  const nextTransmissions = hs.transmissions.map((t) =>
    t.id === transmissionId ? { ...t, dialogue: [...t.dialogue, entry].slice(-50) } : t
  );

  return {
    ok: true,
    entry,
    state: {
      ...state,
      hyperspace: {
        ...hs,
        liveSourceConnected: true,
        lastConnectionError: null,
        transmissions: nextTransmissions,
      },
    },
  };
}

/**
 * Queries a REAL configured MCP server (HYPERSPACE_MCP_URL or ORBITAL_MCP_URL) for incoming transmissions.
 * Never invents fake transmissions when no real server is configured or reachable.
 */
export async function syncHyperspaceFromRealMcp(
  state: VmTransmissionState,
  config: RealHyperspaceMcpConfig = {},
  nowIso = new Date().toISOString()
): Promise<
  | { ok: true; state: VmTransmissionState; added: HyperspaceTransmission[] }
  | { ok: false; state: VmTransmissionState; error: string; configured: boolean }
> {
  const current =
    state.hyperspace ??
    createInitialHyperspaceState(
      nowIso,
      state.vllmHybrid.primary.sshTarget,
      state.vllmHybrid.primary.mcpEndpoint,
      Boolean(config.mcpUrl?.trim())
    );

  const rpc = await callRealMcpTool<{ transmissions?: RealHyperspaceTransmissionInput[] }>({
    endpointUrl: config.mcpUrl,
    apiKey: config.apiKey,
    toolName: 'mcp.orbital.hyperspace.scan',
    args: { stationOrigin: 'orbital_station' },
    airGapActive: Boolean(state.localLockdown?.active),
    fetchImpl: config.fetchImpl,
  });

  if (!rpc.ok) {
    const errorMsg = !rpc.configured
      ? 'Brak podłączonego realnego źródła transmisji (HYPERSPACE_MCP_URL / ORBITAL_MCP_URL). Tryb bez symulacji: nie generuję fałszywych transmisji.'
      : rpc.error || 'Nie udało się pobrać realnych transmisji ze stacji orbital_station.';
    const nextState: VmTransmissionState = {
      ...state,
      hyperspace: {
        ...current,
        liveSourceConfigured: rpc.configured,
        liveSourceConnected: false,
        lastConnectionError: errorMsg,
      },
    };
    return { ok: false, state: nextState, error: errorMsg, configured: rpc.configured };
  }

  const rawList = Array.isArray(rpc.data?.transmissions)
    ? rpc.data.transmissions
    : Array.isArray(rpc.data)
      ? (rpc.data as RealHyperspaceTransmissionInput[])
      : [];

  let nextState: VmTransmissionState = {
    ...state,
    hyperspace: {
      ...current,
      liveSourceConfigured: true,
      liveSourceConnected: true,
      lastConnectionError: null,
      lastScanAt: nowIso,
    },
  };

  const added: HyperspaceTransmission[] = [];
  for (const item of rawList) {
    const ingested = ingestRealHyperspaceTransmission(nextState, item, nowIso);
    if (ingested.ok && !current.transmissions.some((t) => t.id === ingested.transmission.id)) {
      nextState = ingested.state;
      added.push(ingested.transmission);
    }
  }

  return { ok: true, state: nextState, added };
}

/**
 * Sends a real operator dialogue message over the configured MCP bridge.
 * Never fabricates an AI-roleplayed remote crew reply.
 */
export async function sendHyperspaceDialogueReply(
  state: VmTransmissionState,
  transmissionId: string,
  operatorText: string,
  options?: RealHyperspaceMcpConfig & { nowIso?: string }
): Promise<
  | {
      ok: true;
      state: VmTransmissionState;
      operatorEntry: HyperspaceDialogueEntry;
      remoteEntry: HyperspaceDialogueEntry | null;
    }
  | { ok: false; state: VmTransmissionState; error: string; configured: boolean }
> {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  if (state.localLockdown?.active) {
    return {
      ok: false,
      state,
      configured: Boolean(options?.mcpUrl?.trim()),
      error:
        'Tryb Flota lokalnie (Air-Gap) jest aktywny — nadawanie odpowiedzi zewnętrznych jest zablokowane przez firewall.',
    };
  }

  const hs = state.hyperspace;
  const target = hs?.transmissions.find((t) => t.id === transmissionId);
  if (!target) {
    return {
      ok: false,
      state,
      configured: Boolean(options?.mcpUrl?.trim()),
      error: `Nie znaleziono transmisji o ID: ${transmissionId}`,
    };
  }

  const trimmed = (operatorText || '').trim();
  if (!trimmed || trimmed.length > 1000) {
    return {
      ok: false,
      state,
      configured: Boolean(options?.mcpUrl?.trim()),
      error: 'Wiadomość w kanale hiperprzestrzeni musi zawierać od 1 do 1000 znaków.',
    };
  }

  const rpc = await callRealMcpTool<{
    delivered?: boolean;
    remoteReply?: RealHyperspaceReplyInput;
  }>({
    endpointUrl: options?.mcpUrl,
    apiKey: options?.apiKey,
    toolName: 'mcp.orbital.hyperspace.tx',
    args: {
      transmissionId,
      callsign: target.callsign,
      text: trimmed,
    },
    airGapActive: Boolean(state.localLockdown?.active),
    fetchImpl: options?.fetchImpl,
  });

  if (!rpc.ok) {
    const errorMsg = !rpc.configured
      ? 'Brak podłączonego realnego mostka MCP (HYPERSPACE_MCP_URL / ORBITAL_MCP_URL) — wiadomość nie została wysłana na zewnątrz i nie wygenerowano fałszywej odpowiedzi.'
      : rpc.error || 'Nie udało się wysłać odpowiedzi przez serwer MCP.';
    return {
      ok: false,
      configured: rpc.configured,
      error: errorMsg,
      state: {
        ...state,
        hyperspace: {
          ...hs,
          liveSourceConfigured: rpc.configured,
          liveSourceConnected: false,
          lastConnectionError: errorMsg,
        },
      },
    };
  }

  const sshRoute = buildOrbitalSshRoute(state);
  const operatorEntry: HyperspaceDialogueEntry = {
    id: makeId('hs-op'),
    ts: nowIso,
    sender: 'operator',
    senderLabel: 'Operator @ orbital_station (SSH+MCP)',
    text: trimmed,
    sshMcpRoute: sshRoute,
    mcpTool: 'mcp.orbital.hyperspace.tx',
  };

  let nextTransmissions = hs.transmissions.map((t) =>
    t.id === transmissionId
      ? { ...t, dialogue: [...t.dialogue, operatorEntry].slice(-50) }
      : t
  );

  let remoteEntry: HyperspaceDialogueEntry | null = null;
  if (rpc.data?.remoteReply && typeof rpc.data.remoteReply.text === 'string' && rpc.data.remoteReply.text.trim()) {
    remoteEntry = {
      id: makeId('hs-rem'),
      ts: rpc.data.remoteReply.ts || nowIso,
      sender: 'remote',
      senderLabel: rpc.data.remoteReply.senderLabel || `${target.senderName} (${target.callsign})`,
      text: rpc.data.remoteReply.text.trim().slice(0, 2000),
      sshMcpRoute: rpc.data.remoteReply.sshMcpRoute || sshRoute,
      mcpTool: rpc.data.remoteReply.mcpTool || 'mcp.orbital.hyperspace.rx',
    };
    nextTransmissions = nextTransmissions.map((t) =>
      t.id === transmissionId
        ? { ...t, dialogue: [...t.dialogue, remoteEntry!].slice(-50) }
        : t
    );
  }

  const logEntry: VmEventLogEntry = {
    id: makeId('evt-hs-tx'),
    ts: nowIso,
    level: 'info',
    category: 'fleet',
    message: `[Hiperprzestrzeń TX] Wysłano realną odpowiedź do ${target.callsign} przez MCP (${trimmed.slice(0, 60)})`,
  };

  const nextState: VmTransmissionState = {
    ...state,
    hyperspace: {
      ...hs,
      liveSourceConfigured: true,
      liveSourceConnected: true,
      lastConnectionError: null,
      selectedTransmissionId: transmissionId,
      transmissions: nextTransmissions,
    },
    eventLog: [logEntry, ...state.eventLog].slice(0, 100),
  };

  return { ok: true, state: nextState, operatorEntry, remoteEntry };
}

/**
 * Dispatches a rescue mission strictly through a real configured MCP endpoint.
 * Never fabricates a rescue confirmation when no live MCP bridge is connected.
 */
export async function dispatchHyperspaceRescueMission(
  state: VmTransmissionState,
  transmissionId: string,
  preferredShipId?: string,
  options?: RealHyperspaceMcpConfig & { nowIso?: string }
): Promise<
  | { ok: true; state: VmTransmissionState; mission: HyperspaceRescueMission }
  | { ok: false; state: VmTransmissionState; error: string; configured: boolean }
> {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  if (state.localLockdown?.active) {
    return {
      ok: false,
      state,
      configured: Boolean(options?.mcpUrl?.trim()),
      error:
        'Tryb Flota lokalnie (Air-Gap) jest aktywny — wysłanie zewnętrznego rozkazu ratunkowego jest zablokowane przez firewall.',
    };
  }

  const hs = state.hyperspace;
  const target = hs?.transmissions.find((t) => t.id === transmissionId);
  if (!target) {
    return {
      ok: false,
      state,
      configured: Boolean(options?.mcpUrl?.trim()),
      error: `Nie znaleziono transmisji dla misji ratunkowej: ${transmissionId}`,
    };
  }

  const rpc = await callRealMcpTool<{
    missionId?: string;
    assignedShipId?: string;
    assignedShipName?: string;
    assignedCallsign?: string;
    etaMinutes?: number;
    note?: string;
  }>({
    endpointUrl: options?.mcpUrl,
    apiKey: options?.apiKey,
    toolName: 'mcp.orbital.rescue.dispatch',
    args: {
      transmissionId,
      callsign: target.callsign,
      originSector: target.originSector,
      preferredShipId: preferredShipId || null,
    },
    airGapActive: Boolean(state.localLockdown?.active),
    fetchImpl: options?.fetchImpl,
  });

  if (!rpc.ok) {
    const errorMsg = !rpc.configured
      ? 'Brak podłączonego realnego serwera MCP (HYPERSPACE_MCP_URL / ORBITAL_MCP_URL) — nie można wysłać prawdziwego rozkazu misji ratunkowej.'
      : rpc.error || 'Serwer MCP odrzucił dyspozycję misji ratunkowej.';
    return {
      ok: false,
      configured: rpc.configured,
      error: errorMsg,
      state: {
        ...state,
        hyperspace: {
          ...hs,
          liveSourceConfigured: rpc.configured,
          liveSourceConnected: false,
          lastConnectionError: errorMsg,
        },
      },
    };
  }

  const sshRoute = buildOrbitalSshRoute(state);
  const chosenShip =
    (rpc.data?.assignedShipId
      ? state.fleet.assets.find((a) => a.id === rpc.data?.assignedShipId)
      : undefined) ??
    (preferredShipId ? state.fleet.assets.find((a) => a.id === preferredShipId) : undefined);

  const mission: HyperspaceRescueMission = {
    missionId: rpc.data?.missionId || makeId('rescue'),
    dispatchedAt: nowIso,
    assignedShipId: rpc.data?.assignedShipId || chosenShip?.id || 'external-mcp-unit',
    assignedShipName: rpc.data?.assignedShipName || chosenShip?.name || 'Jednostka MCP',
    assignedCallsign: rpc.data?.assignedCallsign || chosenShip?.callsign || 'MCP-RESCUE',
    targetSector: target.originSector,
    targetPlanetId: target.targetPlanetId,
    etaMinutes:
      typeof rpc.data?.etaMinutes === 'number' && Number.isFinite(rpc.data.etaMinutes)
        ? rpc.data.etaMinutes
        : 0,
    status: 'dispatched',
    sshMcpRoute: sshRoute,
    mcpTool: 'mcp.orbital.rescue.dispatch',
    note:
      rpc.data?.note ||
      `Potwierdzono rozkaz ratunkowy przez serwer MCP dla ${target.callsign} (${target.originSector}).`,
  };

  let nextState = state;
  if (chosenShip) {
    const plotted = applyFleetCommand(
      state,
      {
        assetId: chosenShip.id,
        action: 'plot-course',
        targetPlanetId: target.targetPlanetId,
      },
      nowIso
    );
    if (plotted.ok) {
      nextState = plotted.state;
    }
  }

  const rescueEntry: HyperspaceDialogueEntry = {
    id: makeId('hs-rescue-dlg'),
    ts: nowIso,
    sender: 'rescue_team',
    senderLabel: `MISJA RATUNKOWA · ${mission.assignedShipName} (${mission.assignedCallsign})`,
    text: mission.note,
    sshMcpRoute: sshRoute,
    mcpTool: 'mcp.orbital.rescue.dispatch',
  };

  const nextTransmissions = hs.transmissions.map((t) =>
    t.id === transmissionId
      ? {
          ...t,
          rescueMission: mission,
          dialogue: [...t.dialogue, rescueEntry].slice(-50),
        }
      : t
  );

  nextState = {
    ...nextState,
    hyperspace: {
      ...hs,
      liveSourceConfigured: true,
      liveSourceConnected: true,
      lastConnectionError: null,
      selectedTransmissionId: transmissionId,
      rescueMissionsDispatched: hs.rescueMissionsDispatched + 1,
      transmissions: nextTransmissions,
    },
    eventLog: [
      {
        id: makeId('evt-rescue'),
        ts: nowIso,
        level: 'warn' as const,
        category: 'fleet' as const,
        message: `[MISJA RATUNKOWA MCP] ${mission.assignedShipName} -> ${target.callsign} (${target.originSector})`,
      },
      ...nextState.eventLog,
    ].slice(0, 100),
  };

  const chatAlert = ingestLucyInfraNotification(
    nextState,
    {
      subsystem: 'fleet_mesh',
      severity: 'warn',
      title: `Misja ratunkowa MCP: ${mission.assignedShipName} -> ${target.callsign}`,
      summary: mission.note,
      metricsSnapshot: `Misja ${mission.missionId} · cel ${target.callsign}`,
      mcpTool: 'mcp.orbital.rescue.dispatch',
      postToChat: true,
    },
    nowIso
  );
  if (chatAlert.ok) {
    nextState = chatAlert.state;
  }

  return { ok: true, state: nextState, mission };
}

export function formatHyperspaceTransmissionsForAiContext(state: VmTransmissionState): string {
  const hs = state.hyperspace;
  if (!hs || hs.transmissions.length === 0) {
    return `Kanał Globalny Hiperprzestrzeni (orbital_station · SSH+MCP): BRAK odebranych realnych transmisji (źródło MCP skonfigurowane: ${hs?.liveSourceConfigured ? 'TAK' : 'NIE'}, połączone: ${hs?.liveSourceConnected ? 'TAK' : 'NIE'}${hs?.lastConnectionError ? `, status: ${hs.lastConnectionError}` : ''}). ZAKAZ wymyślania jakichkolwiek fikcyjnych sygnałów SOS lub statków.`;
  }

  const lines = hs.transmissions.slice(0, 12).map((tx, idx) => {
    const prio =
      tx.priority === 'distress'
        ? 'SOS/MAYDAY'
        : tx.priority === 'urgent'
          ? 'PILNE'
          : tx.priority === 'encrypted'
            ? 'SZYFROWANE'
            : 'OTWARTE';
    const rescueStr = tx.rescueMission
      ? `MISJA RATUNKOWA AKTYWNA: ${tx.rescueMission.assignedShipName} (${tx.rescueMission.assignedCallsign})${tx.rescueMission.etaMinutes > 0 ? `, ETA ${tx.rescueMission.etaMinutes} min` : ''}`
      : 'brak wysłanej misji ratunkowej';
    const recentDlg = tx.dialogue
      .slice(-4)
      .map((d) => `    • [${d.senderLabel}]: ${d.text}`)
      .join('\n');
    return `${idx + 1}. [${prio} | ${tx.callsign} | ${tx.originSector} | ${tx.frequencyThz}] ${tx.senderName} — "${tx.title}" | ${rescueStr}\n${recentDlg}`;
  });

  return [
    `Kanał Globalny Hiperprzestrzeni (orbital_station · SSH+MCP): REALNE transmisje (${hs.transmissions.length} odebranych, ${hs.rescueMissionsDispatched} misji ratunkowych):`,
    ...lines,
  ].join('\n');
}
