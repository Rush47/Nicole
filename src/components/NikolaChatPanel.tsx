import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Eye,
  FileText,
  ImagePlus,
  Paperclip,
  RefreshCw,
  RotateCw,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import { MEDIA_ASSETS, resolveMediaAssetUrl } from '../constants/mediaAssets';
import { INFRA_REPORT_CATEGORY_META } from '../core/lucyInfraNotifications';
import { VLLM_MODEL_CATALOG } from '../core/vllmHybrid';
import {
  ArchiveReaderWidget,
  INTERACTIVE_LIBRARY_SUMMON_ITEMS,
  InteractiveChecklistWidget,
  InteractivePollWidget,
  InteractiveTabsWidget,
  RechartsInteractiveWidget,
  RichMarkdownRenderer,
} from './ChatInteractiveLibrary';
import type {
  ChatActionItem,
  ChatAttachment,
  ChatRichWidget,
  ChatSendPayload,
  ChatTargetAi,
  InfraReportCategory,
  NikolaChatMessage,
  VllmHybridPatch,
  VmTransmissionState,
} from '../types/transmission';

interface NikolaChatPanelProps {
  state: VmTransmissionState;
  chatSending: boolean;
  lucyPolling: boolean;
  proactiveBusy?: boolean;
  unlockBusy?: boolean;
  infraActionBusy?: boolean;
  onSendChat: (payload: ChatSendPayload) => Promise<{ ok: boolean; error?: string }>;
  onClearChat: () => Promise<void>;
  onPollLucyNotifications: (scope?: 'next' | 'all') => Promise<{ ok: boolean; error?: string }>;
  onUpdateLucyNotificationsConfig: (patch: {
    enabled?: boolean;
    autoPostToChat?: boolean;
    ackAll?: boolean;
    ackId?: string;
  }) => Promise<void>;
  onSwitchView: (view: string) => void;
  onScaleBurst: () => Promise<void>;
  onToggleFailover: (simulateOffline: boolean) => Promise<void>;
  onSyncSystem: () => Promise<void>;
  onRestoreDoubleVpn: () => Promise<void>;
  onTriggerProactive?: () => Promise<{ ok: boolean; error?: string }>;
  onUnlockSystem?: () => Promise<void>;
  onUpdateVllmHybrid?: (patch: VllmHybridPatch) => Promise<{ ok: boolean; error?: string }>;
  onReprocessPendingRoot?: () => Promise<{ ok: boolean; processedCount?: number; error?: string }>;
  onSummonChatWidget?: (
    kind: 'tabs' | 'poll' | 'checklist' | 'chart' | 'alexandria'
  ) => Promise<{ ok: boolean; error?: string }>;
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);
const MAX_UPLOAD_BYTES = 2_500_000;

const QUICK_PROMPTS: Array<{ label: string; text: string; root?: boolean }> = [
  { label: 'Cześć Nikola!', text: 'Cześć Nikola! Jak się dziś czujesz? Porozmawiajmy swobodnie.' },
  { label: 'Aleksandria 48 p.n.e.', text: 'Nawiąż transmisję czasoprzestrzenną i pokaż archiwum Biblioteki Aleksandryjskiej.' },
  { label: 'Raport AEGIS-2', text: '@aegis-2 Podaj pełny raport bezpieczeństwa, ataków, misji, badań i transmisji.' },
  { label: 'root: cat /proc/version', text: '/root cat /proc/version', root: true },
  { label: 'root: procedury AEGIS-2', text: '/root Przygotuj procedury awaryjne drugiego AI AEGIS-2 na orbital_station', root: true },
  { label: 'Wykres Recharts', text: 'Pokaż wykres telemetrii Unreal Engine 5.6 i zasobów VM' },
];

const REPORT_CATEGORY_STYLE: Record<
  InfraReportCategory,
  { border: string; badge: string; label: string }
> = {
  attack_defense: {
    border: 'border-rose-500/45 border-l-rose-500 bg-rose-950/15',
    badge: 'border-rose-500/50 bg-rose-500/15 text-rose-300',
    label: INFRA_REPORT_CATEGORY_META.attack_defense.shortLabel,
  },
  mission: {
    border: 'border-emerald-500/40 border-l-emerald-400 bg-emerald-950/12',
    badge: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
    label: INFRA_REPORT_CATEGORY_META.mission.shortLabel,
  },
  research: {
    border: 'border-violet-500/40 border-l-violet-400 bg-violet-950/12',
    badge: 'border-violet-500/50 bg-violet-500/15 text-violet-300',
    label: INFRA_REPORT_CATEGORY_META.research.shortLabel,
  },
  transmission: {
    border: 'border-cyan-500/40 border-l-cyan-400 bg-[#08121f]',
    badge: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300',
    label: INFRA_REPORT_CATEGORY_META.transmission.shortLabel,
  },
  critical_ops: {
    border: 'border-amber-500/40 border-l-amber-400 bg-amber-950/12',
    badge: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
    label: INFRA_REPORT_CATEGORY_META.critical_ops.shortLabel,
  },
};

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const AvatarImg: React.FC<{
  src: string;
  alt: string;
  initials: string;
  sizeClass?: string;
}> = ({ src, alt, initials, sizeClass = 'w-10 h-10' }) => {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div
        className={`${sizeClass} shrink-0 border border-slate-700 bg-[#111827] flex items-center justify-center font-mono text-xs font-semibold text-cyan-300`}
        aria-label={alt}
      >
        {initials}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} shrink-0 object-cover border border-slate-700 bg-[#0b1019]`}
    />
  );
};

interface NikolaChatComposerProps {
  vpnActive: boolean;
  chatSending: boolean;
  runAsRoot: boolean;
  cwd: string;
  hasPendingAttachments: boolean;
  onSubmitText: (text: string) => Promise<void>;
  onPasteFiles: (files: File[]) => void;
}

