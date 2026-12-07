import type {
  LucyInfraNotification,
  LucyInfraNotificationsState,
  LucyInfraSeverity,
  LucyInfraSubsystem,
  NikolaChatMessage,
  VmEventLogEntry,
  VmTransmissionState,
} from '../types/transmission';
import { callRealMcpTool } from './realMcpBridge';

export const LUCY_SUBSYSTEM_LABELS: Record<LucyInfraSubsystem, string> = {
  reactor: 'Zasilanie i reaktor Lucy_01',
  propulsion: 'Napęd i nawigacja Lucy_01',
  sensors: 'Sensory Lucy_01',
  vllm_cluster: 'Klaster vLLM (Lucy_01)',
  double_vpn: 'Mostek Double VPN · Firewall',
  hull_shields: 'Integralność i osłony Lucy_01',
  orbital_relay: 'Przekaźnik orbital_station ↔ Lucy_01',
  fleet_mesh: 'Siatka infrastruktury Lucy_01',
};

export const LUCY_SUBSYSTEM_MCP_TOOLS: Record<LucyInfraSubsystem, string> = {
  reactor: 'mcp.lucy01.reactor.telemetry',
  propulsion: 'mcp.lucy01.nav.vector',
  sensors: 'mcp.lucy01.sensors.sweep',
  vllm_cluster: 'mcp.lucy01.vllm.health',
  double_vpn: 'mcp.lucy01.security.double_vpn',
  hull_shields: 'mcp.lucy01.hull.integrity',
  orbital_relay: 'mcp.lucy01.relay.link',
  fleet_mesh: 'mcp.lucy01.fleet.mesh_sync',
};

const VALID_SUBSYSTEMS = new Set<LucyInfraSubsystem>(
  Object.keys(LUCY_SUBSYSTEM_LABELS) as LucyInfraSubsystem[]
);
const VALID_SEVERITIES = new Set<LucyInfraSeverity>(['info', 'warn', 'critical']);

export interface LucyNotificationInput {
  subsystem: LucyInfraSubsystem;
  severity: LucyInfraSeverity;
  title: string;
  summary: string;
  metricsSnapshot?: string;
  mcpTool?: string;
  postToChat?: boolean;
}

