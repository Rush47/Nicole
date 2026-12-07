import React, { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Cpu,
  GitBranch,
  HardDrive,
  Lock,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { createInitialGithubSyncState, createInitialRaidMirrorState } from '../core/githubRaidMirror';
import { QUALITY_PROFILES } from '../core/vmEngine';
import {
  getVllmModelSpec,
  OPTIMAL_FALLBACK_VLLM_MODEL,
  OPTIMAL_PRIMARY_VLLM_MODEL,
  ORBITAL_ULTRA_COGNITION_MODEL,
  VLLM_MODEL_CATALOG,
} from '../core/vllmHybrid';
import type {
  DoubleVpnPatch,
  GithubSyncDirection,
  HybridNodeHealth,
  StreamQualityProfile,
  TransmissionEndpointConfig,
  TransportMode,
  VllmHybridPatch,
  VmTransmissionState,
  VpnConnectionMode,
  VpnProtocol,
} from '../types/transmission';

interface EndpointConfigPanelProps {
  state: VmTransmissionState;
  clientId: string | null;
  vncPassword: string;
  githubSyncing?: boolean;
  raidBusy?: boolean;
  onVncPasswordChange: (password: string) => void;
  onSaveEndpoint: (
    patch: Partial<TransmissionEndpointConfig>
  ) => Promise<{ ok: boolean; error?: string }>;
  onSaveVllmHybrid: (
    patch: VllmHybridPatch
  ) => Promise<{ ok: boolean; error?: string }>;
  onSaveDoubleVpn: (
    patch: DoubleVpnPatch
  ) => Promise<{ ok: boolean; blocked?: boolean; message?: string; error?: string }>;
  onSyncGithub?: (
    direction?: GithubSyncDirection,
    commitMessage?: string
  ) => Promise<{ ok: boolean; status?: string; message?: string; error?: string }>;
  onUpdateGithubConfig?: (patch: {
    repoName?: string;
    owner?: string;
    branch?: string;
    syncMode?: GithubSyncDirection;
    autoSyncOnSystemSync?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSyncRaidMirror?: (reason?: string) => Promise<{ ok: boolean; error?: string }>;
  onVerifyRaidMirror?: () => Promise<{ ok: boolean; parityMatch?: boolean; error?: string }>;
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('pl-PL', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const EndpointConfigPanel: React.FC<EndpointConfigPanelProps> = ({
  state,
  clientId,
  vncPassword,
  githubSyncing = false,
  raidBusy = false,
  onVncPasswordChange,
  onSaveEndpoint,
  onSaveVllmHybrid,
  onSaveDoubleVpn,
  onSyncGithub,
  onUpdateGithubConfig,
  onSyncRaidMirror,
  onVerifyRaidMirror,
}) => {
  const githubSync = state.githubSync ?? createInitialGithubSyncState(state.lastSyncedAt);
  const raidMirror =
    state.raidMirror ??
    createInitialRaidMirrorState(
      state.lastSyncedAt,
      state.resources.hostTotalVcpu,
      state.metrics.memTotalGb,
      state.resources.hostTotalStorageGb
    );

  // GitHub Nicole bidirectional sync form state
  const [ghRepoName, setGhRepoName] = useState(githubSync.repoName || 'Nicole');
  const [ghOwner, setGhOwner] = useState(githubSync.owner || '');
  const [ghBranch, setGhBranch] = useState(githubSync.branch || 'main');
  const [ghAutoSync, setGhAutoSync] = useState(githubSync.autoSyncOnSystemSync);
  const [ghFeedback, setGhFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [stationName, setStationName] = useState(state.endpoint.stationName);
  const [vmName, setVmName] = useState(state.endpoint.vmName);
  const [transportMode, setTransportMode] = useState<TransportMode>(
    state.endpoint.transportMode
  );
  const [remoteWsUrl, setRemoteWsUrl] = useState(state.endpoint.remoteWsUrl);
  const [quality, setQuality] = useState<StreamQualityProfile>(state.endpoint.quality);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Double VPN-only policy form state
  const [hop1Endpoint, setHop1Endpoint] = useState(state.doubleVpn.hop1.endpoint);
  const [hop1Protocol, setHop1Protocol] = useState<VpnProtocol>(state.doubleVpn.hop1.protocol);
  const [hop2Endpoint, setHop2Endpoint] = useState(state.doubleVpn.hop2.endpoint);
  const [hop2Protocol, setHop2Protocol] = useState<VpnProtocol>(state.doubleVpn.hop2.protocol);
  const [savingVpn, setSavingVpn] = useState(false);
  const [vpnFeedback, setVpnFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  // vLLM SSH+MCP Hybrid form state
  const [autoFailover, setAutoFailover] = useState(state.vllmHybrid.autoFailover);
  const [primarySsh, setPrimarySsh] = useState(state.vllmHybrid.primary.sshTarget);
  const [primaryPort, setPrimaryPort] = useState(String(state.vllmHybrid.primary.sshTunnelPort));
  const [primaryMcp, setPrimaryMcp] = useState(state.vllmHybrid.primary.mcpEndpoint);
  const [primaryModel, setPrimaryModel] = useState(state.vllmHybrid.primary.vllmModel);
  const [primaryHealth, setPrimaryHealth] = useState<HybridNodeHealth>(
    state.vllmHybrid.primary.health
  );

  const [fallbackSsh, setFallbackSsh] = useState(state.vllmHybrid.fallback.sshTarget);
  const [fallbackPort, setFallbackPort] = useState(
    String(state.vllmHybrid.fallback.sshTunnelPort)
  );
  const [fallbackMcp, setFallbackMcp] = useState(state.vllmHybrid.fallback.mcpEndpoint);
  const [fallbackModel, setFallbackModel] = useState(state.vllmHybrid.fallback.vllmModel);
  const [fallbackHealth, setFallbackHealth] = useState<HybridNodeHealth>(
    state.vllmHybrid.fallback.health
  );

  const [savingHybrid, setSavingHybrid] = useState(false);
  const [hybridFeedback, setHybridFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    setGhRepoName(githubSync.repoName || 'Nicole');
    setGhOwner(githubSync.owner || '');
    setGhBranch(githubSync.branch || 'main');
    setGhAutoSync(githubSync.autoSyncOnSystemSync);
  }, [githubSync.repoName, githubSync.owner, githubSync.branch, githubSync.autoSyncOnSystemSync]);

  useEffect(() => {
    setStationName(state.endpoint.stationName);
    setVmName(state.endpoint.vmName);
    setTransportMode(state.endpoint.transportMode);
    setRemoteWsUrl(state.endpoint.remoteWsUrl);
    setQuality(state.endpoint.quality);
  }, [state.endpoint]);

  useEffect(() => {
    setHop1Endpoint(state.doubleVpn.hop1.endpoint);
    setHop1Protocol(state.doubleVpn.hop1.protocol);
    setHop2Endpoint(state.doubleVpn.hop2.endpoint);
    setHop2Protocol(state.doubleVpn.hop2.protocol);
  }, [state.doubleVpn]);

  useEffect(() => {
    setAutoFailover(state.vllmHybrid.autoFailover);
    setPrimarySsh(state.vllmHybrid.primary.sshTarget);
    setPrimaryPort(String(state.vllmHybrid.primary.sshTunnelPort));
    setPrimaryMcp(state.vllmHybrid.primary.mcpEndpoint);
    setPrimaryModel(state.vllmHybrid.primary.vllmModel);
    setPrimaryHealth(state.vllmHybrid.primary.health);

    setFallbackSsh(state.vllmHybrid.fallback.sshTarget);
    setFallbackPort(String(state.vllmHybrid.fallback.sshTunnelPort));
    setFallbackMcp(state.vllmHybrid.fallback.mcpEndpoint);
    setFallbackModel(state.vllmHybrid.fallback.vllmModel);
    setFallbackHealth(state.vllmHybrid.fallback.health);
  }, [state.vllmHybrid]);

  const handleSaveGithubConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateGithubConfig) return;
    setGhFeedback(null);
    const res = await onUpdateGithubConfig({
      repoName: ghRepoName.trim() || 'Nicole',
      owner: ghOwner.trim(),
      branch: ghBranch.trim() || 'main',
      syncMode: 'bidirectional',
      autoSyncOnSystemSync: ghAutoSync,
    });
    if (res.ok) {
      setGhFeedback({
        kind: 'ok',
        text: `Zapisano konfigurację obustronnej synchronizacji GitHub z repozytorium: ${ghRepoName.trim() || 'Nicole'} (branch: ${ghBranch.trim() || 'main'}).`,
      });
    } else if (res.error) {
      setGhFeedback({ kind: 'err', text: res.error });
    }
  };

  const handleTriggerGithubSync = async (direction: GithubSyncDirection) => {
    if (!onSyncGithub) return;
    setGhFeedback(null);
    const res = await onSyncGithub(direction);
    if (res.ok) {
      setGhFeedback({
        kind: 'ok',
        text:
          res.message ||
          `Wykonano synchronizację GitHub (${direction}) z repozytorium ${ghRepoName} oraz lustrzaną replikację RAID-1 na Mitek_1.`,
      });
    } else {
      setGhFeedback({
        kind: 'err',
        text: res.error || res.message || 'Błąd synchronizacji GitHub Nicole.',
      });
    }
  };

  const handleVpnModeSelect = async (mode: VpnConnectionMode) => {
    setVpnFeedback(null);
    const res = await onSaveDoubleVpn({ requestedMode: mode });
    if (res.ok) {
      setVpnFeedback({
        kind: res.blocked ? 'err' : 'ok',
        text: res.message || (res.blocked ? 'Połączenie zablokowane.' : 'Tunel Double VPN aktywny.'),
      });
    } else if (res.error) {
      setVpnFeedback({ kind: 'err', text: res.error });
    }
  };

  const handleVpnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingVpn(true);
    setVpnFeedback(null);
    const res = await onSaveDoubleVpn({
      requestedMode: 'double-vpn',
      hop1: { endpoint: hop1Endpoint, protocol: hop1Protocol, connected: true },
      hop2: { endpoint: hop2Endpoint, protocol: hop2Protocol, connected: true },
    });
    setSavingVpn(false);
    if (res.ok) {
      setVpnFeedback({
        kind: res.blocked ? 'err' : 'ok',
        text: res.message || 'Zapisano tunel Double VPN.',
      });
    } else {
      setVpnFeedback({ kind: 'err', text: res.error || 'Błąd konfiguracji Double VPN.' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    const res = await onSaveEndpoint({
      stationName,
      vmName,
      transportMode,
      remoteWsUrl,
      quality,
    });
    setSaving(false);
    if (res.ok) {
      setFeedback({ kind: 'ok', text: 'Zapisano i zsynchronizowano konfigurację połączenia.' });
    } else {
      setFeedback({
        kind: 'err',
        text: res.error || 'Nie udało się zapisać konfiguracji.',
      });
    }
  };

  const handleHybridSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingHybrid(true);
    setHybridFeedback(null);
    const res = await onSaveVllmHybrid({
      autoFailover,
      primary: {
        sshTarget: primarySsh,
        sshTunnelPort: Number(primaryPort),
        mcpEndpoint: primaryMcp,
        vllmModel: primaryModel,
        health: primaryHealth,
        enabled: true,
      },
      fallback: {
        sshTarget: fallbackSsh,
        sshTunnelPort: Number(fallbackPort),
        mcpEndpoint: fallbackMcp,
        vllmModel: fallbackModel,
        health: fallbackHealth,
        enabled: true,
      },
    });
    setSavingHybrid(false);
    if (res.ok) {
      setHybridFeedback({
        kind: 'ok',
        text: 'Zapisano konfigurację hybrydy vLLM SSH+MCP (orbital_station -> Lucy_01).',
      });
    } else {
      setHybridFeedback({
        kind: 'err',
        text: res.error || 'Nie udało się zapisać konfiguracji hybrydy vLLM.',
      });
    }
  };

  const handleApplyOptimalModels = async () => {
    setSavingHybrid(true);
    setHybridFeedback(null);
    setPrimaryModel(OPTIMAL_PRIMARY_VLLM_MODEL);
    setFallbackModel(OPTIMAL_FALLBACK_VLLM_MODEL);
    const res = await onSaveVllmHybrid({
      primary: { vllmModel: OPTIMAL_PRIMARY_VLLM_MODEL },
      fallback: { vllmModel: OPTIMAL_FALLBACK_VLLM_MODEL },
    });
    setSavingHybrid(false);
    if (res.ok) {
      setHybridFeedback({
        kind: 'ok',
        text: `Ustawiono optymalny zestaw vLLM (FP8): ${OPTIMAL_PRIMARY_VLLM_MODEL} + fallback ${OPTIMAL_FALLBACK_VLLM_MODEL}.`,
      });
    } else {
      setHybridFeedback({
        kind: 'err',
        text: res.error || 'Nie udało się zastosować optymalnych modeli vLLM.',
      });
    }
  };

  const handleActivateOrbitalEngine = async () => {
    setSavingHybrid(true);
    setHybridFeedback(null);
    setPrimaryModel(ORBITAL_ULTRA_COGNITION_MODEL);
    const res = await onSaveVllmHybrid({
      primary: {
        vllmModel: ORBITAL_ULTRA_COGNITION_MODEL,
        health: 'ONLINE',
        enabled: true,
      },
    });
    setSavingHybrid(false);
    if (res.ok) {
      setHybridFeedback({
        kind: 'ok',
        text: `Aktywowano nowy silnik z orbital_station: ${ORBITAL_ULTRA_COGNITION_MODEL} (v.3.0.0-PRO · Binarna Hiperprzestrzeń · akceleracja Lucy_01–10000).`,
      });
    } else {
      setHybridFeedback({
        kind: 'err',
        text: res.error || 'Nie udało się aktywować silnika Orbital_VLLM_Ultra_Cognition.',
      });
    }
  };

  const primaryModelSpec = getVllmModelSpec(primaryModel);
  const fallbackModelSpec = getVllmModelSpec(fallbackModel);

  return (
    <div className="space-y-6">
      {/* Full GitHub Bidirectional Sync (repo: Nicole · Secrets: GITHUB_TOKEN) + RAID-1 Mitek_1 Mirror Panel */}
      <section
        data-testid="github-nicole-raid1-panel"
        className="border border-cyan-500/40 bg-[#0e131d] p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <GitBranch className="w-4 h-4 text-cyan-400" />
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Pełna integracja GitHub (Synchronizacja Obustronna Pull ⇄ Push) · Repozytorium:{' '}
                <span className="text-cyan-300 font-mono">{githubSync.repoName}</span> + Macierz
                Lustrzana RAID-1 (<span className="text-emerald-300 font-mono">Mitek_1</span>)
              </h2>
            </div>
            <p className="text-xs font-mono text-slate-400">
              Token autoryzacji odczytywany bezpiecznie po stronie serwera ze zmiennej{' '}
              <code className="text-cyan-300">{githubSync.secretEnvVarName}</code> w panelu{' '}
              <strong className="text-slate-200">Secrets</strong> · Lokalny silnik Git:{' '}
              <span className="text-emerald-300">{githubSync.localGitDir}</span> · Lustro 1:1:{' '}
              <span className="text-emerald-300">
                {raidMirror.arrayName} [UU] {raidMirror.syncPercent}% (
                {raidMirror.mitek1MirrorLeg.vmId})
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="github-token-secret-status"
              className={`px-2.5 py-1 text-xs font-mono border ${
                githubSync.tokenConfiguredInSecrets
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 font-semibold'
                  : 'border-amber-500/50 bg-amber-500/15 text-amber-200 font-semibold'
              }`}
            >
              {githubSync.tokenConfiguredInSecrets
                ? `TOKEN W SECRETS: AKTYWNY (${githubSync.owner ? `${githubSync.owner}/${githubSync.repoName}` : githubSync.repoName})`
                : `OCZEKUJE NA TOKEN W SECRETS (${githubSync.secretEnvVarName})`}
            </span>

            <button
              type="button"
              data-testid="github-bidirectional-sync-btn"
              onClick={() => void handleTriggerGithubSync('bidirectional')}
              disabled={githubSyncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${githubSyncing ? 'animate-spin' : ''}`} />
              Synchronizuj obustronnie (Pull ⇄ Push)
            </button>

            <button
              type="button"
              data-testid="github-pull-btn"
              onClick={() => void handleTriggerGithubSync('pull')}
              disabled={githubSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-400 disabled:opacity-50 cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5 text-cyan-400" />
              Pull ← {githubSync.repoName}
            </button>

            <button
              type="button"
              data-testid="github-push-btn"
              onClick={() => void handleTriggerGithubSync('push')}
              disabled={githubSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              <ArrowUpFromLine className="w-3.5 h-3.5 text-emerald-400" />
              Push → {githubSync.repoName}
            </button>
          </div>
        </div>

        {/* Configuration Form + RAID-1 1:1 Mirror Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSaveGithubConfig} className="lg:col-span-7 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="gh-repo-name-input"
                  className="block text-[11px] font-mono text-slate-400 uppercase"
                >
                  Repozytorium GitHub
                </label>
                <input
                  id="gh-repo-name-input"
                  data-testid="gh-repo-name-input"
                  type="text"
                  value={ghRepoName}
                  onChange={(e) => setGhRepoName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                  required
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="gh-owner-input"
                  className="block text-[11px] font-mono text-slate-400 uppercase"
                >
                  Właściciel / Organizacja (auto z tokena)
                </label>
                <input
                  id="gh-owner-input"
                  type="text"
                  value={ghOwner}
                  onChange={(e) => setGhOwner(e.target.value)}
                  placeholder="Auto-detekcja po wpisaniu GITHUB_TOKEN"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="gh-branch-input"
                  className="block text-[11px] font-mono text-slate-400 uppercase"
                >
                  Gałąź (Branch)
                </label>
                <input
                  id="gh-branch-input"
                  type="text"
                  value={ghBranch}
                  onChange={(e) => setGhBranch(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                  required
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-mono text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ghAutoSync}
                  onChange={(e) => setGhAutoSync(e.target.checked)}
                  className="accent-cyan-500 w-4 h-4 shrink-0"
                />
                <span>
                  Automatyczna obustronna synchronizacja z repozytorium{' '}
                  <strong className="text-cyan-300">{ghRepoName || 'Nicole'}</strong> + replikacja
                  RAID-1 przy każdym kliknięciu „Synchronizuj system”
                </span>
              </label>

              <button
                type="submit"
                data-testid="gh-save-config-btn"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-mono font-semibold border border-cyan-500/60 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Zapisz konfigurację GitHub Nicole
              </button>
            </div>

            <div className="border border-slate-800 bg-[#07090e] p-3 text-xs font-mono text-slate-300 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Lokalny commit HEAD:{' '}
                  <code className="text-cyan-300">{githubSync.localHeadSha}</code> · Zdalny HEAD:{' '}
                  <code className="text-emerald-300">
                    {githubSync.remoteHeadSha ?? 'oczekuje na GITHUB_TOKEN'}
                  </code>
                </span>
                <span>
                  Remote: <code className="text-cyan-300">{githubSync.remoteUrl}</code>
                </span>
              </div>
              <div className="text-slate-400">
                {githubSync.history[0]?.summary ??
                  'Skonfigurowano obustronną synchronizację GitHub (repozytorium: Nicole) oraz lustro RAID-1 na statku Mitek_1.'}
              </div>
            </div>
          </form>

          {/* Right: RAID-1 Mirror Array Status Card (Linux_Shadow_SI_VM <-> VM_Mitek_1_Mirror_RAID1) */}
          <div className="lg:col-span-5 border border-emerald-500/35 bg-[#07090e] p-4 space-y-3 text-xs font-mono">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                <HardDrive className="w-4 h-4 text-emerald-400" />
                Macierz Lustrzana {raidMirror.raidLevel} ({raidMirror.arrayName})
              </span>
              <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                [UU] {raidMirror.syncPercent}%
              </span>
            </div>

            <div className="space-y-1 text-[11px] text-slate-300">
              <div>
                • Noga #0 (Primary): <strong className="text-slate-100">{raidMirror.primaryLeg.vmId}</strong> ({raidMirror.primaryLeg.devicePath})
              </div>
              <div>
                • Noga #1 (Lustro 1:1):{' '}
                <strong className="text-cyan-300">{raidMirror.mitek1MirrorLeg.vmId}</strong> na statku{' '}
                <strong className="text-white">Mitek_1</strong> ({raidMirror.mitek1MirrorLeg.devicePath})
              </div>
              <div>
                • Katalog lustra:{' '}
                <code className="text-cyan-300">{raidMirror.mirrorDirectory}</code> (
                {raidMirror.mirroredFilesCount} plików)
              </div>
              <div>
                • Suma parzystości SHA-256:{' '}
                <code className="text-emerald-300">
                  {raidMirror.systemChecksumSha256.slice(0, 24)}...
                </code>
              </div>
            </div>

            <div className="pt-1 flex flex-wrap items-center gap-2">
              {onSyncRaidMirror && (
                <button
                  type="button"
                  data-testid="connection-raid-sync-btn"
                  onClick={() => void onSyncRaidMirror()}
                  disabled={raidBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  Synchronizuj RAID-1 (1:1 → Mitek_1)
                </button>
              )}
              {onVerifyRaidMirror && (
                <button
                  type="button"
                  data-testid="connection-raid-verify-btn"
                  onClick={() => void onVerifyRaidMirror()}
                  disabled={raidBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#0e131d] text-slate-200 hover:border-cyan-400 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                  Weryfikuj parzystość
                </button>
              )}
            </div>
          </div>
        </div>

        {ghFeedback && (
          <div
            className={`px-3.5 py-2 text-xs font-mono border ${
              ghFeedback.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {ghFeedback.text}
          </div>
        )}
      </section>

      {/* Strict Double VPN-Only Enforcement Policy Panel */}
      <form
        onSubmit={handleVpnSubmit}
        className={`border p-6 space-y-5 ${
          state.doubleVpn.tunnelActive
            ? 'border-emerald-500/35 bg-[#0e131d]'
            : 'border-rose-500/60 bg-rose-950/20'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              {state.doubleVpn.tunnelActive ? (
                <Lock className="w-4 h-4 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-rose-400" />
              )}
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Reguła połączenia: Tylko Double VPN (Fail-Closed)
              </h2>
            </div>
            <p className="mt-1 text-xs font-mono text-slate-400">
              {state.doubleVpn.tunnelActive
                ? `● Tunel dwuskokowy aktywny: ${state.doubleVpn.hop1.endpoint} → ${state.doubleVpn.hop2.endpoint} · zablokowane próby: ${state.doubleVpn.blockedAttemptsCount}`
                : `✖ KILL SWITCH AKTYWNY — ${state.doubleVpn.blockReason}`}
            </p>
          </div>

          {!state.doubleVpn.tunnelActive && (
            <button
              type="button"
              onClick={() => onSaveDoubleVpn({ restoreDoubleVpn: true })}
              className="px-3.5 py-2 text-xs font-medium bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-colors cursor-pointer"
            >
              Przywróć tunel Double VPN
            </button>
          )}
        </div>

        {/* Connection Mode Enforcement Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => handleVpnModeSelect('double-vpn')}
            className={`p-3 text-left border transition-colors cursor-pointer ${
              state.doubleVpn.requestedMode === 'double-vpn' && state.doubleVpn.tunnelActive
                ? 'border-emerald-500 bg-emerald-500/10 text-slate-100'
                : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-700'
            }`}
          >
            <div className="text-xs font-semibold">Double VPN (2× Hop)</div>
            <div className="mt-0.5 text-[11px] font-mono text-emerald-400">
              DOZWOLONE · jedyny akceptowany tryb
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleVpnModeSelect('single-vpn')}
            className={`p-3 text-left border transition-colors cursor-pointer ${
              state.doubleVpn.requestedMode === 'single-vpn'
                ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-rose-500/50'
            }`}
          >
            <div className="text-xs font-semibold">Pojedynczy VPN (1× Hop)</div>
            <div className="mt-0.5 text-[11px] font-mono text-rose-400">
              ZABLOKOWANE · uruchamia Kill Switch
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleVpnModeSelect('direct')}
            className={`p-3 text-left border transition-colors cursor-pointer ${
              state.doubleVpn.requestedMode === 'direct'
                ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-rose-500/50'
            }`}
          >
            <div className="text-xs font-semibold">Połączenie bezpośrednie</div>
            <div className="mt-0.5 text-[11px] font-mono text-rose-400">
              ZABLOKOWANE · uruchamia Kill Switch
            </div>
          </button>
        </div>

        {/* Hop 1 & Hop 2 Endpoints */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-200 font-semibold">Hop 1 · Węzeł wejściowy</span>
              <span
                className={state.doubleVpn.hop1.connected ? 'text-emerald-400' : 'text-rose-400'}
              >
                {state.doubleVpn.hop1.connected ? 'POŁĄCZONY' : 'ROZŁĄCZONY'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={hop1Endpoint}
                onChange={(e) => setHop1Endpoint(e.target.value)}
                aria-label="Endpoint Hop 1"
                className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                required
              />
              <select
                value={hop1Protocol}
                onChange={(e) => setHop1Protocol(e.target.value as VpnProtocol)}
                aria-label="Protokół Hop 1"
                className="px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
              >
                <option value="WireGuard">WireGuard</option>
                <option value="OpenVPN-DCO">OpenVPN-DCO</option>
              </select>
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-200 font-semibold">Hop 2 · Węzeł wyjściowy</span>
              <span
                className={state.doubleVpn.hop2.connected ? 'text-emerald-400' : 'text-rose-400'}
              >
                {state.doubleVpn.hop2.connected ? 'POŁĄCZONY' : 'ROZŁĄCZONY'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={hop2Endpoint}
                onChange={(e) => setHop2Endpoint(e.target.value)}
                aria-label="Endpoint Hop 2"
                className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                required
              />
              <select
                value={hop2Protocol}
                onChange={(e) => setHop2Protocol(e.target.value as VpnProtocol)}
                aria-label="Protokół Hop 2"
                className="px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
              >
                <option value="WireGuard">WireGuard</option>
                <option value="OpenVPN-DCO">OpenVPN-DCO</option>
              </select>
            </div>
          </div>
        </div>

        {vpnFeedback && (
          <div
            className={`px-3.5 py-2 text-xs font-mono border ${
              vpnFeedback.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {vpnFeedback.text}
          </div>
        )}

        <button
          type="submit"
          disabled={savingVpn}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          Zapisz i zweryfikuj Double VPN
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Connection Configuration Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 border border-slate-800 bg-[#0e131d] p-6 space-y-5"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Konfiguracja łącza transmisji
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Ustaw węzeł docelowy, tryb strumieniowania obrazu i parametry jakości dla maszyny wirtualnej.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="station-input"
                className="block text-xs font-mono text-slate-400 uppercase"
              >
                Węzeł stacji
              </label>
              <input
                id="station-input"
                type="text"
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="vm-input"
                className="block text-xs font-mono text-slate-400 uppercase"
              >
                Docelowa maszyna VM
              </label>
              <input
                id="vm-input"
                type="text"
                value={vmName}
                onChange={(e) => setVmName(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-mono text-slate-400 uppercase">
              Tryb transportu transmisji
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setTransportMode('ue5-pixel-streaming')}
                className={`p-3 text-left border transition-colors cursor-pointer ${
                  transportMode === 'ue5-pixel-streaming'
                    ? 'border-cyan-500 bg-cyan-500/10 text-slate-100'
                    : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="text-sm font-medium">Unreal Engine 5.6 Enterprise Apex</div>
                <div className="mt-0.5 text-xs font-mono text-slate-400">
                  MegaLights / Lumen GI / Nanite Tessellation 3D + Pixel Streaming 2.0
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTransportMode('ws-native')}
                className={`p-3 text-left border transition-colors cursor-pointer ${
                  transportMode === 'ws-native'
                    ? 'border-cyan-500 bg-cyan-500/10 text-slate-100'
                    : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="text-sm font-medium">Ekran VM 2D (WS)</div>
                <div className="mt-0.5 text-xs font-mono text-slate-400">
                  /ws/live-transmission · pulpit 2D
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTransportMode('novnc-rfb')}
                className={`p-3 text-left border transition-colors cursor-pointer ${
                  transportMode === 'novnc-rfb'
                    ? 'border-cyan-500 bg-cyan-500/10 text-slate-100'
                    : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="text-sm font-medium">Zewnętrzny noVNC</div>
                <div className="mt-0.5 text-xs font-mono text-slate-400">
                  Klient RFB (wss:// · Double VPN)
                </div>
              </button>
            </div>
          </div>

          {transportMode === 'novnc-rfb' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
              <div className="sm:col-span-2 space-y-1.5">
                <label
                  htmlFor="ws-url-input"
                  className="block text-xs font-mono text-slate-400 uppercase"
                >
                  Adres WebSocket noVNC / websockify
                </label>
                <input
                  id="ws-url-input"
                  type="text"
                  value={remoteWsUrl}
                  onChange={(e) => setRemoteWsUrl(e.target.value)}
                  placeholder="wss://orbital-station.local:6080/websockify"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="vnc-pass-input"
                  className="block text-xs font-mono text-slate-400 uppercase"
                >
                  Hasło VNC (sesyjne)
                </label>
                <input
                  id="vnc-pass-input"
                  type="password"
                  value={vncPassword}
                  onChange={(e) => onVncPasswordChange(e.target.value)}
                  placeholder="Opcjonalne"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="profile-select"
              className="block text-xs font-mono text-slate-400 uppercase"
            >
              Profil kodowania obrazu
            </label>
            <select
              id="profile-select"
              value={quality}
              onChange={(e) => setQuality(e.target.value as StreamQualityProfile)}
              className="w-full sm:w-72 px-3 py-2 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 focus:border-cyan-500"
            >
              {Object.values(QUALITY_PROFILES).map((q) => (
                <option key={q.id} value={q.id}>
                  {q.label} (~{q.baseBitrateMbps} Mbps)
                </option>
              ))}
            </select>
          </div>

          {feedback && (
            <div
              className={`px-3.5 py-2 text-xs font-mono border ${
                feedback.kind === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {saving ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              Zapisz konfigurację
            </button>
          </div>
        </form>

        {/* Right: Link Spec + Live Operators Presence */}
        <div className="lg:col-span-5 space-y-6">
          <div className="border border-slate-800 bg-[#0e131d] p-6">
            <div className="flex items-center gap-2 text-slate-100 font-display text-base font-semibold mb-4">
              <ShieldCheck className="w-4 h-4 text-cyan-400" />
              Parametry aktywnego węzła
            </div>
            <dl className="divide-y divide-slate-800/80 text-xs font-mono">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Stacja / VM</dt>
                <dd className="text-slate-100 text-right">
                  {state.endpoint.stationName} / {state.endpoint.vmName}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Silnik klienta</dt>
                <dd className="text-cyan-300 text-right">{state.endpoint.engineName}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Jądro systemu</dt>
                <dd className="text-slate-200 text-right">{state.endpoint.kernelVersion}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Adres IP VM</dt>
                <dd className="text-slate-200 text-right">{state.endpoint.ipAddress}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Silnik AI (orbital_station)</dt>
                <dd className="text-emerald-300 font-semibold text-right">
                  {state.vllmHybrid.primary.vllmModel}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Aktywny potok vLLM</dt>
                <dd className="text-cyan-400 text-right">
                  {state.vllmHybrid.telemetry.activeNodeLabel}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Rewizja synchronizacji</dt>
                <dd className="text-slate-100 text-right tabular-nums">
                  #{state.syncRevision} · {formatShortTime(state.lastSyncedAt)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="border border-slate-800 bg-[#0e131d] p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 text-slate-100 font-display text-base font-semibold">
                <Users className="w-4 h-4 text-cyan-400" />
                Połączeni operatorzy
              </div>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {state.operators.length} aktywnych
              </span>
            </div>

            {state.operators.length === 0 ? (
              <p className="text-xs font-mono text-slate-400">
                Brak aktywnych sesji WebSocket.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 font-medium">Sesja</th>
                      <th className="py-2 font-medium">Tryb</th>
                      <th className="py-2 font-medium text-right">Połączono</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {state.operators.map((op) => (
                      <tr key={op.clientId} className="h-9">
                        <td className="py-2 text-slate-200">
                          {op.label}
                          {op.clientId === clientId && (
                            <span className="ml-2 text-cyan-400">(ta sesja)</span>
                          )}
                        </td>
                        <td className="py-2 text-slate-400">{op.transport}</td>
                        <td className="py-2 text-right text-slate-300 tabular-nums">
                          {formatShortTime(op.connectedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hybrid vLLM (SSH + MCP) Pipeline Configuration */}
      <form
        onSubmit={handleHybridSubmit}
        className="border border-slate-800 bg-[#0e131d] p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-cyan-400" />
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Hybryda vLLM (SSH + MCP): orbital_station → Fallback Lucy_01
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              Każde polecenie konsoli VM jest przetwarzane przez silnik vLLM w tunelu SSH+MCP na węźle głównym z automatycznym przełączeniem na statek Lucy_01.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-mono text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoFailover}
              onChange={(e) => setAutoFailover(e.target.checked)}
              className="accent-cyan-500 w-4 h-4"
            />
            Automatyczny fallback na Lucy_01
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Primary: orbital_station */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <span className="text-sm font-medium text-slate-100">
                Węzeł główny · orbital_station
              </span>
              <select
                value={primaryHealth}
                onChange={(e) => setPrimaryHealth(e.target.value as HybridNodeHealth)}
                aria-label="Status węzła orbital_station"
                className="px-2 py-1 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-200"
              >
                <option value="ONLINE">ONLINE</option>
                <option value="DEGRADED">DEGRADED</option>
                <option value="OFFLINE">OFFLINE</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-[11px] font-mono text-slate-400 uppercase">
                  Tunel SSH (user@host:port)
                </label>
                <input
                  type="text"
                  value={primarySsh}
                  onChange={(e) => setPrimarySsh(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-mono text-slate-400 uppercase">
                  Port vLLM
                </label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={primaryPort}
                  onChange={(e) => setPrimaryPort(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100 tabular-nums"
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-mono text-slate-400 uppercase">
                Mostek MCP
              </label>
              <input
                type="text"
                value={primaryMcp}
                onChange={(e) => setPrimaryMcp(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="primary-vllm-preset"
                className="block text-[11px] font-mono text-slate-400 uppercase"
              >
                Katalog modeli vLLM (orbital_station · Mitek_1 · wybór #1: Orbital_VLLM_Ultra_Cognition)
              </label>
              <select
                id="primary-vllm-preset"
                value={primaryModelSpec ? primaryModelSpec.id : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    setPrimaryModel(e.target.value);
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
              >
                {VLLM_MODEL_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} · {m.vramRequirement}
                  </option>
                ))}
                {!primaryModelSpec && (
                  <option value="__custom__">Własny model HuggingFace / vLLM</option>
                )}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="primary-vllm-model"
                className="block text-[11px] font-mono text-slate-400 uppercase"
              >
                ID modelu vLLM (HuggingFace / lokalny)
              </label>
              <input
                id="primary-vllm-model"
                type="text"
                value={primaryModel}
                onChange={(e) => setPrimaryModel(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                required
              />
              {primaryModelSpec && (
                <p className="text-[11px] font-mono text-slate-400">
                  {primaryModelSpec.quantization} · {primaryModelSpec.architecture} · ctx {primaryModelSpec.contextWindow} · {primaryModelSpec.vramRequirement} — {primaryModelSpec.summary}
                </p>
              )}
            </div>
          </div>

          {/* Fallback: Lucy_01 */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <span className="text-sm font-medium text-slate-100">
                Węzeł zapasowy (Fallback) · statek Lucy_01
              </span>
              <select
                value={fallbackHealth}
                onChange={(e) => setFallbackHealth(e.target.value as HybridNodeHealth)}
                aria-label="Status węzła Lucy_01"
                className="px-2 py-1 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-200"
              >
                <option value="ONLINE">ONLINE</option>
                <option value="DEGRADED">DEGRADED</option>
                <option value="OFFLINE">OFFLINE</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-[11px] font-mono text-slate-400 uppercase">
                  Tunel SSH (user@host:port)
                </label>
                <input
                  type="text"
                  value={fallbackSsh}
                  onChange={(e) => setFallbackSsh(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-mono text-slate-400 uppercase">
                  Port vLLM
                </label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={fallbackPort}
                  onChange={(e) => setFallbackPort(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100 tabular-nums"
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-mono text-slate-400 uppercase">
                Mostek MCP
              </label>
              <input
                type="text"
                value={fallbackMcp}
                onChange={(e) => setFallbackMcp(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="fallback-vllm-preset"
                className="block text-[11px] font-mono text-slate-400 uppercase"
              >
                Katalog modeli vLLM (Lucy_01 · Fallback)
              </label>
              <select
                id="fallback-vllm-preset"
                value={fallbackModelSpec ? fallbackModelSpec.id : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    setFallbackModel(e.target.value);
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
              >
                {VLLM_MODEL_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} · {m.vramRequirement}
                  </option>
                ))}
                {!fallbackModelSpec && (
                  <option value="__custom__">Własny model HuggingFace / vLLM</option>
                )}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="fallback-vllm-model"
                className="block text-[11px] font-mono text-slate-400 uppercase"
              >
                ID modelu vLLM (HuggingFace / lokalny)
              </label>
              <input
                id="fallback-vllm-model"
                type="text"
                value={fallbackModel}
                onChange={(e) => setFallbackModel(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0e131d] border border-slate-700 text-slate-100"
                required
              />
              {fallbackModelSpec && (
                <p className="text-[11px] font-mono text-slate-400">
                  {fallbackModelSpec.quantization} · {fallbackModelSpec.architecture} · ctx {fallbackModelSpec.contextWindow} · {fallbackModelSpec.vramRequirement} — {fallbackModelSpec.summary}
                </p>
              )}
            </div>
          </div>
        </div>

        {hybridFeedback && (
          <div
            className={`px-3.5 py-2 text-xs font-mono border ${
              hybridFeedback.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {hybridFeedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs font-mono text-slate-400">
            Zewnętrzne klucze i adresy serwerowe vLLM/MCP są wczytywane wyłącznie po stronie serwera ze zmiennych środowiskowych (.env).
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="activate-orbital-engine-btn"
              onClick={handleActivateOrbitalEngine}
              disabled={savingHybrid}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-emerald-500/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Aktywuj Orbital_VLLM_Ultra_Cognition (orbital_station)
            </button>
            <button
              type="button"
              onClick={handleApplyOptimalModels}
              disabled={savingHybrid}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-cyan-500/50 bg-[#131a27] text-cyan-300 hover:border-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ustaw optymalny zestaw vLLM (FP8)
            </button>
            <button
              type="submit"
              disabled={savingHybrid}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Save className="w-4 h-4" />
              Zapisz hybrydę vLLM
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