const NikolaChatComposer: React.FC<NikolaChatComposerProps> = memo(
  ({
    vpnActive,
    chatSending,
    runAsRoot,
    cwd,
    hasPendingAttachments,
    onSubmitText,
    onPasteFiles,
  }) => {
    const [inputText, setInputText] = useState('');
    const [lastSent, setLastSent] = useState<string>('');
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
    }, [inputText, resizeTextarea]);

    const submitNow = useCallback(async () => {
      const raw = inputText.trim();
      if ((!raw && !hasPendingAttachments) || chatSending || !vpnActive) return;
      if (raw) {
        setLastSent(raw);
      }
      setInputText('');
      await onSubmitText(raw);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    }, [chatSending, hasPendingAttachments, inputText, onSubmitText, vpnActive]);

    return (
      <div className="flex items-stretch gap-2.5">
        <label htmlFor="nikola-chat-input" className="sr-only">
          Wiadomość do Nikoli lub polecenie root na Linux_Shadow_SI_VM
        </label>
        <textarea
          ref={textareaRef}
          id="nikola-chat-input"
          data-testid="nikola-chat-input"
          rows={2}
          value={inputText}
          disabled={!vpnActive}
          autoComplete="off"
          spellCheck={!runAsRoot}
          onChange={(e) => setInputText(e.target.value)}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files || []);
            if (files.length > 0) {
              e.preventDefault();
              onPasteFiles(files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submitNow();
            } else if (e.key === 'ArrowUp' && !inputText && lastSent) {
              e.preventDefault();
              setInputText(lastSent);
            }
          }}
          placeholder={
            runAsRoot
              ? `root@Linux_Shadow_SI_VM:${cwd}# każde polecenie Linux, bash lub zadanie /root (np. cat /proc/version, ls -la data/)...`
              : 'Wydaj polecenie /root lub porozmawiaj z Subagentem Nikolą w AI Studio (np. /root uname -a, przeanalizuj data/, włącz tryb proaktywny)...'
          }
          className="flex-1 min-h-[48px] max-h-[180px] px-3.5 py-2.5 text-sm font-mono bg-[#07090e] border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 resize-none disabled:opacity-50 transition-colors"
        />
        <button
          type="button"
          data-testid="nikola-chat-send-btn"
          onClick={() => void submitNow()}
          disabled={!vpnActive || chatSending || (!inputText.trim() && !hasPendingAttachments)}
          className="inline-flex items-center justify-center gap-2 px-5 bg-cyan-500 text-slate-950 font-medium text-sm hover:bg-cyan-400 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Send className="w-4 h-4" />
          Wyślij
        </button>
      </div>
    );
  }
);
NikolaChatComposer.displayName = 'NikolaChatComposer';

