import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Check, Copy, CornerDownLeft, Trash2, Unlock } from 'lucide-react';
import { getVllmModelSpec, VLLM_MODEL_CATALOG } from '../core/vllmHybrid';
import type { VllmHybridPatch, VmTransmissionState } from '../types/transmission';

interface VmConsolePanelProps {
  state: VmTransmissionState;
  unlockBusy?: boolean;
  onSendCommand: (command: string) => Promise<void>;
  onUpdateVllmHybrid: (patch: VllmHybridPatch) => Promise<{ ok: boolean; error?: string }>;
  onUnlockSystem?: (reason?: string) => Promise<{ ok: boolean; error?: string }>;
}

const QUICK_COMMANDS = [
  'uname -a',
  'cat /proc/version',
  'ls -la',
  'ps aux',
  'node -v',
  'free -h',
  'ip a',
  'sync',
];

export const VmConsolePanel: React.FC<VmConsolePanelProps> = ({
  state,
  unlockBusy = false,
  onSendCommand,
  onUpdateVllmHybrid,
  onUnlockSystem,
}) => {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [copied, setCopied] = useState(false);
  const [togglingFailover, setTogglingFailover] = useState(false);

  const outputRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const { primary, fallback, telemetry } = state.vllmHybrid;
  const primaryOnline = primary.enabled && primary.health !== 'OFFLINE';
  const activeModelSpec = getVllmModelSpec(telemetry.model);

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [state.consoleLines]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = input.trim();
    if (!cmd) return;
    setHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setInput('');
    await onSendCommand(cmd);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(history.length - 1, historyIdx + 1);
      if (next >= 0 && history[next]) {
        setHistoryIdx(next);
        setInput(history[next]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = historyIdx - 1;
      if (next < 0) {
        setHistoryIdx(-1);
        setInput('');
      } else if (history[next]) {
        setHistoryIdx(next);
        setInput(history[next]);
      }
    }
  };

  const handleCopy = () => {
    const transcript = state.consoleLines.map((l) => l.text).join('\n');
    navigator.clipboard?.writeText(transcript).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleTogglePrimaryFailover = async () => {
    setTogglingFailover(true);
    await onUpdateVllmHybrid({
      primary: { health: primaryOnline ? 'OFFLINE' : 'ONLINE', enabled: true },
    });
    setTogglingFailover(false);
  };

  const activeRouteTone =
    telemetry.activeNodeId === 'orbital_station'
      ? 'text-emerald-400'
      : telemetry.activeNodeId === 'lucy_01'
        ? 'text-amber-400'
        : 'text-rose-400';

  return (
    <div className="space-y-4">
      {/* vLLM SSH+MCP Hybrid Routing Bar */}
      <div className="border border-slate-800 bg-[#0e131d] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-slate-400 uppercase">Potok vLLM (SSH+MCP):</span>
            <span className={`font-semibold ${activeRouteTone}`}>
              {telemetry.activeNodeId === 'orbital_station'
                ? `● ${state.endpoint.stationName} (Główny · lokalny)`
                : telemetry.activeNodeId === 'lucy_01'
                  ? '▲ Lucy_01 (Fallback aktywny)'
                  : '✖ Brak aktywnego węzła'}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-200">{telemetry.model}</span>
            {activeModelSpec && (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-cyan-400">
                  {activeModelSpec.quantization} · {activeModelSpec.architecture} · {activeModelSpec.contextWindow}
                </span>
              </>
            )}
          </div>
          <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
            <span className={state.kernelRoot?.unlocked ? 'text-emerald-400 font-semibold' : 'text-rose-400'}>
              KERNEL /root: {state.kernelRoot?.unlocked ? 'ODBLOKOWANY' : 'ZABLOKOWANY'} ({state.kernelRoot?.mode ?? 'UNRESTRICTED_KERNEL_ROOT'})
            </span>
            <span>·</span>
            <span>cwd: {state.kernelRoot?.cwd ?? '~'}</span>
            <span>·</span>
            <span>Główny: {primary.sshTarget} ({primary.health})</span>
            <span>·</span>
            <span>Fallback: {fallback.sshTarget} ({fallback.health})</span>
            {telemetry.lastLatencyMs !== null && (
              <>
                <span>·</span>
                <span>
                  ostatnie: {telemetry.lastMcpTool} ({telemetry.lastLatencyMs} ms)
                </span>
              </>
            )}
            <span>·</span>
            <span>
              przetworzono: {telemetry.totalProcessed} (fallbacki: {telemetry.fallbackCount})
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Silnik AI w konsoli VM"
            data-testid="console-engine-select"
            value={primary.vllmModel}
            onChange={(e) => {
              void onUpdateVllmHybrid({
                primary: { vllmModel: e.target.value, enabled: true, health: 'ONLINE' },
              });
            }}
            className="px-2.5 py-1.5 text-xs font-mono border border-cyan-500/50 bg-[#0b1019] text-cyan-200 cursor-pointer max-w-[240px]"
          >
            {VLLM_MODEL_CATALOG.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === 'Orbital_VLLM_Ultra_Cognition'
                  ? 'Orbital_VLLM_Ultra_Cognition (orbital_station)'
                  : m.id}
              </option>
            ))}
            {!VLLM_MODEL_CATALOG.some((m) => m.id === primary.vllmModel) && (
              <option value={primary.vllmModel}>{primary.vllmModel}</option>
            )}
          </select>
          {onUnlockSystem && (
            <button
              type="button"
              data-testid="console-unlock-kernel-btn"
              onClick={() => void onUnlockSystem('Odblokowanie systemu i KERNEL /root z Konsoli VM')}
              disabled={unlockBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              {state.kernelRoot?.unlocked ? 'Synchronizuj /root' : 'Odblokuj KERNEL /root'}
            </button>
          )}

          <button
            type="button"
            onClick={handleTogglePrimaryFailover}
            disabled={togglingFailover}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer shrink-0 ${
              primaryOnline
                ? 'border-amber-500/50 bg-[#131a27] text-amber-300 hover:border-amber-400'
                : 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            {primaryOnline ? 'Testuj fallback Lucy_01' : `Przywróć ${state.endpoint.stationName}`}
          </button>
        </div>
      </div>

      {/* Quick Commands & Transcript Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-[#0e131d] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => onSendCommand(cmd)}
              className="px-2.5 py-1 text-xs font-mono border border-slate-700 bg-[#131a27] text-slate-200 hover:border-cyan-500/70 hover:text-cyan-300 transition-colors cursor-pointer"
            >
              {cmd}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-slate-700 bg-[#131a27] text-slate-200 hover:border-slate-500 cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copied ? 'Skopiowano' : 'Kopiuj'}
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('clear')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-slate-700 bg-[#131a27] text-slate-200 hover:border-rose-500/60 hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Wyczyść
          </button>
        </div>
      </div>

      {/* Synchronized Console Viewport */}
      <div className="border border-slate-800 bg-[#070a11] flex flex-col h-[500px]">
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-[#0e131d] text-xs font-mono text-slate-400">
          <span>
            root@{state.endpoint.vmName} · vLLM SSH+MCP ({telemetry.activeNodeId === 'orbital_station' ? state.endpoint.stationName : telemetry.activeNodeId ?? 'offline'})
          </span>
          <span className="tabular-nums">{state.consoleLines.length} linii</span>
        </div>

        <div
          ref={outputRef}
          onClick={() => inputRef.current?.focus()}
          className="flex-1 overflow-y-auto p-4 font-mono text-[13px] leading-6 space-y-0.5 cursor-text"
        >
          {state.consoleLines.map((entry) => {
            const colorClass =
              entry.stream === 'input'
                ? 'text-cyan-300 font-medium'
                : entry.stream === 'vllm'
                  ? 'text-indigo-300'
                  : entry.stream === 'stderr'
                    ? 'text-rose-400'
                    : entry.stream === 'system'
                      ? 'text-amber-300'
                      : 'text-slate-200';
            return (
              <div key={entry.id} className={`whitespace-pre-wrap break-words ${colorClass}`}>
                {entry.text}
              </div>
            );
          })}
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-t border-slate-800 bg-[#0b101a] px-4 py-2.5"
        >
          <span className="text-xs font-mono text-emerald-400 shrink-0 max-w-[260px] truncate">
            root@{state.endpoint.vmName}:{state.kernelRoot?.cwd ?? '~'}#
          </span>
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Każde polecenie Linux/bash lub /root (np. cat /proc/version, ls -la data/, node -v)..."
            className="flex-1 bg-transparent text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none"
            aria-label="Polecenie konsoli VM"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer shrink-0"
          >
            <CornerDownLeft className="w-3.5 h-3.5" />
            Wyślij
          </button>
        </form>
      </div>
    </div>
  );
};
