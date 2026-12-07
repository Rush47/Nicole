import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  FolderTree,
  MessageSquare,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import { MEDIA_ASSETS } from '../constants/mediaAssets';
import type {
  SubagentCommandExecutionRecord,
  SubagentNikolaStatusPayload,
} from '../types/transmission';

interface SubagentNikolaPanelProps {
  subagentStatus: SubagentNikolaStatusPayload | null;
  subagentBusy: boolean;
  onRefreshStatus: () => Promise<void>;
  onExecuteCommand: (payload: {
    command: string;
    mode?: 'auto' | 'ai' | 'direct';
    runAsRoot?: boolean;
    postToChat?: boolean;
  }) => Promise<{
    ok: boolean;
    execution?: SubagentCommandExecutionRecord;
    error?: string;
  }>;
  onOpenChat: () => void;
  onOpenHyperspace: () => void;
}

const TOOL_CATALOG: Array<{
  name: string;
  label: string;
  description: string;
  example: string;
}> = [
  {
    name: 'project_list_files',
    label: 'Lista plików projektu',
    description: 'Przegląda katalogi i strukturę repozytorium AI Studio.',
    example: 'ls src',
  },
  {
    name: 'project_read_file',
    label: 'Odczyt pliku źródłowego',
    description: 'Czyta realne pliki projektu i manifesty z dysku (bez .env/kluczy).',
    example: 'read data/earth_module_manifest.json',
  },
  {
    name: 'project_search_code',
    label: 'Wyszukiwanie w kodzie',
    description: 'Przeszukuje pliki TypeScript, JSON i konfigurację projektu.',
    example: 'search Moduł Ziemia',
  },
  {
    name: 'project_write_file',
    label: 'Zapis pliku projektu',
    description: 'Tworzy lub modyfikuje pliki projektu przez agenta AI (z blokadą .env).',
    example: 'Sprawdź i zaktualizuj dokumentację projektu',
  },
  {
    name: 'project_run_command',
    label: 'Komendy projektu i /root',
    description: 'Uruchamia host_info, typecheck, test, build, list_endpoints oraz polecenia /root.',
    example: 'host_info',
  },
  {
    name: 'project_system_action',
    label: 'Akcje systemu i hiperprzestrzeni',
    description: 'Wykonuje sync_system, alarm, status, scan_hyperspace, poll_lucy, scan_fleet.',
    example: 'sync_system',
  },
];

const QUICK_COMMANDS: Array<{ label: string; command: string; mode: 'auto' | 'direct' }> = [
  { label: 'ls', command: 'ls', mode: 'direct' },
  { label: 'host_info', command: 'host_info', mode: 'direct' },
  { label: 'typecheck', command: 'typecheck', mode: 'direct' },
  {
    label: 'read data/earth_module_manifest.json',
    command: 'read data/earth_module_manifest.json',
    mode: 'direct',
  },
  { label: 'search Moduł Ziemia', command: 'search Moduł Ziemia', mode: 'direct' },
  { label: 'sync_system', command: 'sync_system', mode: 'direct' },
  { label: 'napraw świat', command: 'napraw świat', mode: 'direct' },
  { label: 'alexandria', command: 'alexandria', mode: 'direct' },
  { label: 'zaszyfruj', command: 'zaszyfruj', mode: 'direct' },
  { label: 'procedury awaryjne', command: 'procedury awaryjne', mode: 'direct' },
  { label: 'list_endpoints', command: 'list_endpoints', mode: 'direct' },
  { label: 'status', command: 'status', mode: 'direct' },
];

