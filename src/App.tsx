import React, { useState } from 'react';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Lock,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  X,
} from 'lucide-react';
import { MEDIA_ASSETS } from './constants/mediaAssets';
import { EndpointConfigPanel } from './components/EndpointConfigPanel';
import { FleetModulePanel } from './components/FleetModulePanel';
import { HyperspaceChannelPanel } from './components/HyperspaceChannelPanel';
import { LiveDisplayCanvas } from './components/LiveDisplayCanvas';
import { NikolaChatPanel } from './components/NikolaChatPanel';
import { ResourceAllocationPanel } from './components/ResourceAllocationPanel';
import { SnapshotsLogPanel } from './components/SnapshotsLogPanel';
import { SubagentNikolaPanel } from './components/SubagentNikolaPanel';
import { VmConsolePanel } from './components/VmConsolePanel';
import { useLiveTransmission } from './hooks/useLiveTransmission';

type ActiveView = 'chat' | 'subagent' | 'hyperspace' | 'fleet' | 'live' | 'console' | 'connection';

const NAV_ITEMS: Array<{ id: ActiveView; label: string }> = [
  { id: 'chat', label: 'Czat Nikola' },
  { id: 'subagent', label: 'Subagent Nikola' },
  { id: 'hyperspace', label: 'Hiperprzestrzeń' },
  { id: 'fleet', label: 'Flota' },
  { id: 'live', label: 'Transmisja UE 5.6' },
  { id: 'console', label: 'Konsola i Zasoby' },
  { id: 'connection', label: 'Połączenie' },
];

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('chat');
  const [consoleSubTab, setConsoleSubTab] = useState<'terminal' | 'resources'>('terminal');
  const [connectionSubTab, setConnectionSubTab] = useState<'config' | 'logs'>('config');
  const [vncPassword, setVncPassword] = useState('');
  const [showFirewallDetails, setShowFirewallDetails] = useState(false);

  const {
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
    clearError,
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
  } = useLiveTransmission();

  const localLockdownActive = Boolean(state.localLockdown?.active);
  const vpnActive = state.doubleVpn.tunnelActive;
  const streamAllowed = vpnActive || localLockdownActive;
  const hyperspaceUnreadCount = state.lucyNotifications?.unreadCount ?? 0;
  const latestUnreadHyperspaceNotif =
    state.lucyNotifications?.items?.find((item) => !item.acknowledged) ?? null;

  const streamStatusText = localLockdownActive
    ? 'AIR-GAP · Flota wyłącznie lokalnie (0 WAN)'
    : !vpnActive
      ? 'Kill Switch (wymagany Double VPN)'
      : wsStatus === 'connected'
        ? state.powerState === 'RUNNING'
          ? `Host: ${state.endpoint.stationName} · Transmisja na żywo`
          : state.powerState === 'PAUSED'
            ? 'Strumień wstrzymany'
            : 'VM zatrzymana'
        : wsStatus === 'connecting'
          ? 'Łączenie z węzłem...'
          : 'Ponawianie połączenia...';

  const streamDotTone = localLockdownActive
    ? 'bg-amber-400'
    : !streamAllowed
      ? 'bg-rose-400'
      : wsStatus === 'connected' && state.powerState === 'RUNNING'
        ? 'bg-emerald-400'
        : wsStatus === 'connected' && state.powerState === 'PAUSED'
          ? 'bg-amber-400'
          : 'bg-rose-400';

  const handleChatSwitchView = (target: string) => {
    if (target === 'hyperspace') {
      setActiveView('hyperspace');
    } else if (target === 'subagent') {
      setActiveView('subagent');
    } else if (target === 'fleet') {
      setActiveView('fleet');
    } else if (target === 'live') {
      setActiveView('live');
    } else if (target === 'resources') {
      setActiveView('console');
      setConsoleSubTab('resources');
    } else if (target === 'console') {
      setActiveView('console');
      setConsoleSubTab('terminal');
    } else if (target === 'logs') {
      setActiveView('connection');
      setConnectionSubTab('logs');
    } else if (target === 'connection') {
      setActiveView('connection');
      setConnectionSubTab('config');
    }
  };

  const isChatView = activeView === 'chat';

  return (
    <div
      className={`${
        isChatView ? 'h-screen overflow-hidden' : 'min-h-screen'
      } bg-[#07090e] text-slate-100 flex flex-col`}
    >
      {/* Strict 3-Zone Top Bar (Brand | Single-Line Nav Links | Air-Gap + Sync CTA) */}
      <header className="sticky top-0 z-30 h-16 shrink-0 border-b border-slate-800 bg-[#07090e]">
        <div className="max-w-[1440px] h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Title */}
          <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            {state.endpoint.vmName}
          </span>

          {/* Zone 2: Primary Navigation (Desktop) */}
          <nav
            className="hidden md:flex items-center gap-3 lg:gap-4"
            aria-label="Główna nawigacja klienta transmisji"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`relative py-5 text-[13px] lg:text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'text-cyan-400' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                  {item.id === 'hyperspace' && hyperspaceUnreadCount > 0 && (
                    <span
                      data-testid="nav-hyperspace-unread-badge"
                      className="ml-1.5 inline-flex items-center justify-center min-w-[18px] px-1 py-0.2 text-[10px] font-mono font-bold bg-cyan-500 text-slate-950 tabular-nums"
                    >
                      {hyperspaceUnreadCount}
                    </span>
                  )}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 bg-cyan-400" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Instant Air-Gap Local Fleet Button + Sync Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="fleet-local-lockdown-btn"
              onClick={() => void toggleLocalFleetLockdown(!localLockdownActive)}
              disabled={lockdownBusy}
              title={
                localLockdownActive
                  ? 'Wyłącz tryb Flota lokalnie i przywróć szyfrowany tunel Double VPN'
                  : 'Natychmiast odepnij wszystkie połączenia zewnętrzne i zablokuj firewall (Air-Gap)'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                localLockdownActive
                  ? 'bg-rose-600 border-rose-400 text-white hover:bg-rose-500'
                  : 'bg-rose-500/15 border-rose-500/50 text-rose-200 hover:bg-rose-500/25 hover:border-rose-400'
              }`}
            >
              {localLockdownActive ? (
                <Lock className="w-3.5 h-3.5" />
              ) : (
                <ShieldOff className="w-3.5 h-3.5" />
              )}
              {localLockdownActive ? 'Flota lokalnie: AKTYWNA' : 'Flota lokalnie'}
            </button>

            <button
              type="button"
              onClick={() => triggerSync('Ręczna synchronizacja systemu')}
              disabled={syncing}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Synchronizuj system
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Bar (< md) */}
      <nav
        className="md:hidden border-b border-slate-800 bg-[#0b1019] px-4 overflow-x-auto"
        aria-label="Nawigacja mobilna"
      >
        <div className="flex items-center gap-4 min-w-max">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`py-3 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                  active
                    ? 'border-cyan-400 text-cyan-400'
                    : 'border-transparent text-slate-400'
                }`}
              >
                {item.label}
                {item.id === 'hyperspace' && hyperspaceUnreadCount > 0 && (
                  <span className="ml-1 text-[10px] font-mono font-bold text-cyan-300 tabular-nums">
                    ({hyperspaceUnreadCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content Workspace */}
      <main
        className={`flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 ${
          isChatView
            ? 'min-h-0 flex flex-col pt-3 pb-3 gap-3 overflow-hidden'
            : 'pt-6 pb-20 space-y-5'
        }`}
      >
        {/* Clean Context Subheader (Zero Pills, Plain Text with · Separators) */}
        <div
          className={`flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-800/80 ${
            isChatView ? 'pb-2.5 shrink-0' : 'pb-4'
          }`}
        >
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-semibold text-slate-100">
              {activeView === 'fleet'
                ? 'Flota · Mapa Taktyczna Układu Słonecznego (Unreal Engine 5.6 Enterprise Apex)'
                : activeView === 'hyperspace'
                  ? 'Kanał Globalny Hiperprzestrzeni · SSH+MCP · Macierz RAID-1 (Mitek_1)'
                  : activeView === 'chat'
                    ? `Czat Nikola Mitek · ${state.endpoint.vmName} (${state.endpoint.stationName})`
                    : `${state.endpoint.vmName} · ${state.endpoint.stationName} (Unreal Engine 5.6 Enterprise Apex)`}
            </h1>
            <p className="text-xs font-mono text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <span className={`w-2 h-2 rounded-full ${streamDotTone}`} />
                {streamStatusText}
              </span>
              <span>·</span>
              <span
                className={
                  localLockdownActive
                    ? 'text-amber-300 font-semibold'
                    : vpnActive
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                }
              >
                {localLockdownActive
                  ? 'Firewall: DROP ALL WAN · Air-Gap lokalny'
                  : vpnActive
                    ? 'Double VPN: AKTYWNY'
                    : 'Double VPN: ZABLOKOWANY'}
              </span>
              <span>·</span>
              <span
                data-testid="global-active-engine-status"
                className={
                  state.vllmHybrid.telemetry.usedFallback ? 'text-amber-300' : 'text-cyan-300 font-semibold'
                }
              >
                Silnik orbital_station:{' '}
                {state.vllmHybrid.telemetry.usedFallback
                  ? `Lucy_01 (${state.vllmHybrid.fallback.vllmModel})`
                  : `${state.vllmHybrid.primary.vllmModel} (${state.endpoint.stationName})`}
              </span>
              <span>·</span>
              <span className="text-emerald-400">
                RAID-1 Mitek_1: [UU] {state.raidMirror?.syncPercent ?? 100}%
              </span>
              <span>·</span>
              <span
                data-testid="global-earth-module-status"
                className="text-sky-300 font-semibold"
              >
                Moduł Ziemia: {state.hyperspace?.earthModule?.deployed ? 'AKTYWNY (EARTH-MOD-01)' : 'SYNCHRONIZACJA'}
              </span>
              <span>·</span>
              <span className="text-cyan-300">
                GitHub: repo:{state.githubSync?.repoName ?? 'Nicole'} (Pull ⇄ Push)
              </span>
              <span>·</span>
              <span
                className={
                  state.kernelRoot?.unlocked ? 'text-emerald-400' : 'text-rose-400'
                }
              >
                KERNEL /root: {state.kernelRoot?.unlocked ? 'ODBLOKOWANY' : 'ZABLOKOWANY'}
              </span>
              <span>·</span>
              <span className="tabular-nums">
                {state.resources.allocatedVcpu}/{state.resources.hostTotalVcpu} vCPU ·{' '}
                {state.metrics.memUsedGb.toFixed(1)}/{state.metrics.memTotalGb.toFixed(1)} GiB RAM
              </span>
              <span>·</span>
              <span className="tabular-nums">rewizja #{state.syncRevision}</span>
            </p>
          </div>

          {syncNotice && (
            <div
              role="status"
              className="text-xs font-mono text-emerald-300 border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5"
            >
              {syncNotice}
            </div>
          )}
        </div>

        {/* Active Air-Gap Local Fleet Lockdown & Firewall Banner */}
        {localLockdownActive && (
          <div
            role="status"
            data-testid="fleet-local-lockdown-banner"
            className="shrink-0 border border-rose-500/60 bg-rose-950/35 text-xs font-mono text-rose-100"
          >
            <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Lock className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="truncate">
                  <strong className="text-white">FLOTA LOKALNIE (AIR-GAP):</strong> Odpięto wszystkie
                  połączenia zewnętrzne (0 WAN) · Firewall:{' '}
                  <span className="text-amber-300">{state.localLockdown.firewallPolicy}</span> ·
                  Praca wyłącznie na lokalnej magistrali
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="firewall-rules-toggle-btn"
                  onClick={() => setShowFirewallDetails((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-rose-400/50 bg-[#0d111a] text-rose-200 hover:border-rose-300 cursor-pointer"
                >
                  Reguły firewalla ({state.localLockdown.firewallRules.length})
                  {showFirewallDetails ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void toggleLocalFleetLockdown(false)}
                  disabled={lockdownBusy}
                  className="px-3 py-1 bg-emerald-500 text-slate-950 font-sans font-semibold hover:bg-emerald-400 transition-colors cursor-pointer"
                >
                  Przywróć połączenia zewnętrzne
                </button>
              </div>
            </div>

            {showFirewallDetails && (
              <div className="border-t border-rose-500/30 bg-[#080b12] px-4 py-3 grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
                <div className="space-y-1.5">
                  <div className="text-rose-300 font-semibold uppercase tracking-wider">
                    Odpięte połączenia zewnętrzne ({state.localLockdown.detachedTargets.length})
                  </div>
                  {state.localLockdown.detachedTargets.map((target) => (
                    <div key={target} className="text-slate-300 flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-rose-500 shrink-0" />
                      <span>{target}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <div className="text-amber-300 font-semibold uppercase tracking-wider">
                    Aktywne reguły nftables ({state.localLockdown.firewallPolicy})
                  </div>
                  {state.localLockdown.firewallRules.map((rule) => (
                    <div key={rule.id} className="flex items-start gap-2 text-slate-300">
                      <span
                        className={
                          rule.action === 'DROP'
                            ? 'text-rose-400 font-semibold shrink-0'
                            : 'text-emerald-400 font-semibold shrink-0'
                        }
                      >
                        {rule.chain} {rule.action}
                      </span>
                      <span className="text-slate-200">{rule.target}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Fail-Closed Double VPN Kill Switch Banner (when NOT in intentional Air-Gap local mode) */}
        {!vpnActive && !localLockdownActive && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-4 border border-rose-500/60 bg-rose-950/35 px-4 py-3 text-xs font-mono text-rose-200"
          >
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                {state.doubleVpn.blockReason ||
                  'Kill Switch aktywny: wymagane jest wyłącznie połączenie Double VPN.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => updateDoubleVpn({ restoreDoubleVpn: true })}
              className="px-3 py-1.5 bg-emerald-500 text-slate-950 font-sans font-medium hover:bg-emerald-400 transition-colors cursor-pointer shrink-0"
            >
              Przywróć tunel Double VPN
            </button>
          </div>
        )}

        {errorMessage && vpnActive && (
          <div
            role="alert"
            className="flex items-center justify-between gap-4 border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-mono text-rose-300"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={clearError}
              className="text-rose-200 hover:text-white cursor-pointer"
              aria-label="Zamknij komunikat błędu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Live Hyperspace Incoming Notification Strip (visible on non-chat/non-hyperspace tabs when unread) */}
        {latestUnreadHyperspaceNotif && activeView !== 'hyperspace' && activeView !== 'chat' && (
          <div
            role="status"
            data-testid="global-hyperspace-notif-banner"
            className="shrink-0 flex flex-wrap items-center justify-between gap-3 border border-cyan-500/45 bg-[#0a1322] px-4 py-2 text-xs font-mono text-cyan-100"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Bell className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="truncate">
                <strong className="text-cyan-300">
                  POWIADOMIENIE HIPERPRZESTRZENI ({hyperspaceUnreadCount}):
                </strong>{' '}
                {latestUnreadHyperspaceNotif.title} —{' '}
                <span className="text-slate-300">{latestUnreadHyperspaceNotif.metricsSnapshot}</span>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveView('hyperspace')}
                className="px-2.5 py-1 border border-cyan-500/60 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
              >
                Otwórz Hiperprzestrzeń
              </button>
              <button
                type="button"
                onClick={() => void updateLucyNotificationsConfig({ ackAll: true })}
                className="px-2.5 py-1 border border-slate-700 bg-[#0d1422] text-slate-300 hover:border-cyan-500 hover:text-white cursor-pointer"
              >
                Oznacz przeczytane
              </button>
            </div>
          </div>
        )}

        {/* View 1b: Kanał Globalny Hiperprzestrzeni (SSH+MCP @ orbital_station + RAID-1 Mitek_1) */}
        {activeView === 'hyperspace' && (
          <HyperspaceChannelPanel
            state={state}
            hyperspaceBusy={hyperspaceBusy}
            lucyPolling={lucyPolling}
            raidBusy={raidBusy}
            githubSyncing={githubSyncing}
            onScanHyperspace={scanHyperspace}
            onReplyHyperspace={replyHyperspace}
            onDispatchRescue={dispatchHyperspaceRescue}
            onBroadcastEmergency={broadcastEmergencyHyperspace}
            onPollLucyNotifications={pollLucyNotifications}
            onUpdateLucyNotificationsConfig={updateLucyNotificationsConfig}
            onSyncRaidMirror={syncRaidMirror}
            onVerifyRaidMirror={verifyRaidMirror}
            onUpdateRaidVmNode={updateRaidVmNode}
            onSyncGithub={() => syncGithub('bidirectional')}
            onAskNikola={(prompt) => {
              setActiveView('chat');
              void sendChatMessage({ text: prompt });
            }}
            onOpenFleetMap={() => setActiveView('fleet')}
            onDisableAirGap={async () => {
              await toggleLocalFleetLockdown(false);
            }}
            worldRestorationBusy={worldRestorationBusy}
            onDispatchWorldRestoration={dispatchWorldRestoration}
            infraActionBusy={infraActionBusy}
            onDownloadAlexandria={downloadAlexandriaArchive}
            onEncryptVault={encryptCryptoVault}
            onVerifyVault={verifyCryptoVault}
            onEmergencyAiAction={triggerEmergencyAiAction}
            onOpenChat={() => setActiveView('chat')}
          />
        )}

        {/* View 1: Moduł Flota — Mapa Układu Słonecznego UE 5.6 (Mass Effect) + Sensory SSH+MCP */}
        {activeView === 'fleet' && (
          <FleetModulePanel
            state={state}
            fleetScanning={fleetScanning}
            onScanFleet={scanFleet}
            onFleetCommand={sendFleetCommand}
            onSendScanToNikola={(prompt) => {
              setActiveView('chat');
              void sendChatMessage({ text: prompt, runAsRoot: true });
            }}
            onRestoreDoubleVpn={async () => {
              await updateDoubleVpn({ restoreDoubleVpn: true });
            }}
            onCaptureSnapshot={saveSnapshot}
          />
        )}

        {/* View 2: Czat Nikola (Root SSH+MCP z Linux_Shadow_SI_VM @ orbital_station + Fallback Lucy_01) */}
        {activeView === 'chat' && (
          <NikolaChatPanel
            state={state}
            chatSending={chatSending}
            lucyPolling={lucyPolling}
            proactiveBusy={proactiveBusy}
            unlockBusy={unlockBusy}
            infraActionBusy={infraActionBusy}
            onSendChat={sendChatMessage}
            onClearChat={clearChat}
            onPollLucyNotifications={pollLucyNotifications}
            onUpdateLucyNotificationsConfig={updateLucyNotificationsConfig}
            onSwitchView={handleChatSwitchView}
            onScaleBurst={async () => {
              await updateResources({
                mode: 'dynamic',
                profile: 'burst',
                simulatedLoadBoost: 55,
                rebalanceNow: true,
              });
            }}
            onToggleFailover={async (simulateOffline) => {
              await updateVllmHybrid({
                autoFailover: true,
                primary: { health: simulateOffline ? 'OFFLINE' : 'ONLINE' },
              });
            }}
            onSyncSystem={async () => {
              await triggerSync('Synchronizacja systemu z Czatu Nikoli');
            }}
            onRestoreDoubleVpn={async () => {
              await updateDoubleVpn({ restoreDoubleVpn: true });
            }}
            onTriggerProactive={triggerProactiveNikola}
            onUnlockSystem={async () => {
              await unlockSystem('Odblokowanie systemu i KERNEL /root z Czatu Nikoli');
            }}
            onUpdateVllmHybrid={updateVllmHybrid}
            onReprocessPendingRoot={reprocessPendingRoot}
            onSummonChatWidget={summonChatWidget}
          />
        )}

        {/* View 2B: Subagent Nikola Mitek · Przetwarzanie poleceń projektu AI Studio */}
        {activeView === 'subagent' && (
          <SubagentNikolaPanel
            subagentStatus={subagentStatus}
            subagentBusy={subagentBusy}
            onRefreshStatus={refreshSubagentStatus}
            onExecuteCommand={executeSubagentCommand}
            onOpenChat={() => setActiveView('chat')}
            onOpenHyperspace={() => setActiveView('hyperspace')}
          />
        )}

        {/* View 3: Transmisja Unreal Engine 5.6 Enterprise Apex / VM 2D / noVNC */}
        {activeView === 'live' && (
          <LiveDisplayCanvas
            state={state}
            wsStatus={wsStatus}
            rttMs={rttMs}
            vncPassword={vncPassword}
            onPower={sendPower}
            onPointer={sendPointer}
            onKey={sendKey}
            onQualityChange={async (quality) => {
              await updateEndpoint({ quality });
            }}
            onSwitchToNativeWs={async () => {
              await updateEndpoint({ transportMode: 'ue5-pixel-streaming' });
            }}
            onRestoreDoubleVpn={async () => {
              await updateDoubleVpn({ restoreDoubleVpn: true });
            }}
            onCaptureSnapshot={saveSnapshot}
          />
        )}

        {/* View 4: Konsola VM (vLLM SSH+MCP) & Dynamiczna Alokacja Zasobów VM */}
        {activeView === 'console' && (
          <div className="space-y-4">
            <div className="inline-flex border border-slate-800 bg-[#0b1019] p-1 gap-1">
              <button
                type="button"
                onClick={() => setConsoleSubTab('terminal')}
                className={`px-3.5 py-1.5 text-xs font-mono transition-colors whitespace-nowrap cursor-pointer ${
                  consoleSubTab === 'terminal'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Konsola VM (vLLM SSH+MCP)
              </button>
              <button
                type="button"
                onClick={() => setConsoleSubTab('resources')}
                className={`px-3.5 py-1.5 text-xs font-mono transition-colors whitespace-nowrap cursor-pointer ${
                  consoleSubTab === 'resources'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Dynamiczne Zasoby VM
              </button>
            </div>

            {consoleSubTab === 'terminal' ? (
              <VmConsolePanel
                state={state}
                unlockBusy={unlockBusy}
                onSendCommand={sendCommand}
                onUpdateVllmHybrid={updateVllmHybrid}
                onUnlockSystem={unlockSystem}
              />
            ) : (
              <ResourceAllocationPanel state={state} onUpdateResources={updateResources} />
            )}
          </div>
        )}

        {/* View 5: Połączenie (GitHub Nicole + RAID-1 Mitek_1 + Double VPN + vLLM FP8) & Zrzuty i logi */}
        {activeView === 'connection' && (
          <div className="space-y-4">
            <div className="inline-flex border border-slate-800 bg-[#0b1019] p-1 gap-1">
              <button
                type="button"
                onClick={() => setConnectionSubTab('config')}
                className={`px-3.5 py-1.5 text-xs font-mono transition-colors whitespace-nowrap cursor-pointer ${
                  connectionSubTab === 'config'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                GitHub Nicole · RAID-1 · Double VPN i vLLM
              </button>
              <button
                type="button"
                onClick={() => setConnectionSubTab('logs')}
                className={`px-3.5 py-1.5 text-xs font-mono transition-colors whitespace-nowrap cursor-pointer ${
                  connectionSubTab === 'logs'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Zrzuty UE 5.6 i Dziennik Zdarzeń ({state.snapshots.length})
              </button>
            </div>

            {connectionSubTab === 'config' ? (
              <EndpointConfigPanel
                state={state}
                clientId={clientId}
                vncPassword={vncPassword}
                githubSyncing={githubSyncing}
                raidBusy={raidBusy}
                onVncPasswordChange={setVncPassword}
                onSaveEndpoint={updateEndpoint}
                onSaveVllmHybrid={updateVllmHybrid}
                onSaveDoubleVpn={updateDoubleVpn}
                onSyncGithub={syncGithub}
                onUpdateGithubConfig={updateGithubConfig}
                onSyncRaidMirror={syncRaidMirror}
                onVerifyRaidMirror={verifyRaidMirror}
              />
            ) : (
              <SnapshotsLogPanel
                state={state}
                onDeleteSnapshot={deleteSnapshot}
                onGoToLiveForSnapshot={() => setActiveView('live')}
              />
            )}
          </div>
        )}
      </main>

      {/* Always-reachable Nikola Chat dock button when exploring other views */}
      {activeView !== 'chat' && activeView !== 'hyperspace' && (
        <button
          type="button"
          onClick={() => setActiveView('chat')}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 pl-2 pr-4 py-2 border border-cyan-500/70 bg-[#0b1019] text-slate-100 hover:border-cyan-400 hover:bg-[#101829] shadow-xl transition-colors cursor-pointer"
        >
          <img
            src={MEDIA_ASSETS.avatar_nikola}
            alt="Nikola"
            referrerPolicy="no-referrer"
            className="w-7 h-7 object-cover border border-cyan-500/60"
          />
          <MessageSquare className="w-4 h-4 text-cyan-400" />
          <span className="text-xs font-mono font-semibold text-cyan-200">Czat Nikola</span>
        </button>
      )}
    </div>
  );
}
