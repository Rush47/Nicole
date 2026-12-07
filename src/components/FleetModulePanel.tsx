import React, { useMemo, useState } from 'react';
import { Compass, MessageSquare, Radar, Radio, Scan, ShieldAlert } from 'lucide-react';
import type {
  FleetCommandRequest,
  FleetScanRequest,
  VmTransmissionState,
} from '../types/transmission';
import { FleetSolarMapViewport } from './FleetSolarMapViewport';

interface FleetModulePanelProps {
  state: VmTransmissionState;
  fleetScanning: boolean;
  onScanFleet: (req: FleetScanRequest) => Promise<{ ok: boolean; error?: string }>;
  onFleetCommand: (req: FleetCommandRequest) => Promise<{ ok: boolean; error?: string }>;
  onSendScanToNikola: (prompt: string) => void;
  onRestoreDoubleVpn: () => Promise<void>;
  onCaptureSnapshot: (dataUrl: string, label?: string) => Promise<boolean>;
}

function formatDistanceKm(km: number): string {
  if (km >= 1_000_000) {
    return `${(km / 1_000_000).toFixed(2)} mln km`;
  }
  return `${km.toLocaleString('pl-PL')} km`;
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

export const FleetModulePanel: React.FC<FleetModulePanelProps> = ({
  state,
  fleetScanning,
  onScanFleet,
  onFleetCommand,
  onSendScanToNikola,
  onRestoreDoubleVpn,
  onCaptureSnapshot,
}) => {
  const { fleet } = state;
  const vpnActive = state.doubleVpn.tunnelActive || Boolean(state.localLockdown?.active);
  const [scanPulseNonce, setScanPulseNonce] = useState(0);
  const [scanPulseScope, setScanPulseScope] = useState<'single' | 'system'>('single');
  const [hoveredBandIdx, setHoveredBandIdx] = useState<number | null>(null);
  const [coursePlanetId, setCoursePlanetId] = useState('jupiter');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const selectedAsset = useMemo(
    () => fleet.assets.find((a) => a.id === fleet.selectedAssetId) ?? fleet.assets[0],
    [fleet.assets, fleet.selectedAssetId]
  );

  const selectedPlanet = useMemo(
    () => fleet.planets.find((p) => p.id === selectedAsset?.orbitBodyId),
    [fleet.planets, selectedAsset]
  );

  const handleSelectAsset = async (assetId: string) => {
    setFeedback(null);
    await onFleetCommand({ assetId, action: 'select' });
  };

  const handleRunScan = async (scope: 'single' | 'system', deepScan = false) => {
    setFeedback(null);
    setScanPulseScope(scope);
    setScanPulseNonce((n) => n + 1);
    const res = await onScanFleet({
      scope,
      assetId: selectedAsset?.id,
      deepScan,
    });
    if (res.ok) {
      setFeedback({
        kind: 'ok',
        text:
          scope === 'system'
            ? `Wykonano pełny skan sensorów Układu Słonecznego (${fleet.assets.length} obiektów) przez SSH+MCP.`
            : `Zaktualizowano odczyt sensorów dla ${selectedAsset?.name} przez hybrydę SSH+MCP.`,
      });
    } else if (res.error) {
      setFeedback({ kind: 'err', text: res.error });
    }
  };

  const handlePlotCourse = async () => {
    if (!selectedAsset) return;
    setFeedback(null);
    const res = await onFleetCommand({
      assetId: selectedAsset.id,
      action: 'plot-course',
      targetPlanetId: coursePlanetId,
    });
    if (res.ok) {
      const targetName = fleet.planets.find((p) => p.id === coursePlanetId)?.name ?? coursePlanetId;
      setFeedback({
        kind: 'ok',
        text: `Wyznaczono kurs ${selectedAsset.name} -> orbita ${targetName} (potwierdzono SSH+MCP).`,
      });
    } else if (res.error) {
      setFeedback({ kind: 'err', text: res.error });
    }
  };

  const activeSpectrum = selectedAsset?.lastScan.spectrum ?? [];
  const activeBand =
    hoveredBandIdx !== null && activeSpectrum[hoveredBandIdx]
      ? activeSpectrum[hoveredBandIdx]
      : activeSpectrum[0];

  const isStationary = selectedAsset?.kind === 'station' || selectedAsset?.kind === 'relay';

  return (
    <div className="space-y-5">
      {/* Double VPN Gate Check for Fleet Telemetry */}
      {!vpnActive ? (
        <div className="border border-rose-500/60 bg-rose-950/25 p-8 text-center">
          <ShieldAlert className="w-9 h-9 text-rose-400 mx-auto mb-3" />
          <h2 className="font-display text-lg font-semibold text-rose-200">
            Moduł Flota wstrzymany · Wymagany tunel Double VPN
          </h2>
          <p className="mt-1.5 text-xs font-mono text-slate-300 max-w-xl mx-auto">
            {state.doubleVpn.blockReason ||
              'Telemetria floty oraz skany sensorów SSH+MCP z orbital_station działają wyłącznie przez aktywny tunel Double VPN.'}
          </p>
          <button
            type="button"
            onClick={onRestoreDoubleVpn}
            className="mt-4 px-4 py-2 text-xs font-medium bg-emerald-500 text-slate-950 hover:bg-emerald-400 cursor-pointer"
          >
            Przywróć tunel Double VPN
          </button>
        </div>
      ) : (
        <FleetSolarMapViewport
          fleet={fleet}
          doubleVpnActive={vpnActive}
          scanPulseNonce={scanPulseNonce}
          scanPulseScope={scanPulseScope}
          scanning={fleetScanning}
          onSelectAsset={handleSelectAsset}
          onScanSelected={() => handleRunScan('single', false)}
          onScanSystem={() => handleRunScan('system', true)}
          onCaptureSnapshot={onCaptureSnapshot}
        />
      )}

      {/* SSH + MCP Hybrid Fleet Control Ribbon */}
      <div className="border border-slate-800 bg-[#0e131d] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-mono text-slate-300 space-y-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Radio className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="text-slate-100 font-semibold">Hybryda SSH+MCP Floty:</span>
            <span className={fleet.usedFallback ? 'text-amber-300' : 'text-cyan-300'}>
              {fleet.activeMcpRoute}
            </span>
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            Jednostki: {fleet.assets.length} · Planety: {fleet.planets.length} · Wykonane skany:{' '}
            {fleet.totalScansCount} · Ostatni sweep: {formatShortTime(fleet.lastGlobalSweepAt)}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleRunScan('single', true)}
            disabled={fleetScanning || !vpnActive}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Radar className="w-3.5 h-3.5" />
            {fleetScanning ? 'Skanowanie SSH+MCP...' : 'Głęboki skan sensorów'}
          </button>
          <button
            type="button"
            onClick={() => handleRunScan('system', true)}
            disabled={fleetScanning || !vpnActive}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-700 bg-[#131a27] text-slate-200 hover:border-cyan-500 disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Scan className="w-3.5 h-3.5" />
            Skan całego układu
          </button>
          {selectedAsset && (
            <button
              type="button"
              onClick={() =>
                onSendScanToNikola(
                  `/root fleet status — przeanalizuj skan sensorów dla ${selectedAsset.name} (${selectedAsset.orbitAu} AU, SNR ${selectedAsset.lastScan.signalToNoiseDb} dB, promieniowanie ${selectedAsset.lastScan.radiationMsvH} mSv/h)`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-cyan-500/50 bg-[#131a27] text-cyan-300 hover:border-cyan-400 whitespace-nowrap cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Analizuj w Czacie Nikoli
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-4 py-2 text-xs font-mono border ${
            feedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Lower Asymmetric Console: Selected Asset Sensor Telemetry (7 cols) + Fleet Roster (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Selected Asset Sensor Scan & Telemetry */}
        {selectedAsset && (
          <section className="xl:col-span-7 border border-slate-800 bg-[#0e131d] p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <div className="text-xs font-mono text-cyan-400">
                  {selectedAsset.callsign} · {selectedPlanet?.name ?? selectedAsset.orbitBodyId} (
                  {selectedAsset.orbitAu.toFixed(2)} AU)
                </div>
                <h2 className="font-display text-xl font-semibold text-slate-100 mt-0.5">
                  {selectedAsset.name}
                </h2>
                <p className="text-xs text-slate-400 mt-1">{selectedAsset.role}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                    SSH+MCP: POŁĄCZONO
                  </span>
                  <span className="px-2 py-0.5 border border-slate-700 bg-[#07090e] text-cyan-300">
                    SSH: {selectedAsset.sshTarget}
                  </span>
                  <span className="px-2 py-0.5 border border-slate-700 bg-[#07090e] text-slate-300">
                    MCP: {selectedAsset.mcpTool}
                  </span>
                </div>
              </div>

              <div className="text-right font-mono text-xs tabular-nums">
                <div className="text-slate-200">
                  Kadłub {selectedAsset.hullIntegrity}% · Reaktor {selectedAsset.reactorOutputPct}%
                </div>
                <div className="text-slate-400 mt-0.5">
                  Prędkość {selectedAsset.velocityKms.toFixed(1)} km/s · Kurs{' '}
                  {selectedAsset.headingDeg}°
                </div>
                <div className="text-emerald-400 mt-0.5">
                  Skan: {selectedAsset.lastScan.routedNodeId} · {selectedAsset.lastScan.latencyMs} ms
                </div>
              </div>
            </div>

            {/* 4-Column Calibrated Sensor Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="border border-slate-800 bg-[#07090e] p-3">
                <div className="text-[11px] font-mono text-slate-400">Sygnał / Szum</div>
                <div className="mt-1 text-xl font-mono font-semibold text-cyan-300 tabular-nums">
                  {selectedAsset.lastScan.signalToNoiseDb.toFixed(1)}
                  <span className="text-xs text-slate-400 ml-1">dB</span>
                </div>
              </div>
              <div className="border border-slate-800 bg-[#07090e] p-3">
                <div className="text-[11px] font-mono text-slate-400">Promieniowanie</div>
                <div className="mt-1 text-xl font-mono font-semibold text-amber-300 tabular-nums">
                  {selectedAsset.lastScan.radiationMsvH.toFixed(2)}
                  <span className="text-xs text-slate-400 ml-1">mSv/h</span>
                </div>
              </div>
              <div className="border border-slate-800 bg-[#07090e] p-3">
                <div className="text-[11px] font-mono text-slate-400">Sygnatura termiczna</div>
                <div className="mt-1 text-xl font-mono font-semibold text-slate-100 tabular-nums">
                  {selectedAsset.lastScan.thermalSignatureK}
                  <span className="text-xs text-slate-400 ml-1">K</span>
                </div>
              </div>
              <div className="border border-slate-800 bg-[#07090e] p-3">
                <div className="text-[11px] font-mono text-slate-400">Anomalia graw.</div>
                <div className="mt-1 text-xl font-mono font-semibold text-emerald-300 tabular-nums">
                  {selectedAsset.lastScan.gravityAnomalyG.toFixed(4)}
                  <span className="text-xs text-slate-400 ml-1">g</span>
                </div>
              </div>
            </div>

            {/* Scan Summary Text */}
            <div className="border border-slate-800 bg-[#07090e] px-3.5 py-2.5 text-xs font-mono text-slate-200">
              <div className="text-[11px] text-slate-400 mb-1">
                Odczyt SSH+MCP ({formatShortTime(selectedAsset.lastScan.scannedAt)}) ·{' '}
                {selectedAsset.lastScan.sshRoute}
              </div>
              {selectedAsset.lastScan.summary}
            </div>

            {/* Interactive Sensor Spectrum Bar Chart */}
            <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-slate-200 font-semibold">
                  Widmo sensorów (LIDAR / EM / Grawimetria)
                </span>
                {activeBand && (
                  <span className="text-cyan-300 tabular-nums">
                    Pasmo {activeBand.band}: {activeBand.strengthDb.toFixed(1)} dB
                  </span>
                )}
              </div>

              <div className="grid grid-cols-8 gap-2 items-end h-28 pt-2">
                {activeSpectrum.map((pt, idx) => {
                  const pct = Math.min(100, Math.max(8, pt.strengthDb));
                  const isActive = hoveredBandIdx === idx;
                  return (
                    <button
                      key={pt.band}
                      type="button"
                      onMouseEnter={() => setHoveredBandIdx(idx)}
                      onFocus={() => setHoveredBandIdx(idx)}
                      onClick={() => setHoveredBandIdx(idx)}
                      className="flex flex-col items-center gap-1.5 h-full justify-end group cursor-pointer"
                      aria-label={`Pasmo ${pt.band}: ${pt.strengthDb} dB`}
                    >
                      <div className="w-full flex-1 flex items-end bg-slate-900/70 border border-slate-800/80 p-0.5">
                        <div
                          className={`w-full transition-colors ${
                            isActive
                              ? 'bg-amber-400'
                              : pt.strengthDb > 78
                                ? 'bg-cyan-400'
                                : 'bg-cyan-600/80 group-hover:bg-cyan-400'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 truncate max-w-full">
                        {pt.band}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Detected Sensor Contacts Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-mono text-slate-400">
                <span className="text-slate-200 font-semibold">
                  Kontakty wykryte przez sensory {selectedAsset.name}
                </span>
                <span className="tabular-nums">
                  Zasięg: {formatDistanceKm(selectedAsset.sensorRangeKm)}
                </span>
              </div>
              <div className="overflow-x-auto border border-slate-800">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-[#07090e] border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-medium">Obiekt</th>
                      <th className="px-3 py-2 font-medium">Klasyfikacja</th>
                      <th className="px-3 py-2 font-medium text-right">Dystans</th>
                      <th className="px-3 py-2 font-medium text-right">Azymut</th>
                      <th className="px-3 py-2 font-medium text-right">Sygnatura</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {selectedAsset.lastScan.contacts.map((cnt) => (
                      <tr key={cnt.id} className="hover:bg-[#131a27]/50">
                        <td className="px-3 py-2 text-slate-100 whitespace-nowrap">
                          {cnt.designation}
                        </td>
                        <td
                          className={`px-3 py-2 ${
                            cnt.threatLevel === 'anomaly'
                              ? 'text-amber-300'
                              : cnt.threatLevel === 'friendly'
                                ? 'text-emerald-300'
                                : 'text-slate-400'
                          }`}
                        >
                          {cnt.classification}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-300 tabular-nums whitespace-nowrap">
                          {formatDistanceKm(cnt.distanceKm)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-400 tabular-nums">
                          {cnt.bearingDeg}°
                        </td>
                        <td className="px-3 py-2 text-right text-cyan-300 tabular-nums">
                          {cnt.signatureStrength.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Orbital Course Plotting for Mobile Fleet Units */}
            {!isStationary && (
              <div className="border-t border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
                  <Compass className="w-4 h-4 text-cyan-400" />
                  <span>Wyznacz kurs transferowy dla {selectedAsset.name}:</span>
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="fleet-course-planet" className="sr-only">
                    Planeta docelowa
                  </label>
                  <select
                    id="fleet-course-planet"
                    value={coursePlanetId}
                    onChange={(e) => setCoursePlanetId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-slate-100"
                  >
                    {fleet.planets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.orbitAu.toFixed(2)} AU)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handlePlotCourse}
                    disabled={!vpnActive}
                    className="px-3 py-1.5 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-45 whitespace-nowrap cursor-pointer"
                  >
                    Wyznacz kurs (SSH+MCP)
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Right: Fleet Ships & Stations Roster + Solar System Reference */}
        <aside className="xl:col-span-5 space-y-5">
          <div className="border border-slate-800 bg-[#0e131d] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Jednostki Floty i Stacje Orbitalne
              </h3>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {fleet.assets.length} obiektów
              </span>
            </div>

            <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#07090e]">
              {fleet.assets.length === 0 ? (
                <div className="p-4 text-xs font-mono text-slate-400 space-y-1.5">
                  <div className="text-amber-300 font-semibold">
                    0 realnych jednostek (usunięto symulację)
                  </div>
                  <p className="leading-relaxed">
                    Podłącz <code className="text-cyan-300">ORBITAL_MCP_URL</code> /{' '}
                    <code className="text-cyan-300">LUCY01_MCP_URL</code> albo wyślij realne dane
                    na <code className="text-cyan-300">POST /api/fleet/telemetry/ingest</code>.
                  </p>
                </div>
              ) : (
                fleet.assets.map((asset) => {
                  const active = asset.id === selectedAsset?.id;
                  const planetName =
                    fleet.planets.find((p) => p.id === asset.orbitBodyId)?.name ?? asset.orbitBodyId;
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => handleSelectAsset(asset.id)}
                      className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer ${
                        active ? 'bg-cyan-500/12' : 'hover:bg-[#111827]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm font-medium ${
                            active ? 'text-cyan-300' : 'text-slate-100'
                          }`}
                        >
                          {asset.name}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                          {asset.orbitAu.toFixed(2)} AU · {planetName}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-cyan-400 truncate">{asset.callsign}</span>
                        <span
                          className={
                            asset.status === 'FALLBACK_READY'
                              ? 'text-amber-300'
                              : asset.status === 'SCANNING'
                                ? 'text-cyan-300'
                                : 'text-emerald-400'
                          }
                        >
                          {asset.status} · SNR {asset.lastScan.signalToNoiseDb} dB
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] font-mono text-slate-400 truncate">
                        SSH: <span className="text-slate-200">{asset.sshTarget}</span> · MCP:{' '}
                        <span className="text-emerald-300">{asset.mcpTool}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="border border-slate-800 bg-[#0e131d] p-5 space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-100">
              Sektory Układu Słonecznego (Sol)
            </h3>
            <div className="divide-y divide-slate-800/70 text-xs font-mono">
              {fleet.planets.map((planet) => (
                <div key={planet.id} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-slate-200 font-medium">{planet.name}</span>
                    <span className="text-slate-500 ml-2 truncate">{planet.classification}</span>
                  </div>
                  <span className="text-slate-400 tabular-nums shrink-0">
                    {planet.orbitAu.toFixed(2)} AU
                  </span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