function makeNotifId(prefix = 'lucy-ntf'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function buildSshRoute(state?: Pick<VmTransmissionState, 'vllmHybrid'>): string {
  const fb = state?.vllmHybrid?.fallback;
  const target = fb?.sshTarget || 'bridge@lucy-01.fleet.internal:2222';
  const port = fb?.sshTunnelPort || 8001;
  return /:\d+$/.test(target) ? `ssh://${target} (tunel :${port})` : `ssh://${target}:${port}`;
}

function buildMcpEndpoint(state?: Pick<VmTransmissionState, 'vllmHybrid'>): string {
  return state?.vllmHybrid?.fallback?.mcpEndpoint || 'ssh+mcp://lucy_01/vm-exec-fallback';
}

export function createChatMessageFromLucyNotification(
  notif: LucyInfraNotification
): NikolaChatMessage {
  const msgId = notif.chatMessageId || `chat-${notif.id}`;
  return {
    id: msgId,
    role: 'system',
    senderName: `Flagowiec Lucy_01 · ${notif.subsystemLabel}`,
    avatarKey: 'avatar_lucy_ship',
    ts: notif.ts,
    content: `${notif.title}\n${notif.summary}`,
    attachments: [],
    widgets: [],
    notificationMeta: {
      notificationId: notif.id,
      flagship: 'Lucy_01',
      subsystem: notif.subsystem,
      subsystemLabel: notif.subsystemLabel,
      severity: notif.severity,
      title: notif.title,
      metricsSnapshot: notif.metricsSnapshot,
      sshRoute: notif.sshRoute,
      mcpTool: notif.mcpTool,
      visibleToAi: true,
    },
  };
}

/**
 * Initializes Lucy_01 notifications with ZERO hardcoded fake alerts.
 * Real alerts arrive strictly from LUCY01_MCP_URL or POST /api/lucy/notifications/ingest.
 */
export function createInitialLucyNotificationsState(
  _nowIso = new Date().toISOString(),
  sshTarget = 'bridge@lucy-01.fleet.internal:2222',
  mcpEndpoint = 'ssh+mcp://lucy_01/vm-exec-fallback',
  liveSourceConfigured = false
): LucyInfraNotificationsState {
  return {
    enabled: true,
    autoPostToChat: true,
    sshTarget,
    mcpEndpoint,
    liveSourceConfigured,
    liveSourceConnected: false,
    lastConnectionError: null,
    totalReceived: 0,
    unreadCount: 0,
    lastPollAt: null,
    items: [],
  };
}

export function createInitialLucyNotificationChatMessages(
  lucyState: LucyInfraNotificationsState
): NikolaChatMessage[] {
  return lucyState.items
    .filter((item) => item.postedToChat)
    .map((item) => createChatMessageFromLucyNotification(item));
}

export function ingestLucyInfraNotification(
  state: VmTransmissionState,
  input: LucyNotificationInput,
  nowIso = new Date().toISOString()
): { ok: true; state: VmTransmissionState; notification: LucyInfraNotification } | { ok: false; error: string } {
  if (!VALID_SUBSYSTEMS.has(input.subsystem)) {
    return { ok: false, error: `Nieprawidłowy podsystem Lucy_01: ${String(input.subsystem)}` };
  }
  if (!VALID_SEVERITIES.has(input.severity)) {
    return { ok: false, error: `Nieprawidłowy poziom powiadomienia: ${String(input.severity)}` };
  }
  const title = (input.title || '').trim().slice(0, 140);
  const summary = (input.summary || '').trim().slice(0, 600);
  if (!title || !summary) {
    return { ok: false, error: 'Powiadomienie Lucy_01 wymaga tytułu i opisu.' };
  }

  const currentLucy =
    state.lucyNotifications ??
    createInitialLucyNotificationsState(
      nowIso,
      state.vllmHybrid.fallback.sshTarget,
      state.vllmHybrid.fallback.mcpEndpoint
    );

  const shouldPost =
    typeof input.postToChat === 'boolean' ? input.postToChat : currentLucy.autoPostToChat;

  const id = makeNotifId('lucy-ntf');
  const chatMessageId = shouldPost ? `chat-${id}` : undefined;
  const sshRoute = buildSshRoute(state);
  const mcpEndpoint = buildMcpEndpoint(state);
  const notification: LucyInfraNotification = {
    id,
    ts: nowIso,
    flagship: 'Lucy_01',
    subsystem: input.subsystem,
    subsystemLabel: LUCY_SUBSYSTEM_LABELS[input.subsystem],
    severity: input.severity,
    title,
    summary,
    metricsSnapshot: (input.metricsSnapshot || 'SSH+MCP').trim().slice(0, 160),
    sshRoute,
    mcpTool: (input.mcpTool || LUCY_SUBSYSTEM_MCP_TOOLS[input.subsystem]).trim().slice(0, 96),
    mcpEndpoint,
    acknowledged: false,
    postedToChat: shouldPost,
    chatMessageId,
  };

  const nextItems = [notification, ...currentLucy.items].slice(0, 30);
  const nextUnread = nextItems.filter((item) => !item.acknowledged).length;

  const nextChatMessages = shouldPost
    ? [...state.chatMessages, createChatMessageFromLucyNotification(notification)].slice(-80)
    : state.chatMessages;

  const logLevel: VmEventLogEntry['level'] =
    notification.severity === 'critical'
      ? 'error'
      : notification.severity === 'warn'
        ? 'warn'
        : 'info';

  const logEntry: VmEventLogEntry = {
    id: makeNotifId('log-lucy'),
    ts: nowIso,
    level: logLevel,
    category: 'fleet',
    message: `[Lucy_01 SSH+MCP · ${notification.mcpTool}] ${notification.title}`,
  };

  return {
    ok: true,
    notification,
    state: {
      ...state,
      lucyNotifications: {
        ...currentLucy,
        sshTarget: state.vllmHybrid.fallback.sshTarget,
        mcpEndpoint,
        totalReceived: currentLucy.totalReceived + 1,
        unreadCount: nextUnread,
        lastPollAt: nowIso,
        items: nextItems,
      },
      chatMessages: nextChatMessages,
      eventLog: [logEntry, ...state.eventLog].slice(0, 100),
    },
  };
}

/**
 * Polls REAL notifications from a configured LUCY01_MCP_URL server.
 * Never fabricates fake alerts when LUCY01_MCP_URL is not configured or unreachable.
 */
export async function pollLucyFlagshipInfrastructure(
  state: VmTransmissionState,
  scope: 'next' | 'all' = 'next',
  options?: {
    mcpUrl?: string;
    apiKey?: string;
    nowIso?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<
  | { ok: true; state: VmTransmissionState; added: LucyInfraNotification[] }
  | { ok: false; state: VmTransmissionState; added: LucyInfraNotification[]; error: string; configured: boolean }
> {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const current =
    state.lucyNotifications ??
    createInitialLucyNotificationsState(
      nowIso,
      state.vllmHybrid.fallback.sshTarget,
      state.vllmHybrid.fallback.mcpEndpoint,
      Boolean(options?.mcpUrl?.trim())
    );

  const rpc = await callRealMcpTool<{ notifications?: LucyNotificationInput[] }>({
    endpointUrl: options?.mcpUrl,
    apiKey: options?.apiKey,
    toolName: 'mcp.lucy01.notifications.poll',
    args: { scope },
    airGapActive: Boolean(state.localLockdown?.active),
    fetchImpl: options?.fetchImpl,
  });

  if (!rpc.ok) {
    const errorMsg = !rpc.configured
      ? 'Brak skonfigurowanego realnego endpointu LUCY01_MCP_URL — wyłączono generowanie fikcyjnych powiadomień.'
      : rpc.error || 'Nie udało się pobrać powiadomień z LUCY01_MCP_URL.';
    return {
      ok: false,
      configured: rpc.configured,
      added: [],
      error: errorMsg,
      state: {
        ...state,
        lucyNotifications: {
          ...current,
          liveSourceConfigured: rpc.configured,
          liveSourceConnected: false,
          lastConnectionError: errorMsg,
        },
      },
    };
  }

  const incoming = Array.isArray(rpc.data?.notifications)
    ? rpc.data.notifications
    : Array.isArray(rpc.data)
      ? (rpc.data as LucyNotificationInput[])
      : [];

  let nextState: VmTransmissionState = {
    ...state,
    lucyNotifications: {
      ...current,
      liveSourceConfigured: true,
      liveSourceConnected: true,
      lastConnectionError: null,
      lastPollAt: nowIso,
    },
  };

  const added: LucyInfraNotification[] = [];
  for (const item of incoming) {
    const res = ingestLucyInfraNotification(nextState, item, nowIso);
    if (res.ok) {
      nextState = res.state;
      added.push(res.notification);
    }
  }

  return { ok: true, state: nextState, added };
}

export function updateLucyNotificationsConfig(
  state: VmTransmissionState,
  patch: {
    enabled?: boolean;
    autoPostToChat?: boolean;
    ackAll?: boolean;
    ackId?: string;
  },
  nowIso = new Date().toISOString()
): VmTransmissionState {
  const current =
    state.lucyNotifications ??
    createInitialLucyNotificationsState(
      nowIso,
      state.vllmHybrid.fallback.sshTarget,
      state.vllmHybrid.fallback.mcpEndpoint
    );

  let nextItems = current.items;
  if (patch.ackAll) {
    nextItems = nextItems.map((item) => ({ ...item, acknowledged: true }));
  } else if (patch.ackId) {
    nextItems = nextItems.map((item) =>
      item.id === patch.ackId ? { ...item, acknowledged: true } : item
    );
  }

  return {
    ...state,
    lucyNotifications: {
      ...current,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
      autoPostToChat:
        typeof patch.autoPostToChat === 'boolean' ? patch.autoPostToChat : current.autoPostToChat,
      items: nextItems,
      unreadCount: nextItems.filter((item) => !item.acknowledged).length,
    },
  };
}

export function formatLucyNotificationsForAiContext(state: VmTransmissionState): string {
  const lucy = state.lucyNotifications;
  if (!lucy || lucy.items.length === 0) {
    return `Kanał powiadomień Lucy_01 (SSH+MCP): BRAK odebranych realnych powiadomień (LUCY01_MCP_URL skonfigurowane: ${lucy?.liveSourceConfigured ? 'TAK' : 'NIE'}). NIE wymyślaj żadnych fikcyjnych alertów.`;
  }

  const recent = lucy.items.slice(0, 12);
  const lines = recent.map((item, idx) => {
    const sev =
      item.severity === 'critical'
        ? 'KRYTYCZNY'
        : item.severity === 'warn'
          ? 'OSTRZEŻENIE'
          : 'INFO';
    const timeStr = item.ts.slice(11, 19);
    const ack = item.acknowledged ? 'potwierdzone' : 'nowe';
    return `${idx + 1}. [${sev} | ${timeStr} UTC | ${ack}] ${item.subsystemLabel} — "${item.title}": ${item.summary} (metryki: ${item.metricsSnapshot}; kanał: ${item.sshRoute} / ${item.mcpTool})`;
  });

  return [
    `Kanał powiadomień Lucy_01 (SSH+MCP): odebrano ${lucy.totalReceived} realnych zdarzeń (nieprzeczytane: ${lucy.unreadCount}):`,
    ...lines,
  ].join('\n');
}