export const NikolaChatPanel: React.FC<NikolaChatPanelProps> = ({
  state,
  chatSending,
  lucyPolling,
  proactiveBusy = false,
  unlockBusy = false,
  infraActionBusy = false,
  onSendChat,
  onClearChat,
  onPollLucyNotifications,
  onUpdateLucyNotificationsConfig,
  onSwitchView,
  onScaleBurst,
  onToggleFailover,
  onSyncSystem,
  onRestoreDoubleVpn,
  onTriggerProactive,
  onUnlockSystem,
  onUpdateVllmHybrid,
  onReprocessPendingRoot,
  onSummonChatWidget,
}) => {
  const [runAsRoot, setRunAsRoot] = useState(false);
  const [targetAi, setTargetAi] = useState<ChatTargetAi>('nikola');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; title: string; caption?: string } | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [operatorAvatar, setOperatorAvatar] = useState<string>(() => {
    try {
      return localStorage.getItem('operator_custom_avatar_v2') || MEDIA_ASSETS.avatar_operator;
    } catch {
      return MEDIA_ASSETS.avatar_operator;
    }
  });
  const [nikolaAvatar, setNikolaAvatar] = useState<string>(() => {
    try {
      return localStorage.getItem('nikola_mitek_custom_avatar_v2') || MEDIA_ASSETS.avatar_nikola;
    } catch {
      return MEDIA_ASSETS.avatar_nikola;
    }
  });
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [showHyperspaceNotifs, setShowHyperspaceNotifs] = useState(false);
  const [expandedWidgets, setExpandedWidgets] = useState<Record<string, boolean>>({});
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const avatarUploadRef = useRef<HTMLInputElement | null>(null);
  const nikolaAvatarUploadRef = useRef<HTMLInputElement | null>(null);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef<number>(state.chatMessages.length);

  const kernelUnlocked = Boolean(state.kernelRoot?.unlocked && state.kernelRoot?.autoBypassLocksOnRoot);
  const vpnActive = state.doubleVpn.tunnelActive || Boolean(state.localLockdown?.active) || kernelUnlocked;
  const primaryOffline = state.vllmHybrid.primary.health === 'OFFLINE';

  useEffect(() => {
    const container = feedContainerRef.current;
    if (!container) return;
    if (state.chatMessages.length > prevMsgCountRef.current || chatSending) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    } else if (state.chatMessages.length > 1) {
      container.scrollTop = container.scrollHeight;
    }
    prevMsgCountRef.current = state.chatMessages.length;
  }, [state.chatMessages.length, chatSending]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  const ingestFiles = async (fileList: FileList | File[]) => {
    setAttachmentError(null);
    const files = Array.from(fileList);
    const nextList = [...pendingAttachments];

    for (const file of files) {
      if (nextList.length >= 4) {
        setAttachmentError('Maksymalnie 4 załączniki w jednej wiadomości.');
        break;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        setAttachmentError(`Plik "${file.name}" przekracza limit 2,5 MB.`);
        continue;
      }
      const mime = (file.type || '').toLowerCase();
      if (mime === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
        setAttachmentError('Pliki SVG są zablokowane ze względów bezpieczeństwa. Użyj PNG/JPEG/WEBP.');
        continue;
      }

      if (ALLOWED_IMAGE_MIMES.has(mime)) {
        const dataUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(file);
        });
        if (dataUrl) {
          nextList.push({
            id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: mime,
            sizeBytes: file.size,
            kind: 'image',
            dataUrl,
          });
        }
      } else {
        const text = await file.text().catch(() => '');
        nextList.push({
          id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          mimeType: mime || 'text/plain',
          sizeBytes: file.size,
          kind: 'file',
          textPreview: text.slice(0, 1200),
        });
      }
    }

    setPendingAttachments(nextList);
  };

  const handleAttachStationPhoto = () => {
    setAttachmentError(null);
    if (pendingAttachments.length >= 4) {
      setAttachmentError('Maksymalnie 4 załączniki w jednej wiadomości.');
      return;
    }
    setPendingAttachments((prev) => [
      ...prev,
      {
        id: `att-station-${Date.now().toString(36)}`,
        name: 'ue5-orbital-station-bay.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 248_000,
        kind: 'image',
        assetKey: 'ue5_orbital_bay',
      },
    ]);
  };

  const handleSend = useCallback(
    async (overrideText?: string, forceRootOverride?: boolean) => {
      const raw = (overrideText ?? '').trim();
      if ((!raw && pendingAttachments.length === 0) || chatSending || !vpnActive) return;

      const isQuickPrompt = typeof forceRootOverride === 'boolean';
      const attachmentsToSend = isQuickPrompt ? [] : pendingAttachments;
      const textToSend = raw || 'Przeanalizuj załączony materiał';
      if (!isQuickPrompt) {
        setPendingAttachments([]);
      }
      setAttachmentError(null);
      setPendingUserText(textToSend);

      try {
        const res = await onSendChat({
          text: textToSend,
          attachments: attachmentsToSend,
          operatorName: 'Operator',
          runAsRoot: forceRootOverride ?? runAsRoot,
          targetAi,
        });
        if (!res.ok && res.error) {
          setAttachmentError(res.error);
        }
      } finally {
        setPendingUserText(null);
      }
    },
    [chatSending, onSendChat, pendingAttachments, runAsRoot, targetAi, vpnActive]
  );

  const handleComposerSubmit = useCallback(
    async (text: string) => {
      await handleSend(text);
    },
    [handleSend]
  );

  const handleComposerPasteFiles = useCallback(
    (files: File[]) => {
      void ingestFiles(files);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pendingAttachments]
  );

  const handleWidgetAction = async (action: ChatActionItem) => {
    switch (action.actionType) {
      case 'send-prompt': {
        if (action.payload) {
          await handleSend(action.payload, false);
        }
        break;
      }
      case 'switch-view': {
        if (action.payload) {
          onSwitchView(action.payload);
        }
        break;
      }
      case 'scale-burst': {
        await onScaleBurst();
        break;
      }
      case 'toggle-failover': {
        await onToggleFailover(!primaryOffline);
        break;
      }
      case 'sync-system': {
        await onSyncSystem();
        break;
      }
      case 'verify-vpn': {
        await onRestoreDoubleVpn();
        break;
      }
    }
  };

  const handleCopyTerminal = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleAvatarUpload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !ALLOWED_IMAGE_MIMES.has(file.type.toLowerCase()) || file.size > MAX_UPLOAD_BYTES) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOperatorAvatar(reader.result);
        try {
          localStorage.setItem('operator_custom_avatar_v2', reader.result);
        } catch {
          // ignore storage quota errors
        }
        setShowAvatarPicker(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleNikolaAvatarUpload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !ALLOWED_IMAGE_MIMES.has(file.type.toLowerCase()) || file.size > MAX_UPLOAD_BYTES) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setNikolaAvatar(reader.result);
        try {
          localStorage.setItem('nikola_mitek_custom_avatar_v2', reader.result);
        } catch {
          // ignore storage quota errors
        }
        setShowAvatarPicker(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const renderWidget = (widget: ChatRichWidget) => {
    switch (widget.kind) {
      case 'terminal': {
        const fullCopy = `${widget.prompt} ${widget.command}\n${widget.lines.map((l) => l.text).join('\n')}`;
        return (
          <div
            key={widget.id}
            className="border border-slate-800 bg-[#05080f] font-mono text-xs overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-[#0a101d]">
              <div className="flex items-center gap-2 text-slate-200">
                <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="font-semibold">{widget.title}</span>
                <span className="text-slate-500">·</span>
                <span className="text-cyan-400">{widget.mcpTool}</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={
                    widget.exitCode === 0 ? 'text-emerald-400 tabular-nums' : 'text-rose-400 tabular-nums'
                  }
                >
                  exit {widget.exitCode}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyTerminal(widget.id, fullCopy)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 border border-slate-700 text-[11px] text-slate-300 hover:border-cyan-500 cursor-pointer"
                >
                  {copiedId === widget.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedId === widget.id ? 'Skopiowano' : 'Kopiuj'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSend(`/root ${widget.command}`, true)}
                  disabled={chatSending || !vpnActive}
                  className="inline-flex items-center gap-1 px-2 py-0.5 border border-emerald-500/50 text-[11px] text-emerald-300 hover:border-emerald-400 disabled:opacity-40 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" />
                  Ponów jako root
                </button>
              </div>
            </div>
            <div className="p-3 space-y-1 max-h-60 overflow-y-auto">
              <div className="text-emerald-400">
                {widget.prompt} <span className="text-cyan-300">{widget.command}</span>
              </div>
              {widget.lines.map((line, i) => (
                <div
                  key={`${widget.id}-l-${i}`}
                  className={`whitespace-pre-wrap break-words ${
                    line.stream === 'stderr'
                      ? 'text-rose-400'
                      : line.stream === 'vllm'
                        ? 'text-indigo-300'
                        : line.stream === 'system'
                          ? 'text-amber-300'
                          : 'text-slate-200'
                  }`}
                >
                  {line.text}
                </div>
              ))}
            </div>
          </div>
        );
      }

      case 'progress':
        return (
          <div key={widget.id} className="border border-slate-800 bg-[#07090e] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-100">{widget.title}</span>
              <button
                type="button"
                onClick={() => handleSend('/root resources', true)}
                disabled={chatSending || !vpnActive}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-400 hover:text-cyan-300 disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Odśwież diagnostykę
              </button>
            </div>
            <div className="space-y-2">
              {widget.items.map((item) => {
                const barTone =
                  item.status === 'warn'
                    ? 'bg-amber-400'
                    : item.status === 'active'
                      ? 'bg-cyan-400'
                      : 'bg-emerald-400';
                return (
                  <div key={item.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="text-slate-200">{item.label}</span>
                      <span className="text-slate-400 tabular-nums">
                        {item.detail} · <span className="text-slate-100">{item.value}%</span>
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${barTone} transition-all duration-300`}
                        style={{ width: `${Math.min(100, Math.max(2, item.value))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );

      case 'chart':
        return <RechartsInteractiveWidget key={widget.id} widget={widget} />;

      case 'interactive-tabs':
        return <InteractiveTabsWidget key={widget.id} widget={widget} />;

      case 'interactive-poll':
        return <InteractivePollWidget key={widget.id} widget={widget} />;

      case 'interactive-checklist':
        return <InteractiveChecklistWidget key={widget.id} widget={widget} />;

      case 'archive-reader':
        return <ArchiveReaderWidget key={widget.id} widget={widget} />;

      case 'image': {
        const src = widget.dataUrl || resolveMediaAssetUrl(widget.assetKey);
        if (!src) return null;
        return (
          <div key={widget.id} className="border border-slate-800 bg-[#07090e] overflow-hidden">
            <button
              type="button"
              onClick={() => setLightbox({ src, title: widget.title, caption: widget.caption })}
              className="w-full text-left block group cursor-pointer"
            >
              <div className="aspect-video w-full max-h-64 overflow-hidden bg-black">
                <img
                  src={src}
                  alt={widget.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-[1.01] transition-transform duration-200"
                />
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2 border-t border-slate-800">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-100 truncate">{widget.title}</div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    {widget.caption}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-cyan-400 shrink-0">Powiększ</span>
              </div>
            </button>
          </div>
        );
      }

      case 'metrics':
        return (
          <div key={widget.id} className="border border-slate-800 bg-[#07090e] p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-200">{widget.title}</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {widget.items.map((item, idx) => {
                const toneClass =
                  item.tone === 'emerald'
                    ? 'text-emerald-300'
                    : item.tone === 'amber'
                      ? 'text-amber-300'
                      : item.tone === 'rose'
                        ? 'text-rose-300'
                        : 'text-cyan-300';
                return (
                  <div key={`${widget.id}-m-${idx}`} className="border border-slate-800 bg-[#0c121e] p-2.5">
                    <div className="text-[10px] font-mono text-slate-400">{item.label}</div>
                    <div className={`mt-0.5 text-sm font-mono font-semibold tabular-nums ${toneClass}`}>
                      {item.value}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );

      case 'actions':
        return (
          <div key={widget.id} className="space-y-1.5">
            <div className="text-[11px] font-mono text-slate-400">{widget.title}</div>
            <div className="flex flex-wrap items-center gap-2">
              {widget.actions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => handleWidgetAction(act)}
                  disabled={chatSending}
                  className="px-3 py-1.5 text-xs font-medium border border-cyan-500/50 bg-[#0c1322] text-cyan-200 hover:border-cyan-400 hover:bg-cyan-500/15 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {act.label}
                </button>
              ))}
            </div>
          </div>
        );
    }
  };

  return (
    <div
      className="border border-slate-800 bg-[#0e131d] flex-1 min-h-0 flex flex-col relative overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          void ingestFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Drag & Drop Overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-20 bg-[#07090e]/92 border-2 border-dashed border-cyan-400 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
          <ImagePlus className="w-8 h-8 text-cyan-400 mb-2" />
          <p className="font-display text-base font-semibold text-slate-100">
            Upuść zdjęcia lub pliki logów dla Nikoli
          </p>
          <p className="text-xs font-mono text-slate-400 mt-1">
            PNG, JPEG, WEBP, GIF, TXT, LOG, JSON, SH, PY (maks. 2,5 MB)
          </p>
        </div>
      )}

      {/* Chat Header: Nikola Mitek & AEGIS-2 */}
      <div className="border-b border-slate-800 bg-[#0b1019] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={() => nikolaAvatarUploadRef.current?.click()}
            title="Kliknij, aby wgrać nowe zdjęcie awatara Nikoli Mitek"
            className="shrink-0 group relative cursor-pointer"
          >
            <AvatarImg
              src={nikolaAvatar}
              alt="Awatar Nikola Mitek"
              initials="NM"
              sizeClass="w-11 h-11"
            />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="font-display text-base font-semibold text-slate-100">
                {state.vllmHybrid.primary.enabled
                  ? 'Nikola Mitek · Shadow_SI (Mitek_1 + Flota SSH+MCP)'
                  : 'Nikola Mitek · Shadow_SI (Tryb bezpośredni)'}
              </h2>
              <span
                data-testid="nikola-subagent-status"
                className={`text-xs font-mono ${
                  state.localLockdown?.active ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                {state.localLockdown?.active
                  ? 'AIR-GAP AKTYWNY · Czat bezpośredni'
                  : state.vllmHybrid.primary.enabled
                    ? `POŁĄCZONO SSH+MCP · Mitek_1 (${state.vllmHybrid.primary.sshTarget}) + Flota (${state.fleet.assets.length} jednostek)`
                    : 'SWOBODNA ROZMOWA · Tryb bezpośredni'}
              </span>
            </div>
            <p className="text-xs font-mono text-slate-400 truncate mt-0.5">
              {state.vllmHybrid.primary.enabled
                ? `Silnik orbital_station: ${state.vllmHybrid.primary.vllmModel} · Statek Mitek_1 (${state.vllmHybrid.primary.mcpEndpoint}) · Flota (${state.fleet.assets.length}) · KERNEL /root`
                : `Połączenie bezpośrednie z Nikolą Mitek · Zintegrowano z data/shadow-si-state.json + KERNEL /root · cwd: ${state.kernelRoot?.cwd ?? '~'}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          {onUpdateVllmHybrid && (
            <label className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-mono border border-cyan-500/50 bg-[#0d1524] text-cyan-200">
              <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="sr-only">Aktywny silnik orbital_station</span>
              <select
                aria-label="Aktywny silnik orbital_station"
                data-testid="chat-engine-select"
                value={state.vllmHybrid.primary.vllmModel}
                onChange={(e) => {
                  void onUpdateVllmHybrid({
                    primary: { vllmModel: e.target.value, enabled: true, health: 'ONLINE' },
                  });
                }}
                className="bg-transparent text-xs font-mono text-cyan-200 focus:outline-none cursor-pointer max-w-[320px]"
              >
                {VLLM_MODEL_CATALOG.map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0b1019] text-slate-100">
                    {m.id === 'Orbital_VLLM_Ultra_Cognition'
                      ? 'Orbital_VLLM_Ultra_Cognition · orbital_station'
                      : m.id}
                  </option>
                ))}
                {!VLLM_MODEL_CATALOG.some((m) => m.id === state.vllmHybrid.primary.vllmModel) && (
                  <option value={state.vllmHybrid.primary.vllmModel} className="bg-[#0b1019] text-slate-100">
                    {state.vllmHybrid.primary.vllmModel}
                  </option>
                )}
              </select>
            </label>
          )}
          <button
            type="button"
            data-testid="chat-hyperspace-notif-btn"
            onClick={() => {
              setShowHyperspaceNotifs((v) => !v);
              setShowAvatarPicker(false);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border transition-colors cursor-pointer ${
              (state.lucyNotifications?.unreadCount ?? 0) > 0
                ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                : 'border-slate-700 bg-[#131a27] text-slate-200 hover:border-cyan-500'
            }`}
          >
            <Bell className="w-3.5 h-3.5 text-cyan-400" />
            <span>Hiperprzestrzeń</span>
            <span className="tabular-nums font-semibold text-cyan-300">
              ({state.lucyNotifications?.unreadCount ?? 0})
            </span>
          </button>

          {showHyperspaceNotifs && (
            <div
              data-testid="chat-hyperspace-notif-drawer"
              className="absolute right-0 top-11 z-30 w-96 max-w-[92vw] border border-cyan-500/50 bg-[#0b1019] p-3.5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2 text-xs font-mono">
                <span className="text-cyan-300 font-semibold">
                  Powiadomienia hiperprzestrzenią ({state.lucyNotifications?.items?.length ?? 0})
                </span>
                <button
                  type="button"
                  onClick={() => setShowHyperspaceNotifs(false)}
                  aria-label="Zamknij panel powiadomień hiperprzestrzeni"
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="chat-poll-hyperspace-notif-btn"
                  onClick={() => void onPollLucyNotifications('next')}
                  disabled={lucyPolling || !vpnActive}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${lucyPolling ? 'animate-spin' : ''}`} />
                  {lucyPolling ? 'Odbieranie...' : 'Odbierz z hiperprzestrzeni'}
                </button>
                <button
                  type="button"
                  data-testid="chat-ack-hyperspace-notif-btn"
                  onClick={() => void onUpdateLucyNotificationsConfig({ ackAll: true })}
                  disabled={(state.lucyNotifications?.unreadCount ?? 0) === 0}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#131a27] text-slate-300 hover:border-cyan-500 disabled:opacity-40 cursor-pointer"
                >
                  Przeczytane
                </button>
              </div>

              <label className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-300 cursor-pointer">
                <span>Automatycznie wstawiaj do Czatu Nikoli</span>
                <input
                  type="checkbox"
                  checked={Boolean(state.lucyNotifications?.autoPostToChat)}
                  onChange={(e) =>
                    void onUpdateLucyNotificationsConfig({ autoPostToChat: e.target.checked })
                  }
                  className="accent-cyan-500 w-3.5 h-3.5"
                />
              </label>

              <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/80 border-t border-slate-800">
                {(state.lucyNotifications?.items ?? []).length === 0 ? (
                  <p className="py-3 text-xs font-mono text-slate-400">
                    Brak powiadomień — kliknij „Odbierz z hiperprzestrzeni”, aby pobrać bieżący pakiet z Mitek_1 / Lucy_01.
                  </p>
                ) : (
                  (state.lucyNotifications?.items ?? []).slice(0, 6).map((item) => (
                    <div key={item.id} className="py-2.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                        <span className={item.acknowledged ? 'text-slate-400' : 'text-cyan-300 font-semibold'}>
                          {item.acknowledged ? 'PRZECZYTANE' : 'NOWE'} · {item.subsystemLabel}
                        </span>
                        <span className="text-slate-500 tabular-nums">{formatShortTime(item.ts)}</span>
                      </div>
                      <div className="font-semibold text-slate-100 leading-snug">{item.title}</div>
                      <p className="text-[11px] text-slate-400 line-clamp-2">{item.summary}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            data-testid="chat-avatar-picker-btn"
            onClick={() => {
              setShowAvatarPicker((v) => !v);
              setShowHyperspaceNotifs(false);
            }}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#131a27] text-slate-200 hover:border-cyan-500 cursor-pointer"
          >
            <AvatarImg src={operatorAvatar} alt="Twój awatar (Operator)" initials="OP" sizeClass="w-5 h-5" />
            Awatary
          </button>

          {showAvatarPicker && (
            <div className="absolute right-0 top-11 z-30 w-72 border border-slate-700 bg-[#0b1019] p-3 space-y-2.5 shadow-xl">
              <div className="flex items-center justify-between text-xs font-mono text-slate-300">
                <span>Awatary: Nikola Mitek i Operator</span>
                <button
                  type="button"
                  onClick={() => setShowAvatarPicker(false)}
                  aria-label="Zamknij wybór awatara"
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col items-center gap-1 p-1.5 border border-cyan-500/50 bg-[#0e1524]">
                  <img
                    src={nikolaAvatar}
                    alt="Nikola Mitek"
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 object-cover"
                  />
                  <span className="text-[10px] font-mono text-cyan-300">Nikola Mitek</span>
                </div>
                <div className="flex flex-col items-center gap-1 p-1.5 border border-slate-800 bg-[#0e1524]">
                  <img
                    src={operatorAvatar}
                    alt="Dowódca"
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 object-cover"
                  />
                  <span className="text-[10px] font-mono text-slate-300">Operator</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => nikolaAvatarUploadRef.current?.click()}
                className="w-full py-1.5 text-xs font-mono border border-cyan-500/60 bg-cyan-500/15 text-cyan-200 hover:border-cyan-400 cursor-pointer"
              >
                Zmień zdjęcie Nikoli Mitek
              </button>
              <button
                type="button"
                onClick={() => avatarUploadRef.current?.click()}
                className="w-full py-1.5 text-xs font-mono border border-slate-700 bg-[#131a27] text-slate-300 hover:border-cyan-500 cursor-pointer"
              >
                Zmień zdjęcie operatora
              </button>
              <input
                ref={nikolaAvatarUploadRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => handleNikolaAvatarUpload(e.target.files)}
              />
              <input
                ref={avatarUploadRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => handleAvatarUpload(e.target.files)}
              />
            </div>
          )}

          {onReprocessPendingRoot && (
            <button
              type="button"
              data-testid="chat-reprocess-root-btn"
              onClick={() => void onReprocessPendingRoot()}
              disabled={infraActionBusy || chatSending}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              Przetwórz /root
            </button>
          )}

          <button
            type="button"
            data-testid="chat-poll-all-reports-btn"
            onClick={() => void onPollLucyNotifications('all')}
            disabled={lucyPolling || chatSending}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-amber-500/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            {lucyPolling ? 'Raporty...' : 'Raporty 5 kat.'}
          </button>

          {onTriggerProactive && (
            <button
              type="button"
              data-testid="nikola-proactive-btn"
              onClick={() => void onTriggerProactive()}
              disabled={proactiveBusy || chatSending}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-cyan-500/50 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {proactiveBusy ? 'Pisze...' : 'Inicjatywa Nikoli'}
            </button>
          )}

          {onUnlockSystem && !state.kernelRoot?.unlocked && (
            <button
              type="button"
              data-testid="chat-unlock-kernel-btn"
              onClick={() => void onUnlockSystem()}
              disabled={unlockBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              Odblokuj /root
            </button>
          )}

          <button
            type="button"
            onClick={onClearChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#131a27] text-slate-300 hover:border-rose-500/60 hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Wyczyść czat
          </button>
        </div>
      </div>

      {/* Message Feed */}
      <div ref={feedContainerRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
        {state.chatMessages.map((msg: NikolaChatMessage) => {
          const isUser = msg.role === 'user';
          const isLucyNotification = msg.role === 'system' && Boolean(msg.notificationMeta);

          if (isLucyNotification && msg.notificationMeta) {
            const meta = msg.notificationMeta;
            const catStyle = meta.reportCategory
              ? REPORT_CATEGORY_STYLE[meta.reportCategory]
              : REPORT_CATEGORY_STYLE.critical_ops;
            const accentBorder =
              meta.severity === 'critical'
                ? 'border-rose-500/45 border-l-rose-500 bg-rose-950/15'
                : catStyle.border;
            const cleanBody = msg.content.replace(/^\*\*[^*]+\*\*\s*\n+/, '').trim() || msg.content;

            return (
              <article
                key={msg.id}
                data-testid="lucy-chat-notification-card"
                data-report-category={meta.reportCategory ?? 'critical_ops'}
                className="flex gap-3.5 items-start"
              >
                <AvatarImg
                  src={MEDIA_ASSETS.avatar_lucy_ship}
                  alt="Raport Infrastruktury"
                  initials="IF"
                  sizeClass="w-10 h-10"
                />
                <div className={`flex-1 min-w-0 max-w-4xl border border-l-2 px-4 py-3 space-y-2 ${accentBorder}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={`px-1.5 py-0.5 border text-[10px] font-semibold ${catStyle.badge}`}>
                        {catStyle.label}
                      </span>
                      <span className="text-slate-100 font-semibold">{meta.subsystemLabel}</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400 tabular-nums">{formatShortTime(msg.ts)}</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <Eye className="w-3 h-3" />
                      Widoczne dla Nikola & AEGIS-2
                    </span>
                  </div>

                  <div className="text-sm font-semibold text-white">{meta.title}</div>
                  <div className="text-xs leading-relaxed text-slate-200">
                    <RichMarkdownRenderer content={cleanBody} />
                  </div>

                  <div className="pt-1.5 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-400">
                      <span className="text-cyan-300">{meta.metricsSnapshot}</span>
                      <span>·</span>
                      <span>{meta.mcpTool}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void onSendChat({
                            text: `Przeanalizuj ten kluczowy raport infrastruktury (${catStyle.label}): "${meta.title}"`,
                            operatorName: 'Operator',
                            targetAi: 'nikola',
                          })
                        }
                        disabled={chatSending || !vpnActive}
                        className="px-2.5 py-1 border border-slate-700 bg-[#0d1421] text-cyan-300 hover:border-cyan-500 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        Zapytaj Nikolę
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onSendChat({
                            text: `AEGIS-2, oceń krytyczność i zalecenia dla raportu (${catStyle.label}): "${meta.title}"`,
                            operatorName: 'Operator',
                            targetAi: 'aegis2',
                          })
                        }
                        disabled={chatSending || !vpnActive}
                        className="px-2.5 py-1 border border-emerald-500/45 bg-emerald-950/25 text-emerald-300 hover:border-emerald-400 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        Audyt AEGIS-2
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          }

          const isAegis2 = msg.aiIdentity === 'aegis2';
          const avatarSrc = isUser
            ? operatorAvatar
            : isAegis2 || msg.avatarKey === 'avatar_lucy_ship'
              ? MEDIA_ASSETS.avatar_lucy_ship
              : nikolaAvatar;

          return (
            <article
              key={msg.id}
              data-testid={isAegis2 ? 'chat-aegis2-message' : undefined}
              className={`flex gap-3.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
            >
              <AvatarImg
                src={avatarSrc}
                alt={`Awatar ${msg.senderName}`}
                initials={isUser ? 'OP' : isAegis2 ? 'A2' : 'NK'}
                sizeClass="w-10 h-10"
              />

              <div className={`flex-1 min-w-0 max-w-4xl space-y-2.5 ${isUser ? 'items-end flex flex-col' : ''}`}>
                {/* Clean unboxed metadata line */}
                <div
                  className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-400 ${
                    isUser ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {isAegis2 && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-emerald-500/50 bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                      <Shield className="w-3 h-3" />
                      DRUGIE AI · AEGIS-2
                    </span>
                  )}
                  <span className={`font-semibold ${isAegis2 ? 'text-emerald-200' : 'text-slate-100'}`}>
                    {msg.senderName}
                  </span>
                  <span>·</span>
                  <span className="tabular-nums">{formatShortTime(msg.ts)}</span>
                  {msg.vllmMeta && (
                    <>
                      <span>·</span>
                      <span
                        className={
                          isAegis2
                            ? 'text-emerald-400'
                            : msg.vllmMeta.usedFallback
                              ? 'text-amber-300'
                              : 'text-cyan-400'
                        }
                      >
                        {msg.vllmMeta.nodeLabel} · {msg.vllmMeta.model}
                      </span>
                      <span>·</span>
                      <span className="tabular-nums">{msg.vllmMeta.latencyMs} ms</span>
                    </>
                  )}
                </div>

                {/* Message Content Bubble */}
                <div
                  className={`border px-4 py-3 text-sm leading-relaxed break-words ${
                    isUser
                      ? 'border-cyan-500/40 bg-cyan-950/25 text-slate-100 whitespace-pre-wrap'
                      : isAegis2
                        ? 'border-emerald-500/45 border-l-2 border-l-emerald-400 bg-[#071310] text-slate-100 w-full'
                        : 'border-slate-800 bg-[#090e18] text-slate-200 w-full'
                  }`}
                >
                  {isUser ? msg.content : <RichMarkdownRenderer content={msg.content} />}
                </div>

                {/* Message Attachments */}
                {msg.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2.5">
                    {msg.attachments.map((att) => {
                      const imgSrc = att.dataUrl || resolveMediaAssetUrl(att.assetKey);
                      if (att.kind === 'image' && imgSrc) {
                        return (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() =>
                              setLightbox({
                                src: imgSrc,
                                title: att.name,
                                caption: `${att.mimeType} · ${formatBytes(att.sizeBytes)}`,
                              })
                            }
                            className="border border-slate-700 bg-[#07090e] overflow-hidden text-left w-48 cursor-pointer hover:border-cyan-500"
                          >
                            <img
                              src={imgSrc}
                              alt={att.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-28 object-cover"
                            />
                            <div className="px-2 py-1 text-[10px] font-mono text-slate-300 truncate">
                              {att.name}
                            </div>
                          </button>
                        );
                      }
                      return (
                        <div
                          key={att.id}
                          className="border border-slate-700 bg-[#07090e] p-2.5 max-w-xs space-y-1"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-mono text-cyan-300">
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{att.name}</span>
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {formatBytes(att.sizeBytes)}
                          </div>
                          {att.textPreview && (
                            <pre className="text-[10px] font-mono text-slate-300 bg-[#05070c] p-1.5 max-h-20 overflow-hidden whitespace-pre-wrap">
                              {att.textPreview.slice(0, 180)}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Real Subagent Nikola Tool Execution Trace (Proof of Work) */}
                {msg.subagentMeta && msg.subagentMeta.toolCalls.length > 0 && (() => {
                  const traceKey = `trace-${msg.id}`;
                  const traceOpen = expandedWidgets[traceKey] ?? true;
                  return (
                    <div
                      data-testid="nikola-subagent-trace"
                      className="w-full border border-cyan-500/35 bg-[#070b14] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedWidgets((prev) => ({
                            ...prev,
                            [traceKey]: !(prev[traceKey] ?? true),
                          }))
                        }
                        className="w-full px-3.5 py-2 bg-[#0c1322] border-b border-slate-800/90 flex items-center justify-between gap-2 text-left hover:bg-[#101a2e] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          <span className="text-xs font-mono font-semibold text-cyan-200 truncate">
                            Subagent Nikola · wykonano {msg.subagentMeta.toolCalls.length}{' '}
                            {msg.subagentMeta.toolCalls.length === 1 ? 'narzędzie' : 'narzędzia'} w projekcie AI Studio
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                          <span>{msg.subagentMeta.model}</span>
                          <span>·</span>
                          <span>{msg.subagentMeta.latencyMs} ms</span>
                          {traceOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {traceOpen && (
                        <div className="divide-y divide-slate-800/80">
                          {msg.subagentMeta.toolCalls.map((call) => (
                            <div key={call.id} className="px-3.5 py-2 space-y-1 text-xs font-mono">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Wrench className="w-3 h-3 text-cyan-400 shrink-0" />
                                  <span className="text-cyan-300 font-semibold">{call.toolName}</span>
                                  <span className="text-slate-400 truncate">({call.argsSummary})</span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                  <span
                                    className={
                                      call.status === 'ok'
                                        ? 'text-emerald-400 font-semibold'
                                        : 'text-rose-400 font-semibold'
                                    }
                                  >
                                    {call.status === 'ok' ? 'OK' : 'BŁĄD'}
                                  </span>
                                  <span className="text-slate-500">{call.durationMs} ms</span>
                                </div>
                              </div>
                              <div className="text-[11px] text-slate-300 bg-[#050810] border border-slate-800/80 px-2.5 py-1.5 break-words">
                                {call.outputPreview}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Rich Interactive Widgets */}
                {msg.widgets.length > 0 && (
                  <div className="w-full space-y-3">{msg.widgets.map(renderWidget)}</div>
                )}
              </div>
            </article>
          );
        })}

        {/* Optimistic user message bubble while Nikola processes */}
        {chatSending && pendingUserText && (
          <article className="flex gap-3.5 flex-row-reverse opacity-90">
            <AvatarImg src={operatorAvatar} alt="Awatar Operator" initials="OP" sizeClass="w-10 h-10" />
            <div className="flex-1 min-w-0 max-w-4xl space-y-1.5 items-end flex flex-col">
              <div className="text-[11px] font-mono text-slate-400">
                <span className="text-slate-100 font-semibold">Operator</span> · teraz
              </div>
              <div className="border border-cyan-500/40 bg-cyan-950/25 text-slate-100 px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words">
                {pendingUserText}
              </div>
            </div>
          </article>
        )}

        {/* Active Processing Progress Pipeline */}
        {chatSending && (
          <div className="border border-cyan-500/40 bg-[#090e18] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono text-cyan-300">
              <span>
                Nikola Mitek pisze... (Tryb bezpośredni Shadow_SI · bez SSH i MCP)
              </span>
              <span className="tabular-nums">Shadow_SI v3.0.0</span>
            </div>
          </div>
        )}

      </div>

      {/* Composer Footer */}
      <div className="border-t border-slate-800 bg-[#0b1019] px-4 py-2.5 space-y-2">
        {!vpnActive && (
          <div className="flex flex-wrap items-center justify-between gap-3 border border-rose-500/50 bg-rose-950/30 px-3.5 py-2 text-xs font-mono text-rose-200">
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              Czat zablokowany przez Kill Switch — wymagane połączenie Double VPN.
            </span>
            <button
              type="button"
              onClick={onRestoreDoubleVpn}
              className="px-3 py-1 bg-emerald-500 text-slate-950 font-sans font-medium hover:bg-emerald-400 cursor-pointer"
            >
              Przywróć tunel Double VPN
            </button>
          </div>
        )}

        {/* Compact Single-Row Quick Prompts + Interactive Component Library Bar */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto pb-0.5">
          <div className="flex items-center gap-1 shrink-0">
            {QUICK_PROMPTS.slice(0, 4).map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => handleSend(q.text, Boolean(q.root))}
                disabled={chatSending || !vpnActive}
                className="px-2 py-0.5 text-[11px] font-mono border border-slate-800 bg-[#07090e] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
              >
                {q.label}
              </button>
            ))}
          </div>

          {onSummonChatWidget && (
            <div
              data-testid="chat-interactive-library-bar"
              className="flex items-center gap-1 shrink-0"
            >
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-0.5">
                UI:
              </span>
              {INTERACTIVE_LIBRARY_SUMMON_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    data-testid={`summon-widget-${item.kind}`}
                    disabled={infraActionBusy || chatSending}
                    onClick={() => void onSummonChatWidget(item.kind)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono border border-cyan-500/35 bg-[#09101c] text-cyan-200 hover:border-cyan-400 hover:bg-cyan-500/15 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Icon className="w-3 h-3 text-cyan-400" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Pending Attachments Preview Strip */}
        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border border-slate-800 bg-[#07090e] p-2">
            {pendingAttachments.map((att) => {
              const thumb = att.dataUrl || resolveMediaAssetUrl(att.assetKey);
              return (
                <div
                  key={att.id}
                  className="flex items-center gap-2 border border-slate-700 bg-[#0e131d] px-2 py-1 text-xs font-mono text-slate-200"
                >
                  {att.kind === 'image' && thumb ? (
                    <img
                      src={thumb}
                      alt={att.name}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 object-cover"
                    />
                  ) : (
                    <FileText className="w-4 h-4 text-cyan-400" />
                  )}
                  <span className="max-w-[140px] truncate">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    aria-label={`Usuń załącznik ${att.name}`}
                    className="text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {attachmentError && (
          <div className="text-xs font-mono text-rose-400">{attachmentError}</div>
        )}

        {/* Composer Controls */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Target AI Selector: Nikola | AEGIS-2 | Dual AI */}
              <div
                role="group"
                aria-label="Wybór aktywnego AI w czacie"
                data-testid="chat-target-ai-selector"
                className="inline-flex border border-slate-700 bg-[#07090e] p-0.5 text-xs font-mono"
              >
                {(
                  [
                    { id: 'nikola', label: 'Nikola Mitek' },
                    { id: 'aegis2', label: 'AEGIS-2 (Drugie AI)' },
                    { id: 'dual', label: 'Dual AI (Obie)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`target-ai-${opt.id}`}
                    onClick={() => setTargetAi(opt.id)}
                    className={`px-2.5 py-1 transition-colors cursor-pointer ${
                      targetAi === opt.id
                        ? opt.id === 'aegis2'
                          ? 'bg-emerald-500 text-slate-950 font-semibold'
                          : opt.id === 'dual'
                            ? 'bg-violet-500 text-white font-semibold'
                            : 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setRunAsRoot((v) => !v)}
                aria-pressed={runAsRoot}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border transition-colors cursor-pointer ${
                  runAsRoot
                    ? 'border-emerald-400 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-[#07090e] text-slate-300 hover:border-slate-500'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                {runAsRoot ? 'Tryb root@Linux_Shadow_SI_VM: AKTYWNY' : 'Tryb root'}
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={!vpnActive}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 disabled:opacity-40 cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5" />
                Dodaj plik / zdjęcie
              </button>

              <button
                type="button"
                onClick={handleAttachStationPhoto}
                disabled={!vpnActive}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 disabled:opacity-40 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                Dołącz zdjęcie stacji UE5
              </button>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.json,.log,.csv,.sh,.py,.ts,.yaml,.yml"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void ingestFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            <span className="hidden xl:inline text-[11px] font-mono text-slate-500">
              Enter wysyła · Shift+Enter nowa linia · Ctrl+V obraz
            </span>
          </div>

          <NikolaChatComposer
            vpnActive={vpnActive}
            chatSending={chatSending}
            runAsRoot={runAsRoot}
            cwd={state.kernelRoot?.cwd ?? '~'}
            hasPendingAttachments={pendingAttachments.length > 0}
            onSubmitText={handleComposerSubmit}
            onPasteFiles={handleComposerPasteFiles}
          />
        </div>
      </div>

      {/* Image Lightbox Modal */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6"
          onClick={() => setLightbox(null)}
        >
          <div
            className="max-w-4xl w-full border border-slate-700 bg-[#090e18] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800">
              <div>
                <div className="text-sm font-medium text-slate-100">{lightbox.title}</div>
                {lightbox.caption && (
                  <div className="text-xs font-mono text-slate-400">{lightbox.caption}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label="Zamknij podgląd zdjęcia"
                className="p-1.5 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightbox.src}
              alt={lightbox.title}
              referrerPolicy="no-referrer"
              className="w-full max-h-[75vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