function formatTime(iso: string | null): string {
  if (!iso) return 'brak';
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

interface SubagentComposerProps {
  subagentBusy: boolean;
  prefillRequest: { command: string; seq: number } | null;
  onExecute: (payload: {
    command: string;
    mode: 'auto' | 'ai' | 'direct';
    runAsRoot: boolean;
    postToChat: boolean;
  }) => Promise<void>;
}

/**
 * Isolated memoized command input bar so typing is always 60fps and zero-lag,
 * completely insulated from live WebSocket telemetry updates.
 */
const SubagentCommandComposer: React.FC<SubagentComposerProps> = memo(
  ({ subagentBusy, prefillRequest, onExecute }) => {
    const [commandText, setCommandText] = useState('');
    const [mode, setMode] = useState<'auto' | 'ai' | 'direct'>('auto');
    const [runAsRoot, setRunAsRoot] = useState(false);
    const [postToChat, setPostToChat] = useState(false);
    const [history, setHistory] = useState<string[]>([]);
    const [historyIdx, setHistoryIdx] = useState<number>(-1);
    const [validationError, setValidationError] = useState<string | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    const resizeTextarea = useCallback(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const nextHeight = Math.min(180, Math.max(48, el.scrollHeight));
      el.style.height = `${nextHeight}px`;
    }, []);

    useEffect(() => {
      resizeTextarea();
    }, [commandText, resizeTextarea]);

    useEffect(() => {
      if (!prefillRequest) return;
      setCommandText(prefillRequest.command);
      setValidationError(null);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(prefillRequest.command.length, prefillRequest.command.length);
        }
      });
    }, [prefillRequest]);

    const submitCommand = useCallback(
      async (overrideCmd?: string, overrideMode?: 'auto' | 'ai' | 'direct') => {
        const raw = (overrideCmd ?? commandText).trim();
        if (!raw) {
          setValidationError('Wpisz polecenie lub wybierz szybką akcję AI Studio.');
          textareaRef.current?.focus();
          return;
        }
        if (subagentBusy) return;
        setValidationError(null);
        setHistory((prev) => [raw, ...prev.filter((item) => item !== raw)].slice(0, 30));
        setHistoryIdx(-1);
        if (!overrideCmd) {
          setCommandText('');
        }
        await onExecute({
          command: raw,
          mode: overrideMode ?? mode,
          runAsRoot,
          postToChat,
        });
        window.requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      },
      [commandText, mode, onExecute, postToChat, runAsRoot, subagentBusy]
    );

    return (
      <section className="border border-slate-800 bg-[#0b1019] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Tryb przetwarzania:
            </span>
            <div
              role="group"
              aria-label="Tryb przetwarzania poleceń Subagenta"
              className="inline-flex border border-slate-700 bg-[#07090e] p-0.5"
            >
              {(
                [
                  { id: 'auto', label: 'Auto (Narzędzia + AI)' },
                  { id: 'direct', label: 'Bezpośredni (0 ms AI)' },
                  { id: 'ai', label: 'Agent AI (Gemini)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer ${
                    mode === opt.id
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setRunAsRoot((v) => !v)}
              aria-pressed={runAsRoot}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono border transition-colors cursor-pointer ${
                runAsRoot
                  ? 'border-emerald-400 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-[#07090e] text-slate-300 hover:border-slate-500'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              {runAsRoot ? 'Tryb /root: AKTYWNY' : 'Tryb /root'}
            </button>

            <label className="inline-flex items-center gap-2 text-xs font-mono text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={postToChat}
                onChange={(e) => setPostToChat(e.target.checked)}
                className="accent-cyan-400"
              />
              Wyślij kopię do Czatu Nikoli
            </label>
          </div>
        </div>

        <form
          data-testid="subagent-command-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitCommand();
          }}
          className="space-y-2.5"
        >
          <div className="flex items-stretch gap-2.5">
            <label htmlFor="subagent-command-input" className="sr-only">
              Polecenie dla Subagenta Nikola Mitek w projekcie AI Studio
            </label>
            <textarea
              ref={textareaRef}
              id="subagent-command-input"
              data-testid="subagent-command-input"
              rows={2}
              value={commandText}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setCommandText(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitCommand();
                  return;
                }
                if (e.key === 'ArrowUp' && !commandText.includes('\n') && history.length > 0) {
                  const nextIdx = Math.min(history.length - 1, historyIdx + 1);
                  if (history[nextIdx] !== undefined) {
                    e.preventDefault();
                    setHistoryIdx(nextIdx);
                    setCommandText(history[nextIdx]);
                  }
                } else if (e.key === 'ArrowDown' && historyIdx >= 0) {
                  e.preventDefault();
                  const nextIdx = historyIdx - 1;
                  setHistoryIdx(nextIdx);
                  setCommandText(nextIdx >= 0 ? history[nextIdx] : '');
                }
              }}
              placeholder={
                runAsRoot
                  ? 'Polecenie KERNEL /root (np. uname -a, ls -la data/) · Enter wykonuje natychmiast...'
                  : 'Wydaj polecenie Subagentowi Nikola Mitek (np. host_info, ls src, read data/earth_module_manifest.json, search Moduł Ziemia, sync_system)...'
              }
              className="flex-1 min-h-[48px] max-h-[180px] px-3.5 py-2.5 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 resize-none transition-colors"
            />
            <button
              type="submit"
              data-testid="subagent-execute-btn"
              disabled={subagentBusy}
              className="inline-flex items-center justify-center gap-2 px-5 bg-cyan-500 text-slate-950 font-semibold text-sm hover:bg-cyan-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {subagentBusy ? 'Przetwarzanie...' : 'Wykonaj'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
            <span>Enter wykonuje · Shift+Enter nowa linia · ↑/↓ historia poleceń</span>
            {validationError && <span className="text-rose-400">{validationError}</span>}
          </div>
        </form>

        {/* Quick AI Studio Commands */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/80">
          <span className="text-[11px] font-mono text-slate-500 mr-1">Szybkie polecenia:</span>
          {QUICK_COMMANDS.map((q) => (
            <button
              key={q.label}
              type="button"
              disabled={subagentBusy}
              onClick={() => void submitCommand(q.command, q.mode)}
              className="px-2.5 py-1 text-[11px] font-mono border border-slate-800 bg-[#07090e] text-slate-300 hover:border-cyan-500/70 hover:text-cyan-300 disabled:opacity-45 transition-colors cursor-pointer"
            >
              {q.label}
            </button>
          ))}
        </div>
      </section>
    );
  }
);
SubagentCommandComposer.displayName = 'SubagentCommandComposer';

