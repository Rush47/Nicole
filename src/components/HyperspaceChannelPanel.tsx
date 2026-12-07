import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Eye,
  LifeBuoy,
  Lock,
  MessageSquare,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  HyperspacePriority,
  HyperspaceTransmission,
  VmTransmissionState,
} from '../types/transmission';

interface HyperspaceChannelPanelProps {
  state: VmTransmissionState;
  hyperspaceBusy: boolean;
  onScanHyperspace: () => Promise<{ ok: boolean; error?: string }>;
  onReplyHyperspace: (
    transmissionId: string,
    text: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onDispatchRescue: (
    transmissionId: string,
    shipId?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onAskNikola: (prompt: string) => void;
  onOpenFleetMap: () => void;
  onDisableAirGap: () => Promise<void>;
}

const PRIORITY_META: Record<
  HyperspacePriority,
  { label: string; border: string; text: string; bg: string }
> = {
  distress: {
    label: 'SOS / MAYDAY',
    border: 'border-l-rose-500',
    text: 'text-rose-300',
    bg: 'bg-rose-500/10',
  },
  urgent: {
    label: 'PILNE',
    border: 'border-l-amber-400',
    text: 'text-amber-300',
    bg: 'bg-amber-500/10',
  },
  open: {
    label: 'OTWARTY',
    border: 'border-l-cyan-400',
    text: 'text-cyan-300',
    bg: 'bg-cyan-500/10',
  },
  encrypted: {
    label: 'SZYFROWANY',
    border: 'border-l-violet-400',
    text: 'text-violet-300',
    bg: 'bg-violet-500/10',
  },
};

const QUICK_REPLIES = [
  'Przyjęto sygnał na orbital_station. Podajcie stan kadłuba, zapas tlenu i dokładny wektor dryfu.',
  'Szykujemy wsparcie z naszej floty. Utrzymujcie transponder hiperprzestrzenny w trybie ciągłym.',
];

function formatTime(iso: string | null | undefined): string {
  if (!iso) return 'brak';
  try {
    return new Date(iso).toLocaleTimeString('pl-PL', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

export const HyperspaceChannelPanel: React.FC<HyperspaceChannelPanelProps> = ({
  state,
  hyperspaceBusy,
  onScanHyperspace,
  onReplyHyperspace,
  onDispatchRescue,
  onAskNikola,
  onOpenFleetMap,
  onDisableAirGap,
}) => {
  const channel = state.hyperspace;
  const airGapActive = Boolean(state.localLockdown?.active);
  const externalBlocked = airGapActive || !state.doubleVpn.tunnelActive;

  const [selectedId, setSelectedId] = useState<string>(
    channel.selectedTransmissionId || channel.transmissions[0]?.id || ''
  );
  const [replyText, setReplyText] = useState('');
  const [selectedShipId, setSelectedShipId] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const dialogueEndRef = useRef<HTMLDivElement | null>(null);

  const transmissions = channel.transmissions;

  const selectedTx: HyperspaceTransmission | null = useMemo(() => {
    if (!transmissions.length) return null;
    return transmissions.find((tx) => tx.id === selectedId) ?? transmissions[0];
  }, [transmissions, selectedId]);

  const rescueShips = useMemo(
    () => state.fleet.assets.filter((asset) => asset.kind === 'ship'),
    [state.fleet.assets]
  );

  useEffect(() => {
    if (channel.selectedTransmissionId && transmissions.some((tx) => tx.id === channel.selectedTransmissionId)) {
      setSelectedId((prev) => (transmissions.some((tx) => tx.id === prev) ? prev : channel.selectedTransmissionId));
    }
  }, [channel.selectedTransmissionId, transmissions]);

  useEffect(() => {
    dialogueEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [selectedTx?.id, selectedTx?.dialogue.length]);

  const handleScan = async () => {
    setLocalError(null);
    const res = await onScanHyperspace();
    if (!res.ok && res.error) {
      setLocalError(res.error);
    }
  };

  const handleSendReply = async (e?: React.FormEvent, preset?: string) => {
    if (e) e.preventDefault();
    if (!selectedTx) return;
    const content = (preset ?? replyText).trim();
    if (!content) return;
    setLocalError(null);
    const res = await onReplyHyperspace(selectedTx.id, content);
    if (res.ok) {
      if (!preset) setReplyText('');
    } else if (res.error) {
      setLocalError(res.error);
    }
  };

  const handleDispatchRescue = async () => {
    if (!selectedTx) return;
    setLocalError(null);
    const res = await onDispatchRescue(selectedTx.id, selectedShipId || undefined);
    if (!res.ok && res.error) {
      setLocalError(res.error);
    }
  };

  const distressCount = transmissions.filter((tx) => tx.priority === 'distress').length;

  return (
    <section
      data-testid="hyperspace-channel-panel"
      className="space-y-4"
      aria-label="Globalne Transmisje Hiperprzestrzenią"
    >
      {/* Top Channel Telemetry & Control Bar */}
      <div className="border border-slate-800 bg-[#0b1019] px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap xl:flex-nowrap">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono min-w-0">
          <span className="inline-flex items-center gap-1.5 text-cyan-300 font-semibold whitespace-nowrap">
            <Radio className={`w-4 h-4 ${externalBlocked ? 'text-amber-400' : 'text-cyan-400'}`} />
            {channel.stationOrigin} · SSH+MCP
          </span>
          <span className="text-slate-600">|</span>
          <span className="text-slate-300 truncate">{channel.sshTarget}</span>
          <span className="text-slate-600">|</span>
          <span className="text-slate-300 tabular-nums whitespace-nowrap">
            Transmisje: <strong className="text-slate-100">{transmissions.length}</strong>
            {distressCount > 0 && (
              <span className="text-rose-300 ml-1">({distressCount} SOS)</span>
            )}
          </span>
          <span className="text-slate-600">|</span>
          <span className="text-slate-300 tabular-nums whitespace-nowrap">
            Misje ratunkowe:{' '}
            <strong className="text-emerald-300">{channel.rescueMissionsDispatched}</strong>
          </span>
          <span className="text-slate-600">|</span>
          <span
            data-testid="hyperspace-ai-visibility-indicator"
            className="inline-flex items-center gap-1.5 text-emerald-300 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            AI Nikola widzi wszystkie transmisje
          </span>
        </div>

        <button
          type="button"
          data-testid="hyperspace-scan-btn"
          onClick={() => void handleScan()}
          disabled={hyperspaceBusy || externalBlocked}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${hyperspaceBusy ? 'animate-spin' : ''}`} />
          Skanuj pasmo
        </button>
      </div>

      {/* Air-Gap / External Block Notice */}
      {externalBlocked && (
        <div
          role="status"
          className="border border-amber-500/50 bg-amber-950/25 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-amber-200"
        >
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {airGapActive
                ? 'Tryb Flota lokalnie (Air-Gap) jest aktywny — nadawanie i odbiór zewnętrznych transmisji hiperprzestrzennych są zablokowane przez firewall. Zarchiwizowane transmisje pozostają widoczne dla AI Nikoli.'
                : 'Tunel Double VPN jest rozłączony — kanał zewnętrzny hiperprzestrzeni jest wstrzymany.'}
            </span>
          </div>
          {airGapActive && (
            <button
              type="button"
              onClick={() => void onDisableAirGap()}
              className="px-3 py-1 bg-emerald-500 text-slate-950 font-sans font-semibold hover:bg-emerald-400 cursor-pointer shrink-0"
            >
              Przywróć połączenia zewnętrzne
            </button>
          )}
        </div>
      )}

      {localError && (
        <div
          role="alert"
          className="border border-rose-500/50 bg-rose-950/30 px-4 py-2 text-xs font-mono text-rose-200 flex items-center gap-2"
        >
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{localError}</span>
        </div>
      )}

      {/* Main 2-Column Command Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column (4 cols): Incoming Global Transmissions */}
        <aside className="lg:col-span-4 border border-slate-800 bg-[#0b1019] flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs font-mono">
            <span className="text-slate-200 font-semibold uppercase tracking-wider">
              Odebrane pasma ({transmissions.length})
            </span>
            <span className="text-slate-500">ostatni skan: {formatTime(channel.lastScanAt)}</span>
          </div>

          <div className="divide-y divide-slate-800/80 max-h-[640px] overflow-y-auto">
            {transmissions.length === 0 ? (
              <div
                data-testid="hyperspace-empty-list"
                className="p-5 text-xs font-mono text-slate-400 space-y-2"
              >
                <div className="text-amber-300 font-semibold">
                  0 realnych transmisji (tryb bez symulacji)
                </div>
                <p className="leading-relaxed text-slate-400">
                  Usunięto fikcyjne komunikaty. Kanał oczekuje na prawdziwe pakiety z serwera MCP (
                  <code className="text-cyan-300">HYPERSPACE_MCP_URL</code> /{' '}
                  <code className="text-cyan-300">ORBITAL_MCP_URL</code>) lub webhooka{' '}
                  <code className="text-cyan-300">POST /api/hyperspace/ingest</code>.
                </p>
              </div>
            ) : (
              transmissions.map((tx) => {
                const meta = PRIORITY_META[tx.priority];
                const isSelected = selectedTx?.id === tx.id;
                return (
                  <button
                    key={tx.id}
                    type="button"
                    data-testid="hyperspace-tx-item"
                    data-callsign={tx.callsign}
                    onClick={() => setSelectedId(tx.id)}
                    className={`w-full text-left px-4 py-3 border-l-2 ${meta.border} transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#121a2b]' : 'hover:bg-[#0f1624]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono text-xs font-bold text-slate-100">
                        {tx.callsign}
                      </span>
                      <span className={`font-mono text-[10px] font-semibold uppercase ${meta.text}`}>
                        {meta.label}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-slate-200 line-clamp-1">
                      {tx.title}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                      {tx.senderName} · {tx.originSector}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                      <span className="tabular-nums">
                        {tx.frequencyThz} · SNR {tx.signalStrengthDb} dB
                      </span>
                      <span className="inline-flex items-center gap-2">
                        <span>Dialog: {tx.dialogue.length}</span>
                        {tx.rescueMission && (
                          <span className="text-emerald-300 font-semibold">
                            RATUNEK: {tx.rescueMission.assignedShipName}
                          </span>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Column (8 cols): Active Transmission, Rescue Mission Dispatch & Two-Way Dialogue */}
        <div className="lg:col-span-8 border border-slate-800 bg-[#0b1019] flex flex-col min-h-[580px]">
          {selectedTx ? (
            <>
              {/* Active Transmission Header & Rescue Dispatch Controls */}
              <div className="px-4 py-3 border-b border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span
                        className={`px-2 py-0.5 font-semibold uppercase ${PRIORITY_META[selectedTx.priority].bg} ${PRIORITY_META[selectedTx.priority].text}`}
                      >
                        {PRIORITY_META[selectedTx.priority].label}
                      </span>
                      <span className="text-cyan-300 font-bold">{selectedTx.callsign}</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-300">{selectedTx.originSector}</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400 tabular-nums">
                        {selectedTx.frequencyThz} ({selectedTx.signalStrengthDb} dB)
                      </span>
                    </div>
                    <h2 className="text-base font-display font-semibold text-slate-100">
                      {selectedTx.title}
                    </h2>
                    <p className="text-xs text-slate-400 font-mono">
                      Nadawca: <span className="text-slate-200">{selectedTx.senderName}</span> ·
                      Trasa: <span className="text-cyan-300/90">{selectedTx.sshRoute}</span> · MCP:{' '}
                      <span className="text-slate-300">{selectedTx.mcpTool}</span>
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="hyperspace-ask-nikola-btn"
                    onClick={() =>
                      onAskNikola(
                        `Nikola, przeanalizuj transmisję hiperprzestrzenną ${selectedTx.callsign} (${selectedTx.senderName}, sektor ${selectedTx.originSector}), nasz aktualny dialog i status misji ratunkowej.`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-cyan-500/50 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 transition-colors cursor-pointer shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Zapytaj AI Nikolę
                  </button>
                </div>

                {/* Rescue Mission Dispatch Toolbar */}
                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="rescue-ship-select"
                      className="text-xs font-mono text-slate-400"
                    >
                      Jednostka ratunkowa:
                    </label>
                    <select
                      id="rescue-ship-select"
                      data-testid="rescue-ship-select"
                      value={selectedShipId}
                      onChange={(e) => setSelectedShipId(e.target.value)}
                      disabled={hyperspaceBusy || externalBlocked}
                      className="bg-[#070b12] border border-slate-700 text-xs font-mono text-slate-100 px-2.5 py-1.5 focus:outline-none focus:border-cyan-400"
                    >
                      <option value="">Auto (najbliższa gotowa jednostka)</option>
                      {rescueShips.map((ship) => (
                        <option key={ship.id} value={ship.id}>
                          {ship.name} ({ship.callsign}) — {ship.status}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    data-testid="dispatch-rescue-btn"
                    onClick={() => void handleDispatchRescue()}
                    disabled={hyperspaceBusy || externalBlocked}
                    className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-mono font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      selectedTx.rescueMission
                        ? 'bg-emerald-500/20 border border-emerald-400/70 text-emerald-200 hover:bg-emerald-500/30'
                        : 'bg-rose-600 text-white hover:bg-rose-500'
                    }`}
                  >
                    <LifeBuoy className="w-4 h-4" />
                    {selectedTx.rescueMission
                      ? 'Zaktualizuj / Wyślij kolejną misję ratunkową'
                      : 'Wyślij misję ratunkową'}
                  </button>
                </div>

                {/* Dispatched Rescue Mission Status Card */}
                {selectedTx.rescueMission && (
                  <div
                    data-testid="hyperspace-rescue-banner"
                    className="border border-emerald-500/50 bg-emerald-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-emerald-300 font-semibold">
                        <LifeBuoy className="w-3.5 h-3.5" />
                        <span>
                          MISJA RATUNKOWA W TOKU: {selectedTx.rescueMission.assignedShipName} (
                          {selectedTx.rescueMission.assignedCallsign})
                        </span>
                        <span className="text-slate-400 font-normal">
                          · ETA {selectedTx.rescueMission.etaMinutes} min
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-300">
                        Cel: {selectedTx.rescueMission.targetSector} · ID:{' '}
                        {selectedTx.rescueMission.missionId} · MCP:{' '}
                        {selectedTx.rescueMission.mcpTool}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={onOpenFleetMap}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500 text-slate-950 font-sans font-semibold hover:bg-emerald-400 cursor-pointer shrink-0"
                    >
                      <Compass className="w-3.5 h-3.5" />
                      Pokaż na mapie Floty
                    </button>
                  </div>
                )}
              </div>

              {/* Two-Way Dialogue Stream */}
              <div
                data-testid="hyperspace-dialogue-feed"
                className="flex-1 p-4 space-y-2.5 overflow-y-auto max-h-[340px] bg-[#070a11]"
              >
                {selectedTx.dialogue.map((entry) => {
                  const isOperator = entry.sender === 'operator';
                  const isRescue = entry.sender === 'rescue_team';
                  return (
                    <div
                      key={entry.id}
                      data-testid="hyperspace-dialogue-entry"
                      data-sender={entry.sender}
                      className={`border px-3.5 py-2.5 space-y-1.5 ${
                        isOperator
                          ? 'border-cyan-500/40 bg-cyan-950/20 ml-8'
                          : isRescue
                            ? 'border-emerald-500/50 bg-emerald-950/25'
                            : 'border-slate-700/80 bg-[#0d1320] mr-8'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                        <span
                          className={`font-semibold ${
                            isOperator
                              ? 'text-cyan-300'
                              : isRescue
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                          }`}
                        >
                          {entry.senderLabel}
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {formatTime(entry.ts)} · {entry.mcpTool}
                        </span>
                      </div>
                      <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                        {entry.text}
                      </p>
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        {entry.sshMcpRoute}
                      </div>
                    </div>
                  );
                })}
                <div ref={dialogueEndRef} />
              </div>

              {/* Dialogue Composer */}
              <div className="border-t border-slate-800 p-4 bg-[#0b1019] space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-mono text-slate-500">Szybka odpowiedź:</span>
                  {QUICK_REPLIES.map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={hyperspaceBusy || externalBlocked}
                      onClick={() => void handleSendReply(undefined, preset)}
                      className="text-[11px] font-mono text-slate-300 border border-slate-700 bg-[#080c14] px-2.5 py-1 hover:border-cyan-500/60 hover:text-cyan-200 disabled:opacity-40 cursor-pointer truncate max-w-[340px]"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <form onSubmit={(e) => void handleSendReply(e)} className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <MessageSquare className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      data-testid="hyperspace-reply-input"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      disabled={hyperspaceBusy || externalBlocked}
                      placeholder={
                        externalBlocked
                          ? 'Kanał zewnętrzny zablokowany przez Air-Gap / firewall'
                          : `Napisz do ${selectedTx.callsign} (${selectedTx.senderName}) przez hiperprzestrzeń...`
                      }
                      className="w-full pl-9 pr-3 py-2.5 bg-[#070a11] border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                    />
                  </div>
                  <button
                    type="submit"
                    data-testid="hyperspace-reply-send-btn"
                    disabled={hyperspaceBusy || externalBlocked || !replyText.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {hyperspaceBusy ? 'Nadawanie...' : 'Nadaj odpowiedź'}
                  </button>
                </form>
              </div>
            </>
          ) : (
            <div
              data-testid="hyperspace-real-bridge-empty"
              className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4 bg-[#070a11]"
            >
              <AlertTriangle className="w-7 h-7 text-amber-400" />
              <div className="space-y-1.5 max-w-xl">
                <h2 className="text-base font-display font-semibold text-slate-100">
                  Oczekiwanie na realne transmisje z orbital_station (SSH+MCP)
                </h2>
                <p className="text-xs font-mono text-slate-400 leading-relaxed">
                  Wszystkie fikcyjne i symulowane komunikaty zostały usunięte. System wyświetla
                  wyłącznie prawdziwe transmisje dostarczone przez realny serwer MCP lub zewnętrzny
                  mostek SSH+MCP.
                </p>
              </div>
              <div className="w-full max-w-xl text-left border border-slate-800 bg-[#0b1019] p-4 space-y-2 text-xs font-mono text-slate-300">
                <div className="text-cyan-300 font-semibold uppercase tracking-wider">
                  Status realnego połączenia
                </div>
                <div>
                  • Endpoint MCP:{' '}
                  <span
                    className={
                      channel.liveSourceConfigured ? 'text-emerald-300' : 'text-amber-300'
                    }
                  >
                    {channel.liveSourceConfigured
                      ? 'SKONFIGUROWANY (HYPERSPACE_MCP_URL / ORBITAL_MCP_URL)'
                      : 'NIE SKONFIGUROWANY — ustaw HYPERSPACE_MCP_URL lub ORBITAL_MCP_URL'}
                  </span>
                </div>
                <div>
                  • Odbiór push (webhook/daemon):{' '}
                  <code className="text-cyan-300">POST /api/hyperspace/ingest</code>
                </div>
                <div>
                  • Odbiór odpowiedzi zwrotnych:{' '}
                  <code className="text-cyan-300">POST /api/hyperspace/ingest-reply</code>
                </div>
                <div>
                  • Narzędzia JSON-RPC 2.0 MCP:{' '}
                  <code className="text-slate-200">mcp.orbital.hyperspace.scan</code>,{' '}
                  <code className="text-slate-200">mcp.orbital.hyperspace.tx</code>,{' '}
                  <code className="text-slate-200">mcp.orbital.rescue.dispatch</code>
                </div>
                {channel.lastConnectionError && (
                  <div className="pt-1 text-rose-300">
                    Ostatni komunikat: {channel.lastConnectionError}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
