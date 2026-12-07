import { useCallback, useEffect, useRef, useState } from 'react';
import { createInitialLucyNotificationChatMessages } from '../core/lucyInfraNotifications';
import { createInitialNikolaMessages } from '../core/nikolaChat';
import { createInitialVmState } from '../core/vmEngine';
import type {
  ChatSendPayload,
  DoubleVpnPatch,
  FleetCommandRequest,
  FleetScanRequest,
  GithubSyncDirection,
  HyperspaceEmergencyBroadcastRecord,
  HyperspaceEmergencyCarrierId,
  KeyInputEvent,
  PointerInputEvent,
  SubagentCommandExecutionRecord,
  SubagentNikolaStatusPayload,
  TransmissionEndpointConfig,
  VllmHybridPatch,
  VmNexusAttachMode,
  VmPowerAction,
  VmResourcePatch,
  VmTransmissionState,
  WorldRestorationDomain,
  WsClientMessage,
  WsServerMessage,
} from '../types/transmission';

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting';

export interface LiveTransmissionApi {
  state: VmTransmissionState;
  clientId: string | null;
  wsStatus: WsConnectionStatus;
  rttMs: number | null;
  syncing: boolean;
  chatSending: boolean;
  fleetScanning: boolean;
  lucyPolling: boolean;
  lockdownBusy: boolean;
  hyperspaceBusy: boolean;
  unlockBusy: boolean;
  proactiveBusy: boolean;
  githubSyncing: boolean;
  raidBusy: boolean;
  subagentStatus: SubagentNikolaStatusPayload | null;
  subagentBusy: boolean;
  worldRestorationBusy: boolean;
  syncNotice: string | null;
  errorMessage: string | null;
  clearError: () => void;
  sendCommand: (command: string) => Promise<void>;
  sendPower: (action: VmPowerAction) => Promise<void>;
  sendPointer: (input: PointerInputEvent) => void;
  sendKey: (input: KeyInputEvent) => void;
  sendChatMessage: (payload: ChatSendPayload) => Promise<{ ok: boolean; error?: string }>;
  clearChat: () => Promise<void>;
  pollLucyNotifications: (scope?: 'next' | 'all') => Promise<{ ok: boolean; error?: string }>;
  updateLucyNotificationsConfig: (patch: {
    enabled?: boolean;
    autoPostToChat?: boolean;
    ackAll?: boolean;
    ackId?: string;
  }) => Promise<void>;
  toggleLocalFleetLockdown: (active?: boolean) => Promise<{ ok: boolean; error?: string }>;
  scanHyperspace: () => Promise<{ ok: boolean; error?: string }>;
  replyHyperspace: (
    transmissionId: string,
    text: string
  ) => Promise<{ ok: boolean; error?: string }>;
  dispatchHyperspaceRescue: (
    transmissionId: string,
    shipId?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  broadcastEmergencyHyperspace: (payload: {
    title?: string;
    message: string;
    callsign?: string;
    severity?: 'distress' | 'urgent';
    targetScope?: string;
    preferredCarrier?: HyperspaceEmergencyCarrierId;
    emergencyOverride?: boolean;
  }) => Promise<{
    ok: boolean;
    broadcast?: HyperspaceEmergencyBroadcastRecord;
    error?: string;
  }>;
  scanFleet: (req: FleetScanRequest) => Promise<{ ok: boolean; error?: string }>;
  sendFleetCommand: (req: FleetCommandRequest) => Promise<{ ok: boolean; error?: string }>;
  updateEndpoint: (
    patch: Partial<TransmissionEndpointConfig>
  ) => Promise<{ ok: boolean; error?: string }>;
  updateVllmHybrid: (patch: VllmHybridPatch) => Promise<{ ok: boolean; error?: string }>;
  updateResources: (patch: VmResourcePatch) => Promise<{ ok: boolean; error?: string }>;
  updateDoubleVpn: (
    patch: DoubleVpnPatch
  ) => Promise<{ ok: boolean; blocked?: boolean; message?: string; error?: string }>;
  triggerSync: (reason?: string) => Promise<void>;
  unlockSystem: (reason?: string) => Promise<{ ok: boolean; error?: string }>;
  triggerProactiveNikola: () => Promise<{ ok: boolean; error?: string }>;
  syncGithub: (
    direction?: GithubSyncDirection,
    commitMessage?: string
  ) => Promise<{ ok: boolean; status?: string; message?: string; error?: string }>;
  updateGithubConfig: (patch: {
    repoName?: string;
    owner?: string;
    branch?: string;
    syncMode?: GithubSyncDirection;
    autoSyncOnSystemSync?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  syncRaidMirror: (reason?: string) => Promise<{ ok: boolean; error?: string }>;
  verifyRaidMirror: () => Promise<{ ok: boolean; parityMatch?: boolean; error?: string }>;
  updateRaidVmNode: (payload: {
    action: 'mode' | 'spawn';
    vmId?: string;
    mode?: VmNexusAttachMode;
  }) => Promise<{ ok: boolean; error?: string }>;
  saveSnapshot: (dataUrl: string, label?: string) => Promise<boolean>;
  deleteSnapshot: (id: string) => Promise<void>;
  refreshSubagentStatus: () => Promise<void>;
  executeSubagentCommand: (payload: {
    command: string;
    mode?: 'auto' | 'ai' | 'direct';
    runAsRoot?: boolean;
    postToChat?: boolean;
  }) => Promise<{
    ok: boolean;
    execution?: SubagentCommandExecutionRecord;
    error?: string;
  }>;
  dispatchWorldRestoration: (payload: {
    action: 'activate_all' | 'toggle' | 'boost' | 'create';
    initiativeId?: string;
    title?: string;
    domain?: WorldRestorationDomain;
    summary?: string;
    postToChat?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  infraActionBusy: boolean;
  reprocessPendingRoot: () => Promise<{ ok: boolean; processedCount?: number; error?: string }>;
  summonChatWidget: (
    kind: 'tabs' | 'poll' | 'checklist' | 'chart' | 'alexandria'
  ) => Promise<{ ok: boolean; error?: string }>;
  downloadAlexandriaArchive: (postToChat?: boolean) => Promise<{ ok: boolean; error?: string }>;
  encryptCryptoVault: () => Promise<{ ok: boolean; error?: string }>;
  verifyCryptoVault: () => Promise<{ ok: boolean; error?: string }>;
  triggerEmergencyAiAction: (
    action: 'prepare' | 'drill' | 'activate_standby' | 'stand_down',
    postToChat?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
}

function buildWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/live-transmission`;
}

export function useLiveTransmission(): LiveTransmissionApi {
  const [state, setState] = useState<VmTransmissionState>(() => {
    const initial = createInitialVmState();
    return {
      ...initial,
      chatMessages: [
        ...createInitialNikolaMessages(initial.lastSyncedAt),
        ...createInitialLucyNotificationChatMessages(initial.lucyNotifications),
      ],
    };
  });
  const [clientId, setClientId] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [chatSending, setChatSending] = useState(false);
  const [fleetScanning, setFleetScanning] = useState(false);
  const [lucyPolling, setLucyPolling] = useState(false);
  const [lockdownBusy, setLockdownBusy] = useState(false);
  const [hyperspaceBusy, setHyperspaceBusy] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [proactiveBusy, setProactiveBusy] = useState(false);
  const [githubSyncing, setGithubSyncing] = useState(false);
  const [raidBusy, setRaidBusy] = useState(false);
  const [subagentStatus, setSubagentStatus] = useState<SubagentNikolaStatusPayload | null>(null);
  const [subagentBusy, setSubagentBusy] = useState(false);
  const [worldRestorationBusy, setWorldRestorationBusy] = useState(false);
  const [infraActionBusy, setInfraActionBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const unmountedRef = useRef(false);

  const flashNotice = useCallback((text: string) => {
    setSyncNotice(text);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setSyncNotice(null);
    }, 3200);
  }, []);

  const sendWsMessage = useCallback((msg: WsClientMessage): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    unmountedRef.current = false;

    // Immediate REST hydration so first paint reflects authoritative server state
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!unmountedRef.current && data?.ok && data.state) {
          setState(data.state);
        }
      })
      .catch(() => {
        // WebSocket will hydrate once connected
      });

    fetch('/api/subagent/nikola/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!unmountedRef.current && data?.ok && data.subagent) {
          setSubagentStatus(data.subagent);
        }
      })
      .catch(() => {
        // Refreshable on demand
      });

    function connect(): void {
      if (unmountedRef.current) return;
      setWsStatus(reconnectAttemptRef.current === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) return;
        reconnectAttemptRef.current = 0;
        setWsStatus('connected');
        setErrorMessage(null);
        ws.send(JSON.stringify({ type: 'ping', t0: Date.now() } satisfies WsClientMessage));

        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
        }
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', t0: Date.now() } satisfies WsClientMessage));
          }
        }, 2500);
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current) return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'sync:init': {
            setClientId(msg.clientId);
            setState(msg.state);
            break;
          }
          case 'vm:frame': {
            setState((prev) => {
              const nextHistory = [...prev.telemetryHistory, msg.frame.sample];
              const trimmed =
                nextHistory.length > 48
                  ? nextHistory.slice(nextHistory.length - 48)
                  : nextHistory;
              return {
                ...prev,
                powerState: msg.frame.powerState,
                metrics: msg.frame.metrics,
                telemetryHistory: trimmed,
                cursor: msg.frame.cursor,
                windows: msg.frame.windows,
                activeInputBuffer: msg.frame.activeInputBuffer,
              };
            });
            break;
          }
          case 'vm:state': {
            setState(msg.state);
            break;
          }
          case 'system:sync': {
            setState(msg.state);
            setSyncing(false);
            flashNotice(`Zsynchronizowano system (rewizja #${msg.state.syncRevision})`);
            break;
          }
          case 'presence:update': {
            setState((prev) => ({ ...prev, operators: msg.operators }));
            break;
          }
          case 'pong': {
            const delta = Math.max(1, Date.now() - msg.t0);
            setRttMs(delta);
            break;
          }
          case 'error': {
            setErrorMessage(msg.message);
            break;
          }
        }
      };

      ws.onclose = () => {
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (unmountedRef.current) return;
        setWsStatus('reconnecting');
        const delay = Math.min(4000, 700 * 2 ** reconnectAttemptRef.current);
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // onclose handles reconnect cleanly
      };
    }

    const initialConnectTimer = window.setTimeout(connect, 40);

    return () => {
      unmountedRef.current = true;
      window.clearTimeout(initialConnectTimer);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [flashNotice]);

  const sendCommand = useCallback(
    async (command: string) => {
      const trimmed = command.trim();
      if (!trimmed) return;
      if (sendWsMessage({ type: 'vm:command', command: trimmed })) {
        return;
      }
      const res = await fetch('/api/vm/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: trimmed }),
      });
      const data = await res.json();
      if (data?.ok && data.state) {
        setState(data.state);
      } else if (data?.error) {
        setErrorMessage(data.error);
      }
    },
    [sendWsMessage]
  );

  const sendPower = useCallback(
    async (action: VmPowerAction) => {
      if (sendWsMessage({ type: 'vm:power', action })) {
        return;
      }
      const res = await fetch('/api/vm/power', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (data?.ok && data.state) {
        setState(data.state);
      }
    },
    [sendWsMessage]
  );

  const sendPointer = useCallback(
    (input: PointerInputEvent) => {
      sendWsMessage({ type: 'vm:pointer', input });
    },
    [sendWsMessage]
  );

  const sendKey = useCallback(
    (input: KeyInputEvent) => {
      sendWsMessage({ type: 'vm:key', input });
    },
    [sendWsMessage]
  );

  const updateEndpoint = useCallback(
    async (
      patch: Partial<TransmissionEndpointConfig>
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/vm/endpoint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
          flashNotice('Zapisano ustawienia połączenia');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się zapisać konfiguracji połączenia.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji z serwerem transmisji.';
        setErrorMessage(err);
        return { ok: false, error: err };
      }
    },
    [flashNotice]
  );

  const updateVllmHybrid = useCallback(
    async (patch: VllmHybridPatch): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/vm/vllm-hybrid', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
          flashNotice('Zaktualizowano trasę hybrydy vLLM (SSH+MCP)');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się zaktualizować konfiguracji vLLM SSH+MCP.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji z serwerem przy zapisie hybrydy vLLM.';
        setErrorMessage(err);
        return { ok: false, error: err };
      }
    },
    [flashNotice]
  );

  const updateResources = useCallback(
    async (patch: VmResourcePatch): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/vm/resources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
          flashNotice('Zaktualizowano alokację zasobów Linux_Shadow_SI_VM');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się zaktualizować zasobów VM.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji z serwerem podczas zmiany zasobów VM.';
        setErrorMessage(err);
        return { ok: false, error: err };
      }
    },
    [flashNotice]
  );

  const updateDoubleVpn = useCallback(
    async (
      patch: DoubleVpnPatch
    ): Promise<{ ok: boolean; blocked?: boolean; message?: string; error?: string }> => {
      try {
        const res = await fetch('/api/vm/double-vpn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
          if (data.blocked) {
            setErrorMessage(data.message || 'Zablokowano połączenie niezgodne z Double VPN.');
          } else {
            setErrorMessage(null);
            flashNotice(data.message || 'Zweryfikowano tunel Double VPN');
          }
          return { ok: true, blocked: Boolean(data.blocked), message: data.message };
        }
        const err = data?.error || 'Nie udało się zaktualizować reguły Double VPN.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji z serwerem przy zmianie reguły Double VPN.';
        setErrorMessage(err);
        return { ok: false, error: err };
      }
    },
    [flashNotice]
  );

  const triggerSync = useCallback(
    async (reason = 'Synchronizacja systemu przez operatora') => {
      setSyncing(true);
      try {
        const res = await fetch('/api/system/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
          flashNotice(`Zsynchronizowano system (rewizja #${data.state.syncRevision})`);
        }
      } catch {
        setErrorMessage('Nie udało się zsynchronizować stanu z serwerem.');
      } finally {
        setSyncing(false);
      }
    },
    [flashNotice]
  );

  const unlockSystem = useCallback(
    async (reason = 'Odblokowanie systemu i KERNEL /root'): Promise<{ ok: boolean; error?: string }> => {
      setUnlockBusy(true);
      try {
        const res = await fetch('/api/system/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice('Odblokowano system i KERNEL /root (UNRESTRICTED_KERNEL_ROOT)');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się odblokować systemu i KERNEL /root.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji podczas odblokowywania KERNEL /root.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setUnlockBusy(false);
      }
    },
    [flashNotice]
  );

  const triggerProactiveNikola = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setProactiveBusy(true);
    try {
      const res = await fetch('/api/chat/proactive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.state) {
        setState(data.state);
      }
      if (data?.ok) {
        setErrorMessage(null);
        flashNotice('Nikola zainicjowała wiadomość proaktywną');
        return { ok: true };
      }
      const err = data?.error || 'Nie udało się wywołać proaktywnej wiadomości Nikoli.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } catch {
      const err = 'Błąd komunikacji z proaktywnym kanałem Nikoli.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } finally {
      setProactiveBusy(false);
    }
  }, [flashNotice]);

  const saveSnapshot = useCallback(
    async (dataUrl: string, label?: string): Promise<boolean> => {
      try {
        const res = await fetch('/api/vm/snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl, label }),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
          flashNotice(`Zapisano zrzut ekranu (${data.snapshot?.label ?? 'PNG'})`);
          return true;
        }
        if (data?.error) setErrorMessage(data.error);
        return false;
      } catch {
        setErrorMessage('Nie udało się zapisać zrzutu ekranu.');
        return false;
      }
    },
    [flashNotice]
  );

  const deleteSnapshot = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/vm/snapshot/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data?.ok && data.state) {
        setState(data.state);
      }
    } catch {
      setErrorMessage('Nie udało się usunąć zrzutu ekranu.');
    }
  }, []);

  const sendChatMessage = useCallback(
    async (payload: ChatSendPayload): Promise<{ ok: boolean; error?: string }> => {
      setChatSending(true);
      try {
        const res = await fetch('/api/chat/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wysłać wiadomości do Nikoli.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia podczas wysyłania wiadomości na czat Nikoli.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setChatSending(false);
      }
    },
    []
  );

  const clearChat = useCallback(async () => {
    try {
      const res = await fetch('/api/chat/clear', { method: 'POST' });
      const data = await res.json();
      if (data?.ok && data.state) {
        setState(data.state);
        flashNotice('Wyczyszczono historię czatu z Nikolą');
      }
    } catch {
      setErrorMessage('Nie udało się wyczyścić historii czatu.');
    }
  }, [flashNotice]);

  const pollLucyNotifications = useCallback(
    async (scope: 'next' | 'all' = 'next'): Promise<{ ok: boolean; error?: string }> => {
      setLucyPolling(true);
      try {
        const res = await fetch('/api/lucy/notifications/poll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(
            scope === 'all'
              ? 'Odebrano pełny raport infrastruktury flagowca Lucy_01 (SSH+MCP)'
              : 'Odebrano powiadomienie z flagowca Lucy_01 (SSH+MCP)'
          );
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się pobrać powiadomień z flagowca Lucy_01.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia z hybrydą SSH+MCP flagowca Lucy_01.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setLucyPolling(false);
      }
    },
    [flashNotice]
  );

  const updateLucyNotificationsConfig = useCallback(
    async (patch: {
      enabled?: boolean;
      autoPostToChat?: boolean;
      ackAll?: boolean;
      ackId?: string;
    }) => {
      try {
        const res = await fetch('/api/lucy/notifications/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data?.ok && data.state) {
          setState(data.state);
        }
      } catch {
        setErrorMessage('Nie udało się zaktualizować ustawień powiadomień Lucy_01.');
      }
    },
    []
  );

  const toggleLocalFleetLockdown = useCallback(
    async (active?: boolean): Promise<{ ok: boolean; error?: string }> => {
      setLockdownBusy(true);
      try {
        const res = await fetch('/api/security/local-lockdown', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(typeof active === 'boolean' ? { active } : {}),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(
            data.active
              ? 'FLOTA LOKALNIE (AIR-GAP): Odpięto połączenia zewnętrzne i zablokowano firewall'
              : 'Przywrócono szyfrowane połączenie Double VPN'
          );
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się przełączyć trybu Flota lokalnie.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji podczas przełączania trybu Flota lokalnie.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setLockdownBusy(false);
      }
    },
    [flashNotice]
  );

  const scanHyperspace = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setHyperspaceBusy(true);
    try {
      const res = await fetch('/api/hyperspace/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.state) {
        setState(data.state);
      }
      if (data?.ok) {
        setErrorMessage(null);
        flashNotice('Odebrano nową globalną transmisję hiperprzestrzenną (orbital_station SSH+MCP)');
        return { ok: true };
      }
      const err = data?.error || 'Nie udało się przeskanować pasma hiperprzestrzeni.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } catch {
      const err = 'Błąd komunikacji z kanałem hiperprzestrzeni orbital_station.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } finally {
      setHyperspaceBusy(false);
    }
  }, [flashNotice]);

  const replyHyperspace = useCallback(
    async (transmissionId: string, text: string): Promise<{ ok: boolean; error?: string }> => {
      setHyperspaceBusy(true);
      try {
        const res = await fetch('/api/hyperspace/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transmissionId, text }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice('Wysłano i odebrano odpowiedź w kanale hiperprzestrzeni');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wysłać odpowiedzi przez hiperprzestrzeń.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia z kanałem hiperprzestrzeni orbital_station.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setHyperspaceBusy(false);
      }
    },
    [flashNotice]
  );

  const dispatchHyperspaceRescue = useCallback(
    async (transmissionId: string, shipId?: string): Promise<{ ok: boolean; error?: string }> => {
      setHyperspaceBusy(true);
      try {
        const res = await fetch('/api/hyperspace/rescue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transmissionId, ...(shipId ? { shipId } : {}) }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice('Wysłano misję ratunkową i wyznaczono kurs na mapie Floty');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wysłać misji ratunkowej.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji podczas wysyłania misji ratunkowej.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setHyperspaceBusy(false);
      }
    },
    [flashNotice]
  );

  const broadcastEmergencyHyperspace = useCallback(
    async (payload: {
      title?: string;
      message: string;
      callsign?: string;
      severity?: 'distress' | 'urgent';
      targetScope?: string;
      preferredCarrier?: HyperspaceEmergencyCarrierId;
      emergencyOverride?: boolean;
    }): Promise<{
      ok: boolean;
      broadcast?: HyperspaceEmergencyBroadcastRecord;
      error?: string;
    }> => {
      setHyperspaceBusy(true);
      try {
        const res = await fetch('/api/hyperspace/emergency-broadcast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          const count = data?.broadcast?.carriersDelivered ?? 1;
          flashNotice(
            `Nadano globalną transmisję alarmową hiperprzestrzenią (${count} aktywne nośne DELIVERED)`
          );
          return { ok: true, broadcast: data.broadcast };
        }
        const err = data?.error || 'Nie udało się nadać globalnej transmisji alarmowej.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji z nadajnikiem alarmowym hiperprzestrzeni.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setHyperspaceBusy(false);
      }
    },
    [flashNotice]
  );

  const scanFleet = useCallback(
    async (req: FleetScanRequest): Promise<{ ok: boolean; error?: string }> => {
      setFleetScanning(true);
      try {
        const res = await fetch('/api/fleet/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice('Zaktualizowano skan sensorów floty (SSH+MCP)');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wykonać skanu sensorów floty.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji z hybrydą SSH+MCP podczas skanu floty.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setFleetScanning(false);
      }
    },
    [flashNotice]
  );

  const sendFleetCommand = useCallback(
    async (req: FleetCommandRequest): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/fleet/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wykonać komendy floty.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia podczas sterowania flotą.';
        setErrorMessage(err);
        return { ok: false, error: err };
      }
    },
    []
  );

  const syncGithub = useCallback(
    async (
      direction: GithubSyncDirection = 'bidirectional',
      commitMessage?: string
    ): Promise<{ ok: boolean; status?: string; message?: string; error?: string }> => {
      setGithubSyncing(true);
      try {
        const res = await fetch('/api/github/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction, commitMessage }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(
            data.message ||
              `Zsynchronizowano repozytorium GitHub Nicole (${direction}) + lustro RAID-1 Mitek_1`
          );
          return { ok: true, status: data.status, message: data.message };
        }
        const err = data?.error || data?.message || 'Nie udało się zsynchronizować GitHub Nicole.';
        setErrorMessage(err);
        return { ok: false, status: data?.status, message: data?.message, error: err };
      } catch {
        const err = 'Błąd komunikacji z silnikiem synchronizacji GitHub Nicole.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setGithubSyncing(false);
      }
    },
    [flashNotice]
  );

  const updateGithubConfig = useCallback(
    async (patch: {
      repoName?: string;
      owner?: string;
      branch?: string;
      syncMode?: GithubSyncDirection;
      autoSyncOnSystemSync?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/github/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(
            `Zapisano konfigurację repozytorium GitHub (${data.state?.githubSync?.repoName ?? 'Nicole'})`
          );
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się zapisać konfiguracji GitHub.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd komunikacji podczas zapisu konfiguracji GitHub.';
        setErrorMessage(err);
        return { ok: false, error: err };
      }
    },
    [flashNotice]
  );

  const syncRaidMirror = useCallback(
    async (
      reason = 'Ręczna replikacja lustrzana RAID-1 (1:1 -> VM na statku Mitek_1)'
    ): Promise<{ ok: boolean; error?: string }> => {
      setRaidBusy(true);
      try {
        const res = await fetch('/api/raid/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice('Zreplikowano lustrzaną macierz RAID-1 (1:1 -> VM_Mitek_1_Mirror_RAID1)');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się zsynchronizować macierzy RAID-1.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia podczas replikacji RAID-1 na statek Mitek_1.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setRaidBusy(false);
      }
    },
    [flashNotice]
  );

  const verifyRaidMirror = useCallback(async (): Promise<{
    ok: boolean;
    parityMatch?: boolean;
    error?: string;
  }> => {
    setRaidBusy(true);
    try {
      const res = await fetch('/api/raid/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.state) {
        setState(data.state);
      }
      if (data?.ok) {
        setErrorMessage(null);
        flashNotice('Zweryfikowano parzystość SHA-256 macierzy RAID-1 [2/2] [UU] 100%');
        return { ok: true, parityMatch: Boolean(data.parityMatch) };
      }
      const err = data?.error || 'Nie udało się zweryfikować parzystości RAID-1.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } catch {
      const err = 'Błąd komunikacji podczas weryfikacji parzystości RAID-1.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } finally {
      setRaidBusy(false);
    }
  }, [flashNotice]);

  const updateRaidVmNode = useCallback(
    async (payload: {
      action: 'mode' | 'spawn';
      vmId?: string;
      mode?: VmNexusAttachMode;
    }): Promise<{ ok: boolean; error?: string }> => {
      setRaidBusy(true);
      try {
        const res = await fetch('/api/raid/vm-node', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(
            payload.action === 'spawn'
              ? 'Utworzono i zreplikowano nową maszynę VM w macierzy RAID-1 Mitek_1'
              : `Zaktualizowano tryb maszyny ${payload.vmId} w macierzy RAID-1`
          );
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się zaktualizować węzła VM_Nexus_Core.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia podczas aktualizacji maszyn wirtualnych.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setRaidBusy(false);
      }
    },
    [flashNotice]
  );

  const refreshSubagentStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/subagent/nikola/status');
      const data = await res.json();
      if (data?.ok && data.subagent) {
        setSubagentStatus(data.subagent);
      }
    } catch {
      setErrorMessage('Nie udało się pobrać statusu Subagenta Nikola Mitek.');
    }
  }, []);

  const executeSubagentCommand = useCallback(
    async (payload: {
      command: string;
      mode?: 'auto' | 'ai' | 'direct';
      runAsRoot?: boolean;
      postToChat?: boolean;
    }): Promise<{
      ok: boolean;
      execution?: SubagentCommandExecutionRecord;
      error?: string;
    }> => {
      const trimmed = payload.command.trim();
      if (!trimmed) {
        return { ok: false, error: 'Podaj polecenie dla Subagenta Nikola Mitek.' };
      }
      setSubagentBusy(true);
      try {
        const res = await fetch('/api/subagent/nikola/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            command: trimmed,
            mode: payload.mode ?? 'auto',
            runAsRoot: Boolean(payload.runAsRoot),
            postToChat: Boolean(payload.postToChat),
          }),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.subagent) {
          setSubagentStatus(data.subagent);
        }
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(
            `Subagent Nikola Mitek wykonał polecenie (${data?.execution?.toolCalls?.length ?? 0} wywołań narzędzi)`
          );
          return { ok: true, execution: data.execution };
        }
        const err = data?.error || 'Nie udało się wykonać polecenia przez Subagenta Nikola Mitek.';
        setErrorMessage(err);
        return { ok: false, execution: data?.execution, error: err };
      } catch {
        const err = 'Błąd komunikacji z silnikiem Subagenta Nikola Mitek.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setSubagentBusy(false);
      }
    },
    [flashNotice]
  );

  const dispatchWorldRestoration = useCallback(
    async (payload: {
      action: 'activate_all' | 'toggle' | 'boost' | 'create';
      initiativeId?: string;
      title?: string;
      domain?: WorldRestorationDomain;
      summary?: string;
      postToChat?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      setWorldRestorationBusy(true);
      try {
        const res = await fetch('/api/earth/world-restoration', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data?.state) {
          setState(data.state);
        }
        if (data?.ok) {
          setErrorMessage(null);
          const score = data?.worldRestoration?.globalImpactScore ?? 0;
          const activeCount = data?.worldRestoration?.activeCount ?? 0;
          flashNotice(
            `Protokół Cienia Dobra: aktywne legalne operacje ${activeCount} (Indeks Wpływu ${score}/100)`
          );
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wykonać akcji Protokołu Cienia Dobra.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia z Modułem Ziemia (Protokół Cienia Dobra).';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setWorldRestorationBusy(false);
      }
    },
    [flashNotice]
  );

  const reprocessPendingRoot = useCallback(async (): Promise<{
    ok: boolean;
    processedCount?: number;
    error?: string;
  }> => {
    setInfraActionBusy(true);
    try {
      const res = await fetch('/api/chat/reprocess-root', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.state) setState(data.state);
      if (data?.ok) {
        setErrorMessage(null);
        flashNotice(`Przetworzono ${data.processedCount ?? 0} zaległych poleceń /root`);
        return { ok: true, processedCount: data.processedCount ?? 0 };
      }
      const err = data?.error || 'Nie udało się przetworzyć zaległych poleceń /root.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } catch {
      const err = 'Błąd połączenia podczas przetwarzania poleceń /root.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } finally {
      setInfraActionBusy(false);
    }
  }, [flashNotice]);

  const summonChatWidget = useCallback(
    async (
      kind: 'tabs' | 'poll' | 'checklist' | 'chart' | 'alexandria'
    ): Promise<{ ok: boolean; error?: string }> => {
      setInfraActionBusy(true);
      try {
        const res = await fetch('/api/chat/widget-showcase', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind }),
        });
        const data = await res.json();
        if (data?.state) setState(data.state);
        if (data?.ok) {
          setErrorMessage(null);
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się uruchomić elementu interaktywnego.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia przy ładowaniu elementu interaktywnego.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setInfraActionBusy(false);
      }
    },
    []
  );

  const downloadAlexandriaArchive = useCallback(
    async (postToChat = true): Promise<{ ok: boolean; error?: string }> => {
      setInfraActionBusy(true);
      try {
        const res = await fetch('/api/hyperspace/alexandria-download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ postToChat }),
        });
        const data = await res.json();
        if (data?.state) setState(data.state);
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice('Pobrano Archiwum Biblioteki Aleksandryjskiej (7 dzieł historycznych)');
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się nawiązać transmisji z Biblioteką Aleksandryjską.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia z symulacją transmisji Aleksandrii.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setInfraActionBusy(false);
      }
    },
    [flashNotice]
  );

  const encryptCryptoVault = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setInfraActionBusy(true);
    try {
      const res = await fetch('/api/security/vault/encrypt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.state) setState(data.state);
      if (data?.ok) {
        setErrorMessage(null);
        flashNotice('Zaszyfrowano projekt i infrastrukturę (AES-256-GCM + ChaCha20-Poly1305)');
        return { ok: true };
      }
      const err = data?.error || 'Nie udało się zaszyfrować skarbca projektu.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } catch {
      const err = 'Błąd połączenia podczas szyfrowania skarbca QVAULT-2.0.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } finally {
      setInfraActionBusy(false);
    }
  }, [flashNotice]);

  const verifyCryptoVault = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setInfraActionBusy(true);
    try {
      const res = await fetch('/api/security/vault/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.state) setState(data.state);
      if (data?.ok) {
        setErrorMessage(null);
        flashNotice('Zweryfikowano integralność skarbca QVAULT-2.0 (100% AEAD + HMAC-SHA-512)');
        return { ok: true };
      }
      const err = data?.error || 'Weryfikacja skarbca QVAULT-2.0 nie powiodła się.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } catch {
      const err = 'Błąd połączenia podczas weryfikacji skarbca QVAULT-2.0.';
      setErrorMessage(err);
      return { ok: false, error: err };
    } finally {
      setInfraActionBusy(false);
    }
  }, [flashNotice]);

  const triggerEmergencyAiAction = useCallback(
    async (
      action: 'prepare' | 'drill' | 'activate_standby' | 'stand_down',
      postToChat = true
    ): Promise<{ ok: boolean; error?: string }> => {
      setInfraActionBusy(true);
      try {
        const res = await fetch('/api/security/emergency-ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, postToChat }),
        });
        const data = await res.json();
        if (data?.state) setState(data.state);
        if (data?.ok) {
          setErrorMessage(null);
          flashNotice(`Zaktualizowano procedurę awaryjną AEGIS-2 (${action})`);
          return { ok: true };
        }
        const err = data?.error || 'Nie udało się wykonać operacji AEGIS-2.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } catch {
        const err = 'Błąd połączenia podczas operacji AEGIS-2.';
        setErrorMessage(err);
        return { ok: false, error: err };
      } finally {
        setInfraActionBusy(false);
      }
    },
    [flashNotice]
  );

  return {
    state,
    clientId,
    wsStatus,
    rttMs,
    syncing,
    chatSending,
    fleetScanning,
    lucyPolling,
    lockdownBusy,
    hyperspaceBusy,
    unlockBusy,
    proactiveBusy,
    githubSyncing,
    raidBusy,
    subagentStatus,
    subagentBusy,
    worldRestorationBusy,
    infraActionBusy,
    syncNotice,
    errorMessage,
    clearError: () => setErrorMessage(null),
    sendCommand,
    sendPower,
    sendPointer,
    sendKey,
    sendChatMessage,
    clearChat,
    pollLucyNotifications,
    updateLucyNotificationsConfig,
    toggleLocalFleetLockdown,
    scanHyperspace,
    replyHyperspace,
    dispatchHyperspaceRescue,
    broadcastEmergencyHyperspace,
    scanFleet,
    sendFleetCommand,
    updateEndpoint,
    updateVllmHybrid,
    updateResources,
    updateDoubleVpn,
    triggerSync,
    unlockSystem,
    triggerProactiveNikola,
    syncGithub,
    updateGithubConfig,
    syncRaidMirror,
    verifyRaidMirror,
    updateRaidVmNode,
    saveSnapshot,
    deleteSnapshot,
    refreshSubagentStatus,
    executeSubagentCommand,
    dispatchWorldRestoration,
    reprocessPendingRoot,
    summonChatWidget,
    downloadAlexandriaArchive,
    encryptCryptoVault,
    verifyCryptoVault,
    triggerEmergencyAiAction,
  };
}