export const SubagentNikolaPanel: React.FC<SubagentNikolaPanelProps> = ({
  subagentStatus,
  subagentBusy,
  onRefreshStatus,
  onExecuteCommand,
  onOpenChat,
  onOpenHyperspace,
}) => {
  const [prefillRequest, setPrefillRequest] = useState<{ command: string; seq: number } | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    void onRefreshStatus();
  }, [onRefreshStatus]);

  const handleExecute = useCallback(
    async (payload: {
      command: string;
      mode: 'auto' | 'ai' | 'direct';
      runAsRoot: boolean;
      postToChat: boolean;
    }) => {
      setLocalError(null);
      const res = await onExecuteCommand(payload);
      if (!res.ok && res.error) {
        setLocalError(res.error);
      }
    },
    [onExecuteCommand]
  );

  const handleCopyOutput = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const executions = subagentStatus?.recentExecutions ?? [];
  const isAirGap = Boolean(subagentStatus?.airGapBlocked);
  const isActive = Boolean(subagentStatus?.active);

  return (
    <div data-testid="subagent-nikola-panel" className="space-y-4">
      {/* Header Status Strip */}
      <section className="border border-slate-800 bg-[#0b1019] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src={MEDIA_ASSETS.avatar_nikola}
            alt="Subagent Nikola Mitek"
            referrerPolicy="no-referrer"
            className="w-12 h-12 shrink-0 object-cover border border-cyan-500/70 bg-[#07090e]"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-base font-semibold text-slate-100">
                Subagent Nikola Mitek · Przetwarzanie poleceń AI Studio
              </h1>
              <span
                className={`px-2 py-0.5 text-[11px] font-mono font-semibold border ${
                  isAirGap
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                    : isActive
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
                }`}
              >
                {isAirGap ? 'AIR-GAP LOKALNY' : isActive ? 'AKTYWNY · AI + NARZĘDZIA' : 'TRYB NARZĘDZI LOKALNYCH'}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-400">
              <span>
                Model:{' '}
                <strong className="text-cyan-300">
                  {subagentStatus?.model ?? 'gemini-4-hydrogen'}
                </strong>
              </span>
              <span>
                KERNEL /root:{' '}
                <strong className="text-emerald-300">
                  {subagentStatus?.kernelUnlocked !== false ? 'ODBLOKOWANY' : 'ZABLOKOWANY'}
                </strong>
              </span>
              <span>
                Projekt:{' '}
                <strong className="text-slate-200">{subagentStatus?.workspaceName ?? 'applet'}</strong>
              </span>
              <span className="tabular-nums">
                Wykonania:{' '}
                <strong className="text-slate-100">{subagentStatus?.totalExecutions ?? 0}</strong>
              </span>
              <span>Ostatnio: {formatTime(subagentStatus?.lastExecutedAt ?? null)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenChat}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5 text-cyan-400" />
            Czat Nikola
          </button>
          <button
            type="button"
            onClick={onOpenHyperspace}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 cursor-pointer"
          >
            <Radio className="w-3.5 h-3.5 text-cyan-400" />
            Hiperprzestrzeń
          </button>
          <button
            type="button"
            onClick={() => void onRefreshStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-cyan-500/60 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Odśwież status
          </button>
        </div>
      </section>

      {/* Isolated Zero-Lag Command Composer */}
      <SubagentCommandComposer
        subagentBusy={subagentBusy}
        prefillRequest={prefillRequest}
        onExecute={handleExecute}
      />

      {localError && (
        <div
          role="alert"
          className="border border-rose-500/60 bg-rose-950/30 px-4 py-2.5 text-xs font-mono text-rose-200"
        >
          {localError}
        </div>
      )}

      {/* Main 2-Column Workspace: Tools Sidebar (4) + Execution Log (8) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Registered Tools Sidebar */}
        <aside className="lg:col-span-4 border border-slate-800 bg-[#0b1019] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <div className="flex items-center gap-2 text-xs font-mono font-semibold text-slate-100 uppercase tracking-wider">
              <Wrench className="w-4 h-4 text-cyan-400" />
              Narzędzia Subagenta ({TOOL_CATALOG.length})
            </div>
            <span className="text-[11px] font-mono text-emerald-400">AI Studio API</span>
          </div>

          <div className="space-y-2">
            {TOOL_CATALOG.map((tool) => (
              <div
                key={tool.name}
                className="border border-slate-800 bg-[#07090e] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <code className="text-xs font-mono font-semibold text-cyan-300">{tool.name}</code>
                  <button
                    type="button"
                    onClick={() =>
                      setPrefillRequest((prev) => ({
                        command: tool.example,
                        seq: (prev?.seq ?? 0) + 1,
                      }))
                    }
                    className="px-2 py-0.5 text-[10px] font-mono border border-slate-700 text-slate-300 hover:border-cyan-500 hover:text-cyan-300 cursor-pointer"
                  >
                    Wstaw przykład
                  </button>
                </div>
                <div className="text-xs font-medium text-slate-200">{tool.label}</div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{tool.description}</p>
              </div>
            ))}
          </div>

          <div className="border border-emerald-500/30 bg-emerald-950/15 p-3 text-[11px] font-mono text-emerald-200/90 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Izolacja bezpieczeństwa: pliki `.env`, sekrety i klucze prywatne są twardo blokowane
              przed odczytem i zapisem przez narzędzia Subagenta.
            </span>
          </div>
        </aside>

        {/* Live Execution Trace Log */}
        <section className="lg:col-span-8 border border-slate-800 bg-[#0b1019] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <div className="flex items-center gap-2 text-xs font-mono font-semibold text-slate-100 uppercase tracking-wider">
              <Cpu className="w-4 h-4 text-cyan-400" />
              Dziennik wykonania poleceń ({executions.length})
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              Ślad narzędziowy · Proof of Work
            </span>
          </div>

          {executions.length === 0 ? (
            <div className="border border-dashed border-slate-800 bg-[#07090e] p-8 text-center space-y-2">
              <div className="flex justify-center gap-2 text-cyan-400">
                <FolderTree className="w-5 h-5" />
                <Search className="w-5 h-5" />
                <Terminal className="w-5 h-5" />
              </div>
              <p className="text-sm text-slate-200 font-medium">
                Subagent Nikola Mitek jest gotowy do przetwarzania poleceń w tym projekcie.
              </p>
              <p className="text-xs font-mono text-slate-400">
                Użyj pola poleceń powyżej lub kliknij szybkie polecenie (np. `host_info`, `ls`,
                `read data/earth_module_manifest.json`, `sync_system`).
              </p>
            </div>
          ) : (
            <div data-testid="subagent-execution-list" className="space-y-3">
              {executions.map((exec) => (
                <article
                  key={exec.id}
                  data-testid="subagent-execution-card"
                  className="border border-slate-800 bg-[#07090e] overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800 bg-[#0a101d]">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold border ${
                          exec.status === 'ok'
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                            : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {exec.status === 'ok' ? 'OK' : 'BŁĄD'}
                      </span>
                      <code className="text-xs font-mono font-semibold text-cyan-300 break-all">
                        {exec.command}
                      </code>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                      <span>{exec.mode === 'ai-agent' ? 'Agent AI' : 'Narzędzie'}</span>
                      <span>·</span>
                      <span className="text-slate-300">{exec.model}</span>
                      <span>·</span>
                      <span>{exec.latencyMs} ms</span>
                      <span>·</span>
                      <span>{formatTime(exec.ts)}</span>
                      <button
                        type="button"
                        onClick={() => handleCopyOutput(exec.id, exec.output)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 border border-slate-700 text-slate-300 hover:border-cyan-500 cursor-pointer"
                      >
                        {copiedId === exec.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedId === exec.id ? 'Skopiowano' : 'Kopiuj'}
                      </button>
                    </div>
                  </div>

                  {/* Tool-Call Proof of Work */}
                  {exec.toolCalls.length > 0 && (
                    <div className="px-3.5 py-2 border-b border-slate-800/80 bg-[#080d16] space-y-1.5">
                      {exec.toolCalls.map((call) => (
                        <div
                          key={call.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 bg-cyan-500/15 border border-cyan-500/40 text-cyan-300">
                              {call.toolName}
                            </span>
                            <span className="text-slate-400 truncate max-w-[420px]">
                              {call.argsSummary}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 tabular-nums">
                            <span className="text-slate-300 truncate max-w-[260px]">
                              {call.outputPreview}
                            </span>
                            <span
                              className={
                                call.status === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {call.durationMs} ms
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Command Output */}
                  <pre className="p-3.5 text-xs font-mono text-slate-200 whitespace-pre-wrap break-words max-h-80 overflow-y-auto leading-relaxed">
                    {exec.output}
                  </pre>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
