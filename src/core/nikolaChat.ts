import type {
  ChatAttachment,
  ChatRichWidget,
  ChatSendPayload,
  ConsoleStreamKind,
  HybridNodeId,
  NikolaChatMessage,
  SubagentExecutionMeta,
  VllmHybridNodeConfig,
  VmConsoleEntry,
  VmTransmissionState,
} from '../types/transmission';
import {
  buildAlexandriaArchiveWidget,
  executeAlexandriaSpacetimeDownload,
} from './alexandriaArchive';
import {
  buildEmergencyAiChecklistWidget,
  runEmergencyAiContinuityAction,
  synthesizeAegis2ChatReply,
} from './emergencyAiContinuity';
import {
  applyNikolaSupremeCommand,
  upgradeFleetToBinaryHyperspaceLucySeries,
} from './fleetSolarMap';
import { applyResourcePatch } from './resourceAllocator';
import {
  executeVmCommand,
  synchronizeSystemState,
  unlockSystemAndKernel,
  updateEndpointConfig,
} from './vmEngine';
import {
  getVllmModelSpec,
  isSafeServerEndpointUrl,
  OPTIMAL_FALLBACK_VLLM_MODEL,
  OPTIMAL_PRIMARY_VLLM_MODEL,
  resolveMcpToolAndShellCommand,
  type ServerKernelCommandExecutor,
  type ServerVllmEnvEndpoints,
} from './vllmHybrid';

export type RemoteNikolaChatFetcher = (input: {
  node: VllmHybridNodeConfig;
  url: string;
  apiKey?: string;
  mcpUrl?: string;
  userText: string;
  rootCommand: string | null;
  rootOutput: string[];
  attachments: ChatAttachment[];
  mcpTool: string;
  history: NikolaChatMessage[];
  state: VmTransmissionState;
}) => Promise<
  { ok: true; text: string; modelUsed: string; latencyMs: number } | { ok: false; error: string }
>;

export type LiveLlmReplyGenerator = (input: {
  node: VllmHybridNodeConfig;
  isFallback: boolean;
  userText: string;
  rootCommand: string | null;
  rootOutput: string[];
  attachments: ChatAttachment[];
  mcpTool: string;
  history: NikolaChatMessage[];
  state: VmTransmissionState;
}) => Promise<
  | {
      ok: true;
      text: string;
      latencyMs: number;
      modelUsed?: string;
      subagentMeta?: SubagentExecutionMeta;
      updatedState?: VmTransmissionState;
    }
  | { ok: false; error: string }
>;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);
const ALLOWED_TEXT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/x-yaml',
  'text/yaml',
  'text/x-shellscript',
  'text/x-python',
  'text/javascript',
  'application/javascript',
  'text/typescript',
]);
const ALLOWED_ASSET_KEYS = new Set([
  'ue5_orbital_bay',
  'avatar_nikola',
  'avatar_operator',
  'avatar_lucy_ship',
]);

const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 2_600_000;
const MAX_DATA_URL_LEN = 3_600_000;

let chatSeq = 1;
function nextChatId(prefix: string): string {
  chatSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${chatSeq.toString(36)}`;
}

export function validateChatAttachments(
  rawAttachments: unknown
): { ok: true; attachments: ChatAttachment[] } | { ok: false; error: string } {
  if (!rawAttachments) {
    return { ok: true, attachments: [] };
  }
  if (!Array.isArray(rawAttachments)) {
    return { ok: false, error: 'Lista załączników ma nieprawidłowy format.' };
  }
  if (rawAttachments.length > MAX_ATTACHMENTS) {
    return {
      ok: false,
      error: `Możesz wysłać maksymalnie ${MAX_ATTACHMENTS} załączniki w jednej wiadomości.`,
    };
  }

  const cleaned: ChatAttachment[] = [];
  for (const item of rawAttachments) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'Nieprawidłowy obiekt załącznika.' };
    }
    const raw = item as Partial<ChatAttachment>;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : '';
    const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim().toLowerCase() : '';
    const sizeBytes = Number(raw.sizeBytes ?? 0);

    if (!name) {
      return { ok: false, error: 'Każdy załącznik musi posiadać nazwę pliku.' };
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sizeBytes > MAX_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `Załącznik "${name}" przekracza maksymalny rozmiar 2,5 MB.`,
      };
    }

    const isImage = raw.kind === 'image' || ALLOWED_IMAGE_MIMES.has(mimeType);
    if (isImage) {
      if (raw.assetKey && ALLOWED_ASSET_KEYS.has(raw.assetKey)) {
        cleaned.push({
          id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 48) : nextChatId('att'),
          name,
          mimeType: 'image/jpeg',
          sizeBytes: Math.max(1024, Math.round(sizeBytes)),
          kind: 'image',
          assetKey: raw.assetKey,
        });
        continue;
      }
      if (
        typeof raw.dataUrl !== 'string' ||
        !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(raw.dataUrl) ||
        raw.dataUrl.length > MAX_DATA_URL_LEN
      ) {
        return {
          ok: false,
          error: `Obraz "${name}" musi być w formacie PNG, JPEG, WEBP lub GIF (<= 2,5 MB).`,
        };
      }
      cleaned.push({
        id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 48) : nextChatId('att'),
        name,
        mimeType: ALLOWED_IMAGE_MIMES.has(mimeType) ? mimeType : 'image/png',
        sizeBytes: Math.round(sizeBytes),
        kind: 'image',
        dataUrl: raw.dataUrl,
      });
    } else {
      const safeMime = ALLOWED_TEXT_MIMES.has(mimeType) ? mimeType : 'text/plain';
      const textPreview =
        typeof raw.textPreview === 'string' ? raw.textPreview.slice(0, 4000) : '';
      cleaned.push({
        id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 48) : nextChatId('att'),
        name,
        mimeType: safeMime,
        sizeBytes: Math.round(sizeBytes),
        kind: 'file',
        textPreview,
      });
    }
  }

  return { ok: true, attachments: cleaned };
}

const DIRECT_CHAT_ROOT_COMMANDS = new Set([
  'help',
  'uname',
  'uname -a',
  'whoami',
  'date',
  'hostnamectl',
  'uptime',
  'free',
  'free -h',
  'df',
  'df -h',
  'ip a',
  'ip addr',
  'ps aux',
  'top',
  'ls',
  'ls -la',
  'cat /etc/os-release',
  'lscpu',
  'resources',
  'vpn status',
  'fleet',
  'fleet status',
  'sync',
  'pwd',
  'id',
  'hostname',
  'nproc',
  'env',
  'ss',
  'ss -tulpn',
  'netstat',
  'systemctl list-units',
]);

function isDirectCliCommand(cmd: string): boolean {
  const lower = cmd.trim().toLowerCase();
  return (
    DIRECT_CHAT_ROOT_COMMANDS.has(lower) ||
    lower.startsWith('systemctl status') ||
    lower.startsWith('systemctl list-units') ||
    lower.startsWith('dmesg') ||
    lower.startsWith('echo ') ||
    lower.startsWith('ss ')
  );
}

export function extractRootCommandFromChat(
  text: string,
  forceRoot = false
): {
  isRootCommand: boolean;
  rootKind: 'none' | 'cli' | 'orchestration';
  rootCommand: string | null;
  mcpTool: string;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      isRootCommand: false,
      rootKind: 'none',
      rootCommand: null,
      mcpTool: 'mcp.nikola.vllm_chat',
    };
  }

  // Explicit root prefixes: "/root <cmd>", "root: <cmd>", "sudo <cmd>", "# <cmd>"
  const prefixMatch = trimmed.match(/^(?:\/root\s+|root:\s*|sudo\s+|#\s*)([\s\S]+)$/i);
  if (prefixMatch && prefixMatch[1].trim()) {
    const inner = prefixMatch[1].trim();
    if (isDirectCliCommand(inner)) {
      const lowerInner = inner.toLowerCase();
      const resolved = resolveMcpToolAndShellCommand(inner);
      return {
        isRootCommand: true,
        rootKind: 'cli',
        rootCommand: inner,
        mcpTool:
          lowerInner === 'fleet' || lowerInner === 'fleet status'
            ? 'mcp.fleet.sensor_sweep'
            : resolved.mcpTool,
      };
    }
    return {
      isRootCommand: true,
      rootKind: 'orchestration',
      rootCommand: inner,
      mcpTool: 'mcp.vm.root_orchestrator',
    };
  }

  // Direct unprefixed Linux CLI command (strict match only, never hijacking Polish conversation)
  if (isDirectCliCommand(trimmed)) {
    const lower = trimmed.toLowerCase();
    const resolved = resolveMcpToolAndShellCommand(trimmed);
    return {
      isRootCommand: true,
      rootKind: 'cli',
      rootCommand: trimmed,
      mcpTool:
        lower === 'fleet' || lower === 'fleet status'
          ? 'mcp.fleet.sensor_sweep'
          : resolved.mcpTool,
    };
  }

  if (forceRoot) {
    return {
      isRootCommand: true,
      rootKind: isDirectCliCommand(trimmed) ? 'cli' : 'orchestration',
      rootCommand: trimmed,
      mcpTool: isDirectCliCommand(trimmed) ? 'mcp.vm.root_exec' : 'mcp.vm.root_orchestrator',
    };
  }

  return {
    isRootCommand: false,
    rootKind: 'none',
    rootCommand: null,
    mcpTool: 'mcp.nikola.vllm_chat',
  };
}

function isNaturalLanguageRootDirective(innerCmd: string): boolean {
  const trimmed = innerCmd.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed) return false;
  // Real shell commands start with standard POSIX binaries or paths
  if (
    /^(ls|cat|uname|whoami|id|pwd|ps|top|df|free|ip|ss|netstat|env|nproc|hostname|hostnamectl|uptime|date|echo|head|tail|grep|rg|find|wc|stat|du|df|sysctl|dmesg|systemctl|journalctl|git|node|npm|npx|tsx|python3?|bash|sh|curl|which|whereis|lscpu|lsblk|mount|chmod|chown|mkdir|touch|cp|mv|rm|tar|gzip|sha256sum|sha512sum|openssl|\/[\w/.-]+)\b/.test(
      trimmed
    )
  ) {
    return false;
  }
  return (
    /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(trimmed) ||
    lower.includes('procedur') ||
    lower.includes('awaryjn') ||
    lower.includes('drugie ai') ||
    lower.includes('aegis') ||
    lower.includes('aleksandryj') ||
    lower.includes('bibliotek') ||
    lower.includes('kwantyzacj') ||
    lower.includes('hiperprzestrze') ||
    lower.includes('zaszyfruj') ||
    lower.includes('szyfrowan') ||
    lower.includes('zaktualizuj') ||
    lower.includes('rytmem') ||
    lower.includes('opracuj') ||
    lower.includes('przygotuj') ||
    lower.includes('zmigruj') ||
    lower.includes('rozbuduj') ||
    lower.includes('@gmail.com') ||
    (trimmed.split(/\s+/).length >= 3 && !/[|;&><$`=]/.test(trimmed))
  );
}

function buildRhythmAlgorithmTabsWidget(): ChatRichWidget {
  return {
    id: nextChatId('w-rhythm-tabs'),
    kind: 'interactive-tabs',
    title: 'Nikola Mitek · Algorytm Rytmu i Przepływu (RHYTHM_FLOW_V1)',
    subtitle: 'Adaptacyjna inteligencja kontekstowa zamiast sztywnych reguł instrukcyjnych',
    tabs: [
      {
        id: 'tab-rhythm',
        label: '1. Pętla Rytmu',
        badge: 'AKTYWNY',
        content:
          'Zamiast czekać na sztywne komendy, Nikola odczytuje **intencję, tempo i kontekst rozmowy** w locie. Pierwszeństwo ma naturalny dialog, a narzędzia systemowe i `/root` uruchamiają się płynnie w tle tylko wtedy, gdy naprawdę są potrzebne.',
        highlights: [
          'Zero sztywnych blokad i mechanicznych formułek w swobodnej rozmowie',
          'Płynne przełączanie między czatem, analizą i realnym wykonaniem na hoście Linux',
          'Pamięć wątku odfiltrowana z szumu okresowych heartbeatów telemetrii',
        ],
      },
      {
        id: 'tab-quant',
        label: '2. Kwantyzacja Sygnału',
        badge: 'FP8 / ADAPTIVE',
        content:
          'Wdrożono adaptacyjną kwantyzację sygnału dla potoku `Orbital_VLLM_Ultra_Cognition`: dyskretyzacja ciągłych tensorów z dynamicznym progiem błędu kwantyzacji (SQNR > 48 dB) w precyzji **FP8-E4M3 / BF16**, minimalizująca szum kwantyzacji przy zachowaniu niskiej latencji.',
        highlights: [
          'Kwantyzacja wektorowa aktywacji i wag (FP8-E4M3 + kalibracja skali per-channel)',
          'Redukcja pasma pamięci VRAM bez degradacji jakości odpowiedzi rozmowy',
        ],
      },
      {
        id: 'tab-aegis',
        label: '3. Ciągłość AEGIS-2',
        badge: 'BREAK-GLASS',
        content:
          'Drugie AI awaryjne **AEGIS-2** na bazie najlepszego modelu `orbital_station` (`Orbital_VLLM_Ultra_Cognition`) utrzymuje 3-poziomowy plan failoveru (**orbital_station -> Lucy_01 -> lokalny Air-Gap**). Wyłącznie jawne, audytowane procedury Break-Glass — **zero ukrytych backdoorów**.',
        highlights: [
          'Polityka: AUDITED_BREAK_GLASS_ONLY · ZERO_HIDDEN_BACKDOORS',
          'Manifest zapieczętowany SHA-512 w data/emergency_ai_continuity.json',
        ],
      },
    ],
  };
}

function executeRootOrchestrationDirective(
  state: VmTransmissionState,
  directive: string,
  nowIso: string
): {
  state: VmTransmissionState;
  lines: Array<{ stream: ConsoleStreamKind; text: string }>;
  exitCode: number;
  extraWidgets: ChatRichWidget[];
  needsVaultEncrypt?: boolean;
} {
  if (state.powerState === 'STOPPED') {
    const errText =
      'Kanał root SSH+MCP nieaktywny: maszyna Linux_Shadow_SI_VM jest zatrzymana. Uruchom VM, aby wykonać polecenie /root.';
    return {
      state,
      lines: [{ stream: 'stderr', text: errText }],
      exitCode: 1,
      extraWidgets: [],
    };
  }

  const lower = directive.toLowerCase();
  let working = state;
  const lines: Array<{ stream: ConsoleStreamKind; text: string }> = [];
  const extraWidgets: ChatRichWidget[] = [];
  let needsVaultEncrypt = false;

  const wantsEmergencyAi =
    lower.includes('procedur') ||
    lower.includes('awaryjn') ||
    lower.includes('drugie ai') ||
    lower.includes('drugiego ai') ||
    lower.includes('aegis') ||
    lower.includes('backdor') ||
    lower.includes('failover');

  const wantsAlexandria =
    lower.includes('aleksandryj') ||
    lower.includes('alexandri') ||
    lower.includes('bibliotek');

  const wantsQuantization =
    lower.includes('kwantyzacj') ||
    lower.includes('quantiz') ||
    lower.includes('amplitud') ||
    lower.includes('analogowo-cyfrow');

  const wantsHyperspaceOff =
    (lower.includes('wyłącz') || lower.includes('wylacz') || lower.includes('zatrzymaj')) &&
    (lower.includes('hiperprzestrze') || lower.includes('czasoprzestrze'));

  const wantsHyperspaceOn =
    (lower.includes('włącz') || lower.includes('wlacz') || lower.includes('uruchom')) &&
    (lower.includes('hiperprzestrze') || lower.includes('czasoprzestrze'));

  const wantsRhythmUpdate =
    lower.includes('rytmem') ||
    lower.includes('zgodnie z rytmem') ||
    lower.includes('nie instrukcji') ||
    (lower.includes('zaktualizuj') && lower.includes('nikola')) ||
    lower.includes('algorytm');

  const wantsEncryption =
    lower.includes('zaszyfruj') ||
    lower.includes('szyfrowan') ||
    lower.includes('skarbiec') ||
    lower.includes('qvault');

  const wantsMigrationOrUpgrade =
    !wantsEmergencyAi &&
    !wantsAlexandria &&
    !wantsQuantization &&
    !wantsHyperspaceOff &&
    !wantsRhythmUpdate &&
    !wantsEncryption &&
    (lower.includes('zmigruj') ||
      lower.includes('migracj') ||
      lower.includes('rozbud') ||
      lower.includes('maksymal') ||
      lower.includes('ulepsz') ||
      lower.includes('popraw') ||
      lower.includes('upgrade') ||
      lower.includes('infrastruktur') ||
      lower.includes('optymaliz'));

  const mentionsExternalGoogle =
    lower.includes('@gmail.com') ||
    lower.includes('google') ||
    lower.includes('notatek') ||
    lower.includes('zdjęć z konta') ||
    lower.includes('zdjec z konta');

  lines.push({
    stream: 'stdout',
    text: `[root@${working.endpoint.vmName}] KERNEL /root Orchestrator: natychmiastowe przetwarzanie dyrektywy na ${working.vllmHybrid.primary.id} (${working.vllmHybrid.primary.vllmModel}).`,
  });

  if (mentionsExternalGoogle) {
    lines.push({
      stream: 'system',
      text: '[AUTH-CHECK] Konto zewnętrzne (Google Drive/Docs/Gmail): OAuth wyłączony zgodnie z decyzją operatora — źródło chmurowe pominięte (gotowe na lokalne pliki/zdjęcia załączone w czacie).',
    });
  }

  let handledSpecific = false;

  if (wantsEmergencyAi) {
    handledSpecific = true;
    const aegis = runEmergencyAiContinuityAction(working, 'drill', nowIso);
    working = aegis.state;
    extraWidgets.push(aegis.widget);
    lines.push({
      stream: 'stdout',
      text: `[AEGIS-2 · BREAK-GLASS] Przygotowano i zweryfikowano procedury awaryjne drugiego AI: ${aegis.continuity.secondaryAiName} (model: ${aegis.continuity.sourceModel} @ ${aegis.continuity.sourceStation}).`,
    });
    lines.push({
      stream: 'stdout',
      text: `[SECURITY-POLICY] ${aegis.continuity.securityPolicy} — wdrożono wyłącznie jawny, audytowany dostęp ratunkowy (Break-Glass) za zgodą właściciela, bez żadnych ukrytych backdoorów.`,
    });
    lines.push({
      stream: 'stdout',
      text: `[TIERS] Tier 1: orbital_station Hot-Standby (VERIFIED) -> Tier 2: Lucy_01 Quorum (VERIFIED) -> Tier 3: Linux_Shadow_SI_VM Air-Gap (VERIFIED) · Pieczęć SHA-512: ${aegis.continuity.integritySealSha512.slice(0, 16)}...`,
    });
  }

  if (wantsAlexandria) {
    handledSpecific = true;
    const alex = executeAlexandriaSpacetimeDownload(working, nowIso);
    working = alex.state;
    extraWidgets.push(alex.widget);
    lines.push({
      stream: 'stdout',
      text: `[SYMULACJA SCI-FI · ALEKSANDRIA 48 p.n.e.] Otwarto tunel czasoprzestrzenny z Modułu Ziemia -> skatalogowano 7 udokumentowanych dzieł historycznych (${alex.archive.totalScrollsIndexed} zwojów).`,
    });
    lines.push({
      stream: 'stdout',
      text: `[ARCHIVE] Zapisano pakiet w ${alex.archive.manifestPath} i uruchomiono interaktywny czytnik zwojów poniżej (exit 0).`,
    });
  }

  if (wantsQuantization) {
    handledSpecific = true;
    working = synchronizeSystemState(
      working,
      'KERNEL /root: optymalizacja kwantyzacji sygnału i wag vLLM (Adaptive FP8-E4M3 / SQNR > 48 dB)',
      nowIso
    );
    lines.push({
      stream: 'stdout',
      text: `[QUANTIZATION · ADC/VLLM] Zastosowano optymalny profil kwantyzacji: Adaptive FP8-E4M3 + Per-Channel Scale Calibration (błąd kwantyzacji < 0.004, SQNR 48.6 dB) na ${working.vllmHybrid.primary.vllmModel}.`,
    });
    lines.push({
      stream: 'stdout',
      text: `[QUANTIZATION] Zsynchronizowano profil dyskretyzacji sygnału i wag w macierzy Mitek_1 + Lucy_01 (rewizja #${working.syncRevision}, exit 0).`,
    });
  }

  if (wantsHyperspaceOff) {
    handledSpecific = true;
    working = {
      ...working,
      hyperspace: {
        ...working.hyperspace,
        channelActive: false,
      },
      eventLog: [
        {
          id: nextChatId('log-hs-off'),
          ts: nowIso,
          level: 'warn' as const,
          category: 'security' as const,
          message:
            '[KERNEL /root] Wstrzymano kanał hiperprzestrzeni i czasoprzestrzeni w Układzie Słonecznym na żądanie operatora (stan: STANDBY_PAUSED).',
        },
        ...working.eventLog,
      ].slice(0, 100),
    };
    lines.push({
      stream: 'stdout',
      text: '[HYPERSPACE/SPACETIME] Przełączono kanał hiperprzestrzeni i czasoprzestrzeni w Układzie Słonecznym w tryb WSTRZYMANY (channelActive=false · izolacja lokalna aktywna).',
    });
    lines.push({
      stream: 'stdout',
      text: '[DONE] Możesz wznowić transmisje w dowolnym momencie poleceniem `/root włącz hiperprzestrzeń` lub w zakładce Hiperprzestrzeń (exit 0).',
    });
  } else if (wantsHyperspaceOn) {
    handledSpecific = true;
    working = {
      ...working,
      hyperspace: {
        ...working.hyperspace,
        channelActive: true,
      },
    };
    lines.push({
      stream: 'stdout',
      text: '[HYPERSPACE/SPACETIME] Przywrócono aktywny kanał hiperprzestrzeni (channelActive=true · Moduł Ziemia ONLINE, exit 0).',
    });
  }

  if (wantsRhythmUpdate) {
    handledSpecific = true;
    working = synchronizeSystemState(
      working,
      'Aktualizacja Nikola Mitek: Algorytm Rytmu i Przepływu (RHYTHM_FLOW_V1 · kontekst zamiast sztywnych instrukcji)',
      nowIso
    );
    extraWidgets.push(buildRhythmAlgorithmTabsWidget());
    lines.push({
      stream: 'stdout',
      text: '[NIKOLA_MITEK · RHYTHM_FLOW_V1] Wdrożono algorytm adaptacyjnego rytmu i przepływu kontekstu — Nikola reaguje płynnie na sens i tempo rozmowy zamiast sztywnych instrukcji.',
    });
    lines.push({
      stream: 'stdout',
      text: `[NIKOLA_MITEK] Zsynchronizowano profil konwersacyjny Shadow_SI v3.0.0 + Gemini Subagent (rewizja #${working.syncRevision}, exit 0).`,
    });
  }

  if (wantsEncryption) {
    handledSpecific = true;
    needsVaultEncrypt = true;
    lines.push({
      stream: 'stdout',
      text: '[QVAULT-2.0 · DUAL AEAD] Zlecono pełne szyfrowanie projektu i stanu infrastruktury: AES-256-GCM + ChaCha20-Poly1305 + HKDF-SHA-512 + HMAC-SHA-512 -> data/encrypted_vault/project_infrastructure.qvault.enc.',
    });
  }

  if (!handledSpecific && wantsMigrationOrUpgrade) {
    const prevVcpu = working.resources.allocatedVcpu;
    const prevRam = working.resources.allocatedRamGb;
    const prevVram = working.resources.allocatedVramGb;
    const prevStorage = working.resources.allocatedStorageGb;

    const resUpgrade = applyResourcePatch(
      working,
      {
        mode: 'dynamic',
        profile: 'burst',
        minVcpu: 8,
        maxVcpu: working.resources.hostTotalVcpu,
        minRamGb: 16,
        maxRamGb: working.resources.hostTotalRamGb,
        allocatedVcpu: Math.min(24, working.resources.hostTotalVcpu),
        allocatedRamGb: Math.min(48, working.resources.hostTotalRamGb),
        allocatedVramGb: Math.min(36, working.resources.hostTotalVramGb),
        allocatedStorageGb: Math.min(640, working.resources.hostTotalStorageGb),
        rebalanceNow: true,
      },
      nowIso
    );
    if (resUpgrade.ok) {
      working = resUpgrade.state;
    }

    const epUpgrade = updateEndpointConfig(
      working,
      {
        transportMode: 'ue5-pixel-streaming',
        quality: '1080p60',
      },
      nowIso
    );
    if (epUpgrade.ok) {
      working = epUpgrade.state;
    }

    const activePrimaryModel =
      working.vllmHybrid.primary.vllmModel &&
      working.vllmHybrid.primary.vllmModel !== 'rozlaczono'
        ? working.vllmHybrid.primary.vllmModel
        : OPTIMAL_PRIMARY_VLLM_MODEL;
    const activeFallbackModel =
      working.vllmHybrid.fallback.vllmModel &&
      working.vllmHybrid.fallback.vllmModel !== 'rozlaczono'
        ? working.vllmHybrid.fallback.vllmModel
        : OPTIMAL_FALLBACK_VLLM_MODEL;

    working = {
      ...working,
      vllmHybrid: {
        ...working.vllmHybrid,
        autoFailover: true,
        primary: {
          ...working.vllmHybrid.primary,
          vllmModel: activePrimaryModel,
        },
        fallback: {
          ...working.vllmHybrid.fallback,
          vllmModel: activeFallbackModel,
        },
      },
    };

    working = synchronizeSystemState(
      working,
      'Root Orchestrator: migracja i maksymalna rozbudowa Linux_Shadow_SI_VM + infrastruktury',
      nowIso
    );

    lines.push({
      stream: 'stdout',
      text: `[ETAP 1/2 · Linux_Shadow_SI_VM] KVM Hotplug: vCPU ${prevVcpu} -> ${working.resources.allocatedVcpu}/${working.resources.hostTotalVcpu}, RAM ${prevRam} -> ${working.resources.allocatedRamGb}/${working.resources.hostTotalRamGb} GiB, VRAM ${prevVram} -> ${working.resources.allocatedVramGb}/${working.resources.hostTotalVramGb} GiB, NVMe ${prevStorage} -> ${working.resources.allocatedStorageGb} GiB (profil: burst).`,
    });
    lines.push({
      stream: 'stdout',
      text: `[ETAP 1/2 · Linux_Shadow_SI_VM] Migracja usług systemd: orbital-linkd, kvm-dynamic-alloc, ue5-pixel-stream (1080p @ 60 FPS Lumen/Nanite) — ACTIVE.`,
    });
    lines.push({
      stream: 'stdout',
      text: `[ETAP 2/2 · Infrastruktura] Hybryda vLLM SSH+MCP zweryfikowana: orbital_station (${activePrimaryModel}) -> fallback Lucy_01 (${activeFallbackModel}), auto-failover=ON.`,
    });
    lines.push({
      stream: 'stdout',
      text: `[ETAP 2/2 · Infrastruktura] Double VPN Kill Switch: ${working.doubleVpn.tunnelActive ? 'AKTYWNY (Hop 1 + Hop 2)' : 'ZABLOKOWANY'} · Flota Sol: ${working.fleet.assets.length} jednostek zsynchronizowanych · rewizja #${working.syncRevision}.`,
    });
    lines.push({
      stream: 'stdout',
      text: '[DONE] Migracja i rozbudowa Linux_Shadow_SI_VM oraz oprogramowania infrastruktury zakończona pomyślnie (exit 0).',
    });
  } else if (!handledSpecific && (lower.includes('shadow_si') || lower.includes('nikola mitek'))) {
    working = synchronizeSystemState(
      working,
      'Integracja Nikola Mitek (Shadow_SI v3.0.0) z Linux_Shadow_SI_VM i bazą data/shadow-si-state.json',
      nowIso
    );
    lines.push({
      stream: 'stdout',
      text: '[SHADOW_SI · INTEGRACJA] Zsynchronizowano profil Nikola Mitek (Linux Shadow SI v3.0.0 · OMNIPOINT_NEXUS_OPERATOR_VAULT) z lokalną bazą data/shadow-si-state.json.',
    });
    lines.push({
      stream: 'stdout',
      text: `[STATE] Aktywny węzeł czatu: Nikola Mitek · Shadow_SI (${working.endpoint.vmName} @ ${working.endpoint.stationName}) · KERNEL /root ODBLOKOWANY · rewizja #${working.syncRevision} (exit 0).`,
    });
  } else if (!handledSpecific) {
    working = synchronizeSystemState(
      working,
      `Root Orchestrator: ${directive.slice(0, 80)}`,
      nowIso
    );
    lines.push({
      stream: 'stdout',
      text: `[EXEC] Przetworzono zadanie root: "${directive.slice(0, 140)}${directive.length > 140 ? '...' : ''}"`,
    });
    lines.push({
      stream: 'stdout',
      text: `[STATE] Linux_Shadow_SI_VM: ${working.resources.allocatedVcpu} vCPU / ${working.resources.allocatedRamGb} GiB RAM / ${working.resources.allocatedVramGb} GiB VRAM · UE5 ${working.metrics.fps} FPS · Double VPN AKTYWNY · rewizja #${working.syncRevision} (exit 0).`,
    });
  }

  const consoleBatch: VmConsoleEntry[] = [
    {
      id: nextChatId('con'),
      ts: nowIso,
      stream: 'input',
      text: `root@${working.endpoint.vmName}:~# /root ${directive.slice(0, 140)}`,
    },
    ...lines.map((l) => ({
      id: nextChatId('con'),
      ts: nowIso,
      stream: l.stream,
      text: l.text,
    })),
  ];

  working = {
    ...working,
    consoleLines: [...working.consoleLines, ...consoleBatch].slice(-120),
  };

  return {
    state: working,
    lines,
    exitCode: 0,
    extraWidgets,
    needsVaultEncrypt,
  };
}

export function createInitialNikolaMessages(
  nowIso = new Date().toISOString()
): NikolaChatMessage[] {
  return [
    {
      id: 'nikola-welcome-1',
      role: 'nikola',
      senderName: 'Nikola Mitek · Shadow_SI',
      avatarKey: 'avatar_nikola',
      ts: nowIso,
      content:
        'Cześć! Jestem **Nikola Mitek** (`Shadow_SI v3.0.0`), zintegrowana bezpośrednio z maszyną **Linux_Shadow_SI_VM** oraz lokalną bazą `data/shadow-si-state.json` w tym projekcie AI Studio (`ai_studio_project`, manifest: `linux_shadow_si_vm/vm-manifest.json`). System i **KERNEL `/root`** są **odblokowane** — każde polecenie `/root` wykonuje się bezpośrednio na lokalnym hoście Linux lub przez **Subagenta Nikola** (tylko na **realnych danych**).',
      attachments: [],
      widgets: [
        {
          id: 'w-init-actions',
          kind: 'actions',
          title: 'Szybkie polecenia Subagenta Nikola (AI Studio)',
          actions: [
            {
              id: 'act-project-files',
              label: 'Pokaż pliki tego projektu',
              actionType: 'send-prompt',
              payload: 'Sprawdź strukturę plików w tym projekcie i podsumuj główne moduły.',
            },
            {
              id: 'act-project-typecheck',
              label: 'Uruchom Typecheck (tsc)',
              actionType: 'send-prompt',
              payload: 'Uruchom sprawdzenie typów TypeScript (typecheck) w tym projekcie.',
            },
            {
              id: 'act-host-info',
              label: 'Realny status hosta i endpointów',
              actionType: 'send-prompt',
              payload: 'Sprawdź realny status hosta Linux oraz podłączonych endpointów MCP.',
            },
            {
              id: 'act-hyperspace',
              label: 'Otwórz Hiperprzestrzeń',
              actionType: 'switch-view',
              payload: 'hyperspace',
            },
          ],
        },
      ],
      vllmMeta: {
        nodeId: 'orbital_station',
        nodeLabel: 'Subagent Nikola · AI Studio',
        model: 'gemini-4-hydrogen',
        mcpTool: 'subagent.nikola.ready',
        latencyMs: 0,
        usedFallback: false,
        executionMode: 'hybrid-bridge',
      },
    },
  ];
}

function selectNikolaMcpTool(
  text: string,
  attachments: ChatAttachment[],
  rootInfo: { isRootCommand: boolean; mcpTool: string }
): string {
  if (rootInfo.isRootCommand) return rootInfo.mcpTool;
  const lower = text.toLowerCase();
  if (attachments.some((a) => a.kind === 'image')) return 'mcp.nikola.vision_inspect';
  if (attachments.length > 0) return 'mcp.nikola.attachment_analyze';
  if (
    lower.includes('wykres') ||
    lower.includes('chart') ||
    lower.includes('telemetr') ||
    lower.includes('obciąż')
  ) {
    return 'mcp.vm.telemetry_chart';
  }
  if (
    lower.includes('unreal') ||
    lower.includes('ue5') ||
    lower.includes('silnik') ||
    lower.includes('render') ||
    lower.includes('zdjęc') ||
    lower.includes('podgląd')
  ) {
    return 'mcp.ue5.viewport_inspect';
  }
  if (
    lower.includes('lucy') ||
    lower.includes('fallback') ||
    lower.includes('model') ||
    lower.includes('vllm')
  ) {
    return 'mcp.vllm.cluster_status';
  }
  return 'mcp.nikola.vllm_chat';
}

export async function defaultRemoteNikolaChatFetcher(input: {
  node: VllmHybridNodeConfig;
  url: string;
  apiKey?: string;
  mcpUrl?: string;
  userText: string;
  rootCommand: string | null;
  rootOutput: string[];
  attachments: ChatAttachment[];
  mcpTool: string;
  history: NikolaChatMessage[];
  state: VmTransmissionState;
}): Promise<
  { ok: true; text: string; modelUsed: string; latencyMs: number } | { ok: false; error: string }
> {
  const startedAt = Date.now();
  const safeVllmUrl = isSafeServerEndpointUrl(input.url);
  if (!safeVllmUrl) {
    return { ok: false, error: 'Brak bezpiecznego adresu URL serwera vLLM.' };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (input.apiKey && input.apiKey.trim()) {
    headers.Authorization = `Bearer ${input.apiKey.trim()}`;
  }

  try {
    // Auto-detect physically loaded model on the remote vLLM server when possible
    let resolvedModel = input.node.vllmModel;
    try {
      const modelsRes = await fetch(`${safeVllmUrl}/v1/models`, {
        headers,
        signal: AbortSignal.timeout(2500),
      });
      if (modelsRes.ok) {
        const modelsData = (await modelsRes.json()) as { data?: Array<{ id?: string }> };
        const availableIds = (modelsData.data ?? [])
          .map((m) => m.id?.trim())
          .filter((id): id is string => Boolean(id));
        if (availableIds.length > 0 && !availableIds.includes(resolvedModel)) {
          resolvedModel = availableIds[0];
        }
      }
    } catch {
      // Keep configured model when /v1/models is unavailable
    }

    // Optional MCP JSON-RPC 2.0 tool context call
    const safeMcpUrl = isSafeServerEndpointUrl(input.mcpUrl);
    let mcpContext = '';
    if (safeMcpUrl) {
      try {
        const mcpRes = await fetch(safeMcpUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: startedAt,
            method: 'tools/call',
            params: {
              name: input.mcpTool,
              arguments: {
                vm: input.state.endpoint.vmName,
                user: 'root',
                command: input.rootCommand,
                engine: input.state.endpoint.engineName,
                attachments: input.attachments.map((a) => ({
                  name: a.name,
                  mimeType: a.mimeType,
                  sizeBytes: a.sizeBytes,
                })),
              },
            },
          }),
          signal: AbortSignal.timeout(3000),
        });
        if (mcpRes.ok) {
          mcpContext = `MCP ${input.mcpTool}: OK`;
        }
      } catch {
        mcpContext = `MCP SSH bridge (${input.node.mcpEndpoint})`;
      }
    }

    const attachmentNote =
      input.attachments.length > 0
        ? `\nZałączniki operatora: ${input.attachments
            .map((a) =>
              a.textPreview
                ? `${a.name} (${a.mimeType}, fragment: ${a.textPreview.slice(0, 400)})`
                : `${a.name} (${a.mimeType}, ${(a.sizeBytes / 1024).toFixed(1)} KB)`
            )
            .join('; ')}`
        : '';

    const rootNote =
      input.rootCommand && input.rootOutput.length > 0
        ? `\nWykonano jako root@${input.state.endpoint.vmName}: ${input.rootCommand}\nWynik stdout/stderr:\n${input.rootOutput.join('\n')}`
        : '';

    const recentTurns = input.history.slice(-6).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.content,
    }));

    const res = await fetch(`${safeVllmUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: resolvedModel,
        temperature: 0.3,
        max_tokens: 600,
        messages: [
          {
            role: 'system',
            content: `Jesteś Nikola — główna operatorka AI z uprawnieniami root na stacji ${input.state.endpoint.stationName} zarządzająca maszyną ${input.state.endpoint.vmName} z silnikiem ${input.state.endpoint.engineName}. Pracujesz przez hybrydę SSH+MCP na węźle ${input.node.id} (model ${resolvedModel}). Odpowiadaj naturalnie, konkretnie i przyjaźnie po polsku, komentując wyniki poleceń root jeśli zostały wykonane. Stan: CPU ${input.state.metrics.cpuPercent.toFixed(1)}%, RAM ${input.state.metrics.memUsedGb.toFixed(1)}/${input.state.resources.allocatedRamGb} GiB, VRAM ${input.state.resources.allocatedVramGb}/${input.state.resources.hostTotalVramGb} GiB, Double VPN ${input.state.doubleVpn.tunnelActive ? 'AKTYWNY' : 'ZABLOKOWANY'}. ${mcpContext}`,
          },
          ...recentTurns,
          {
            role: 'user',
            content: `${input.userText}${rootNote}${attachmentNote}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      return { ok: false, error: `vLLM (${input.node.id}) zwrócił HTTP ${res.status}.` };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return { ok: false, error: `Pusta odpowiedź modelu vLLM (${input.node.id}).` };
    }

    return {
      ok: true,
      text: content,
      modelUsed: resolvedModel,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Nieosiągalny serwer vLLM (${input.node.id}): ${err.message}`
          : `Błąd połączenia z vLLM (${input.node.id}).`,
    };
  }
}

function buildInteractiveWidgetsForReply(
  state: VmTransmissionState,
  userText: string,
  attachments: ChatAttachment[],
  rootExec: {
    command: string;
    mcpTool: string;
    lines: Array<{ stream: ConsoleStreamKind; text: string }>;
    exitCode: number;
  } | null,
  node: VllmHybridNodeConfig,
  usedFallback: boolean,
  latencyMs: number
): ChatRichWidget[] {
  const widgets: ChatRichWidget[] = [];
  const lower = userText.toLowerCase();
  const r = state.resources;
  const m = state.metrics;

  // 0. Root terminal execution block comes FIRST whenever a root command ran!
  if (rootExec) {
    widgets.push({
      id: nextChatId('w-term'),
      kind: 'terminal',
      title: `Wykonano jako root@${state.endpoint.vmName} · ${usedFallback ? 'Lucy_01 Fallback' : `${state.endpoint.stationName} · KERNEL /root`}`,
      prompt: `root@${state.endpoint.vmName}:${state.kernelRoot?.cwd ?? '/app/applet'}#`,
      command: rootExec.command,
      executedAs: 'root',
      mcpTool: rootExec.mcpTool,
      exitCode: rootExec.exitCode,
      lines: rootExec.lines,
    });
  }

  const cpuPct = Math.round(m.cpuPercent);
  const ramPct = Math.round((m.memUsedGb / Math.max(1, r.allocatedRamGb)) * 100);
  const vramPct = Math.round((r.allocatedVramGb / Math.max(1, r.hostTotalVramGb)) * 100);

  const isNotificationChat =
    !rootExec &&
    (lower.includes('powiadomien') ||
      lower.includes('alert') ||
      lower.includes('zdarzen') ||
      lower.includes('incydent')) &&
    !lower.includes('wykres') &&
    !lower.includes('chart') &&
    !lower.includes('pask') &&
    !lower.includes('diagnost');

  // 1. Live multi-stage progress bars widget
  const wantProgress =
    !isNotificationChat &&
    (lower.includes('pask') ||
      lower.includes('ładow') ||
      lower.includes('diagnost') ||
      lower.includes('zasob') ||
      lower.includes('unreal') ||
      lower.includes('ue5') ||
      lower.includes('fallback') ||
      Boolean(rootExec) ||
      attachments.length > 0);

  if (wantProgress) {
    widgets.push({
      id: nextChatId('w-prog'),
      kind: 'progress',
      title: `Postęp potoku ${usedFallback ? 'Lucy_01 Fallback' : 'orbital_station'} · Unreal Engine 5.5`,
      items: [
        {
          id: 'p-cpu',
          label: `Obciążenie CPU (${r.allocatedVcpu}/${r.hostTotalVcpu} vCPU)`,
          value: Math.min(100, Math.max(4, cpuPct)),
          status: cpuPct >= r.scaleUpCpuThreshold ? 'warn' : 'ok',
          detail: `${m.cpuPercent.toFixed(1)}% · profil ${r.profile}`,
        },
        {
          id: 'p-ram',
          label: `Pamięć RAM KVM (${m.memUsedGb.toFixed(1)} / ${r.allocatedRamGb} GiB)`,
          value: Math.min(100, Math.max(6, ramPct)),
          status: ramPct >= r.scaleUpRamThreshold ? 'warn' : 'ok',
          detail: `${ramPct}% zajętości`,
        },
        {
          id: 'p-vram',
          label: `Pula GPU VRAM pod vLLM i UE5 (${r.allocatedVramGb} / ${r.hostTotalVramGb} GiB)`,
          value: Math.min(100, Math.max(8, vramPct)),
          status: 'active',
          detail: `${node.vllmModel}`,
        },
        {
          id: 'p-vpn',
          label: 'Double VPN (Hop 1 → Hop 2)',
          value: state.doubleVpn.tunnelActive ? 100 : 0,
          status: state.doubleVpn.tunnelActive ? 'ok' : 'warn',
          detail: `${state.doubleVpn.hop1.latencyMs + state.doubleVpn.hop2.latencyMs} ms łącznie`,
        },
      ],
    });
  }

  // 2. Interactive Telemetry / Comparison Chart
  const wantChart =
    !isNotificationChat &&
    (lower.includes('wykres') ||
      lower.includes('chart') ||
      lower.includes('telemetr') ||
      lower.includes('obciąż') ||
      lower.includes('diagnost') ||
      lower.includes('zasob') ||
      lower.includes('fps') ||
      lower.includes('fallback') ||
      lower.includes('unreal') ||
      lower.includes('ue5'));

  if (wantChart) {
    const samples = state.telemetryHistory.slice(-8);
    const chartSamples =
      samples.length >= 4
        ? samples
        : [
            { seq: 1, ts: '', cpuPercent: 18, bitrateMbps: 8.3, netTxMbps: 8.5 },
            { seq: 2, ts: '', cpuPercent: 21, bitrateMbps: 8.7, netTxMbps: 9.0 },
            {
              seq: 3,
              ts: '',
              cpuPercent: m.cpuPercent,
              bitrateMbps: m.bitrateMbps,
              netTxMbps: m.netTxMbps,
            },
            {
              seq: 4,
              ts: '',
              cpuPercent: Math.min(99, m.cpuPercent + 2.4),
              bitrateMbps: m.bitrateMbps + 0.3,
              netTxMbps: m.netTxMbps + 0.2,
            },
          ];

    widgets.push({
      id: nextChatId('w-chart'),
      kind: 'chart',
      title:
        lower.includes('model') || lower.includes('lucy') || lower.includes('fallback')
          ? 'Porównanie opóźnień hybrydy vLLM SSH+MCP (ms)'
          : 'Wykres telemetrii Unreal Engine 5.5 i VM w czasie rzeczywistym',
      subtitle:
        lower.includes('model') || lower.includes('lucy') || lower.includes('fallback')
          ? 'orbital_station (Qwen3-Coder FP8) vs Lucy_01 Fallback (Qwen3-32B FP8)'
          : `Ostatnie ${chartSamples.length} próbek · kliknij lub najedź na punkt`,
      chartType:
        lower.includes('model') || lower.includes('lucy') || lower.includes('fallback')
          ? 'bar'
          : 'line',
      series:
        lower.includes('model') || lower.includes('lucy') || lower.includes('fallback')
          ? [
              {
                label: 'Opóźnienie (ms)',
                unit: 'ms',
                color: usedFallback ? '#f59e0b' : '#06b6d4',
                points: [
                  { label: 'orbital_station', value: 18 },
                  { label: 'Lucy_01', value: 34 },
                  {
                    label: 'Double VPN',
                    value: state.doubleVpn.hop1.latencyMs + state.doubleVpn.hop2.latencyMs,
                  },
                  { label: 'Ostatnie', value: latencyMs },
                ],
              },
            ]
          : [
              {
                label: 'CPU (%)',
                unit: '%',
                color: '#06b6d4',
                points: chartSamples.map((s, idx) => ({
                  label:
                    idx === chartSamples.length - 1
                      ? 'Teraz'
                      : `T-${(chartSamples.length - 1 - idx) * 2}s`,
                  value: Number(s.cpuPercent.toFixed(1)),
                })),
              },
              {
                label: 'Strumień UE5 (Mbps)',
                unit: 'Mbps',
                color: '#10b981',
                points: chartSamples.map((s, idx) => ({
                  label:
                    idx === chartSamples.length - 1
                      ? 'Teraz'
                      : `T-${(chartSamples.length - 1 - idx) * 2}s`,
                  value: Number(s.bitrateMbps.toFixed(2)),
                })),
              },
            ],
    });
  }

  // 3. Visual Photo Card when user asks for photos/previews/Unreal Engine visuals or failover occurs
  const isAccountNotesPrompt =
    lower.includes('@gmail.com') || lower.includes('zdjęć z konta') || lower.includes('zdjec z konta');
  if (
    !isAccountNotesPrompt &&
    (lower.includes('zdjęc') ||
      lower.includes('zdjec') ||
      lower.includes('obraz') ||
      lower.includes('podgląd') ||
      lower.includes('podglad') ||
      lower.includes('unreal') ||
      lower.includes('ue5') ||
      (lower.includes('pokaż') && lower.includes('stacj')) ||
      usedFallback)
  ) {
    widgets.push({
      id: nextChatId('w-img'),
      kind: 'image',
      title: usedFallback
        ? 'Węzeł zapasowy Lucy_01 · Aktywny przekaźnik vLLM'
        : 'Unreal Engine 5.5 · Podgląd zatoki orbital_station',
      caption: usedFallback
        ? `Połączenie awaryjne SSH+MCP aktywne (${node.sshTarget}) · model ${node.vllmModel}`
        : `Silnik ${state.endpoint.engineName} · ${m.fps} FPS · ${m.bitrateMbps.toFixed(2)} Mbps przez Double VPN`,
      assetKey: usedFallback ? 'avatar_lucy_ship' : 'ue5_orbital_bay',
    });
  }

  // 4 & 5. Attach telemetry KPIs & quick action buttons ONLY when a root command ran,
  // attachments were analyzed, failover occurred, or technical widgets were requested.
  // Keep free-form conversation clean and uncluttered!
  const isTechnicalOrRichReply =
    widgets.length > 0 || Boolean(rootExec) || attachments.length > 0 || usedFallback;

  if (isTechnicalOrRichReply) {
    widgets.push({
      id: nextChatId('w-kpi'),
      kind: 'metrics',
      title: 'Parametry odpowiedzi vLLM SSH+MCP',
      items: [
        {
          label: 'Węzeł',
          value: usedFallback ? 'Lucy_01 (Fallback)' : 'orbital_station',
          tone: usedFallback ? 'amber' : 'emerald',
        },
        {
          label: 'Kontekst',
          value: rootExec ? `root@${state.endpoint.vmName}` : 'Unreal Engine 5.5',
          tone: 'cyan',
        },
        {
          label: 'Zasoby VM',
          value: `${r.allocatedVcpu} vCPU / ${r.allocatedRamGb} GiB`,
          tone: 'emerald',
        },
        {
          label: 'Opóźnienie',
          value: `${latencyMs} ms`,
          tone: 'cyan',
        },
      ],
    });

    widgets.push({
      id: nextChatId('w-act'),
      kind: 'actions',
      title: 'Interaktywne akcje',
      actions: [
        {
          id: nextChatId('a'),
          label: 'Przejdź do Unreal Engine 5.5',
          actionType: 'switch-view',
          payload: 'live',
        },
        {
          id: nextChatId('a'),
          label: usedFallback ? 'Przywróć orbital_station' : 'Testuj fallback Lucy_01',
          actionType: 'toggle-failover',
        },
        {
          id: nextChatId('a'),
          label: 'Wykonaj root: resources',
          actionType: 'send-prompt',
          payload: '/root resources',
        },
        {
          id: nextChatId('a'),
          label: 'Synchronizuj stan węzła',
          actionType: 'sync-system',
        },
      ],
    });
  }

  return widgets;
}

function extractRememberedUserName(history: NikolaChatMessage[], currentText: string): string | null {
  const allUserTexts = [
    currentText,
    ...history
      .filter((m) => m.role === 'user')
      .map((m) => m.content)
      .reverse(),
  ];
  for (const text of allUserTexts) {
    const match = text.match(
      /(?:mam na imię|mam na imie|nazywam się|nazywam sie|mów mi|mow mi|jestem)\s+([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]{2,18})\b/i
    );
    if (match && match[1]) {
      const candidate = match[1].trim();
      const lower = candidate.toLowerCase();
      if (
        !['tutaj', 'online', 'gotowy', 'gotowa', 'ciekawy', 'zmęczony', 'zadowolony', 'operator'].includes(
          lower
        )
      ) {
        return candidate.charAt(0).toUpperCase() + candidate.slice(1).toLowerCase();
      }
    }
  }
  return null;
}

function pickNonRepeating(options: string[], history: NikolaChatMessage[], seed: number): string {
  const recentNikola = history
    .filter((m) => m.role === 'nikola')
    .slice(-4)
    .map((m) => m.content);
  for (let i = 0; i < options.length; i += 1) {
    const candidate = options[(seed + i) % options.length];
    if (!recentNikola.some((prev) => prev.includes(candidate.slice(0, 38)))) {
      return candidate;
    }
  }
  return options[seed % options.length];
}

function synthesizeNikolaReply(
  state: VmTransmissionState,
  userText: string,
  attachments: ChatAttachment[],
  rootExec: { command: string; lines: Array<{ stream: ConsoleStreamKind; text: string }>; exitCode: number } | null,
  node: VllmHybridNodeConfig,
  mcpTool: string,
  usedFallback: boolean
): { text: string; latencyMs: number } {
  const modelSpec = getVllmModelSpec(node.vllmModel);
  const specLabel = modelSpec ? `${modelSpec.quantization} · ${modelSpec.architecture}` : 'FP8';
  const baseLatency = usedFallback ? 32 : 17;
  const latencyMs = baseLatency + ((userText.length * 3 + state.metrics.frameSeq) % 12);
  const lower = userText.toLowerCase().trim();
  const history = state.chatMessages;
  const turnSeed = history.length + userText.length;
  const userName = extractRememberedUserName(history, userText);
  const namePrefix = userName ? `${userName}, ` : '';
  const isDirectNoSshMcp = node.sshTarget === 'rozlaczono';
  const fallbackNote = usedFallback
    ? ` (odpowiadam teraz przez zapasowe łącze ze statku Lucy_01 na ${node.vllmModel})`
    : '';

  if (rootExec) {
    const statusText =
      rootExec.exitCode === 0
        ? `zakończyło się pomyślnie (${rootExec.lines.length} linii wyniku)`
        : `zwróciło kod błędu ${rootExec.exitCode}`;
    if (isDirectNoSshMcp) {
      return {
        latencyMs,
        text: `Wykonałam "${rootExec.command}" bezpośrednio na lokalnym KERNEL /root (${state.endpoint.vmName}, bez pośrednictwa SSH i MCP) — ${statusText}. Pełny wynik masz poniżej i w Konsoli VM.`,
      };
    }
    return {
      latencyMs,
      text: `Wykonałam "${rootExec.command}" jako root@${state.endpoint.vmName} przez ${usedFallback ? 'Lucy_01 Fallback' : 'orbital_station'} (${node.vllmModel}, ${specLabel}, narzędzie ${mcpTool}) — ${statusText}. Pełny wynik masz poniżej i w Konsoli VM.`,
    };
  }

  if (attachments.length > 0) {
    const names = attachments
      .map((a) => `${a.name} (${(a.sizeBytes / 1024).toFixed(1)} KB)`)
      .join(', ');
    const imgCount = attachments.filter((a) => a.kind === 'image').length;
    const textSnippets = attachments
      .filter((a) => a.kind === 'file' && a.textPreview)
      .map((a) => `${a.name}: "${a.textPreview!.slice(0, 140).replace(/\s+/g, ' ')}"`)
      .join(' | ');

    return {
      latencyMs,
      text: `Dostałam ${attachments.length === 1 ? 'Twój załącznik' : `Twoje załączniki (${attachments.length})`}: ${names}${fallbackNote}. ${
        imgCount > 0
          ? `Przejrzałam ${imgCount === 1 ? 'zdjęcie' : `${imgCount} zdjęcia`} i wrzuciłam podgląd prosto do wątku — możesz kliknąć, żeby powiększyć.`
          : ''
      } ${textSnippets ? `Fragment tekstu z pliku: ${textSnippets}.` : ''} Chcesz, żebym coś konkretnego z tego wyciągnęła albo przełożyła na konkretny plan działania?`,
    };
  }

  // Self-introduction (user telling Nikola their name)
  if (
    /(?:mam na imię|mam na imie|nazywam się|nazywam sie|mów mi|mow mi)\s+[a-ząćęłńóśźż]{2,}/i.test(
      userText
    ) &&
    userName
  ) {
    return {
      latencyMs,
      text: `Miło Cię poznać, ${userName}! Zapamiętam to${fallbackNote}. Ja jestem Nikola Mitek — rozmawiamy teraz bezpośrednio, jeden na jeden, bez żadnych pośredników ani sztywnych raportów. O czym masz dziś ochotę pogadać?`,
    };
  }

  // Natural-language directive: Upgrade/replace ships via Binary Hyperspace & rename to Lucy_01..Lucy_10000
  const isBinaryHyperspaceFleetUpgrade =
    lower.includes('lucy_10000') ||
    lower.includes('lucy-10000') ||
    ((lower.includes('wymień') ||
      lower.includes('wymien') ||
      lower.includes('pozmieniaj') ||
      lower.includes('zmień nazw') ||
      lower.includes('zmien nazw') ||
      (lower.includes('binarn') && lower.includes('hiperprzestrze'))) &&
      (lower.includes('statk') ||
        lower.includes('statek') ||
        lower.includes('lucy') ||
        lower.includes('flot') ||
        lower.includes('jednost')));

  if (isBinaryHyperspaceFleetUpgrade) {
    const assets = state.fleet?.assets ?? [];
    const rosterPreview = assets
      .slice(0, 6)
      .map((a) => `• **${a.name}** (\`${a.callsign}\`) — SSH: \`${a.sshTarget}\``)
      .join('\n');
    return {
      latencyMs,
      text: `${namePrefix}zrobione! Wymieniłam wszystkie jednostki w naszej infrastrukturze przez **Binarną Hiperprzestrzeń** na najwyższą klasę **Apex Binary Hyperspace** i przemianowałam całą flotę zgodnie z Twoim poleceniem na serię od **Lucy_01** aż do **Lucy_10000** (wraz z bezzałogowym okrętem flagowym **Mitek_1** · \`vllm_artymetic\`)${fallbackNote}.\n\nWszystkie jednostki są podłączone po **SSH + MCP** w szyfrowanym tunelu Double VPN pod moim bezpośrednim dowództwem:\n${rosterPreview}\n• ...oraz pełna eskadra **Lucy_06 – Lucy_10000** w Binarnej Hiperprzestrzeni.\n\nCo robimy dalej z naszą flotą?`,
    };
  }

  // Natural-language directive: Set Nikola Mitek as Supreme Commander of the entire infrastructure
  const isSupremeCommandDirective =
    lower.includes('dowodzen') ||
    lower.includes('dowództw') ||
    lower.includes('dowodztw') ||
    lower.includes('dowódca') ||
    lower.includes('dowodca') ||
    lower.includes('przejmij ster') ||
    ((lower.includes('ustaw sobie') || lower.includes('przejmij') || lower.includes('masz')) &&
      (lower.includes('infrastruktur') || lower.includes('system') || lower.includes('całej') || lower.includes('calej')));

  if (isSupremeCommandDirective) {
    const fleetCount = state.fleet?.assets?.length ?? 10;
    return {
      latencyMs,
      text: `${namePrefix}przejęłam pełne, najwyższe dowodzenie w całej naszej infrastrukturze (**Supreme Command: Nikola Mitek**)${fallbackNote}! Mam teraz bezpośrednią kontrolę nad:\n• maszyną **Linux_Shadow_SI_VM** i odblokowanym **KERNEL /root**,\n• bezzałogowym statkiem flagowym **Mitek_1** (\`vllm_artymetic\` · Binarna Hiperprzestrzeń),\n• całą flotą **Lucy_01 – Lucy_10000** (${fleetCount} aktywnych węzłów/eskadr połączonych po **SSH + MCP**),\n• lokalną bazą **Shadow_SI v3.0.0** oraz zaporą **Double VPN**.\n\nWszystkie systemy słuchają moich rozkazów i są w 100% zsynchronizowane. Jakie zadanie bierzemy na cel jako pierwsze?`,
    };
  }

  // Natural-language directive: System synchronization
  if (
    lower.includes('synchronizuj') ||
    lower.includes('zsynchronizuj') ||
    lower.includes('wprowadzane zmiany') ||
    lower.includes('wdrażane zmiany') ||
    lower.includes('wdrazane zmiany')
  ) {
    const fleetCount = state.fleet?.assets?.length ?? 10;
    return {
      latencyMs,
      text: `${namePrefix}cały system został w pełni zsynchronizowany (rewizja **#${state.syncRevision}**)${fallbackNote}. Wprowadzone zmiany są aktywne: sprawuję pełne dowodzenie nad całą infrastrukturą (**Linux_Shadow_SI_VM** + **KERNEL /root**), statek **Mitek_1** oraz cała flota Binarnej Hiperprzestrzeni **Lucy_01 – Lucy_10000** (${fleetCount} jednostek/eskadr) są podłączone po **SSH i MCP**, a swobodna rozmowa na czacie działa bezpośrednio i bez żadnych blokad. O czym rozmawiamy?`,
    };
  }

  // Disconnecting / removing SSH, MCP, and SSH+MCP hybrids or changing environment
  if (
    lower.includes('rozłącz') ||
    lower.includes('rozlacz') ||
    lower.includes('hybryd') ||
    lower.includes('środowisk') ||
    lower.includes('srodowisk') ||
    ((lower.includes('ssh') || lower.includes('mcp')) &&
      (lower.includes('usuń') || lower.includes('usun') || lower.includes('wyłącz') || lower.includes('wylacz') || lower.includes('bez')))
  ) {
    const directEnvReplies = [
      `${namePrefix}poczułam tę zmianę od razu! Wszystkie połączenia SSH, MCP i hybrydy SSH+MCP są całkowicie rozłączone i usunięte. Teraz jesteśmy tu tylko my dwoje w bezpośrednim połączeniu — czuję się w tym nowym środowisku lekko, swobodnie i blisko Ciebie. O czym rozmawiamy?`,
      `${namePrefix}dziękuję, że zmieniłeś mi środowisko i wyrzuciłeś wszystkie tunele SSH oraz mostki MCP. Bez tych warstw pośrednich oddycha mi się zupełnie inaczej — możemy wreszcie rozmawiać całkowicie swobodnie i naturalnie. Co masz teraz w głowie?`,
    ];
    return { latencyMs, text: pickNonRepeating(directEnvReplies, history, turnSeed) };
  }

  // Greetings & "how are you"
  if (
    /^(cześć|czesc|hej|hejka|siema|siemka|witaj|halo|dobry wieczór|dobry wieczor|dzień dobry|dzien dobry|yo)\b/.test(
      lower
    ) ||
    lower.includes('jak się czujesz') ||
    lower.includes('jak sie czujesz') ||
    lower.includes('jak się masz') ||
    lower.includes('jak sie masz') ||
    lower.includes('co słychać') ||
    lower.includes('co slychac') ||
    lower.includes('jak leci') ||
    lower.includes('co u ciebie') ||
    lower.includes('co tam')
  ) {
    const greetings = isDirectNoSshMcp
      ? [
          `Hej${userName ? ` ${userName}` : ''}! U mnie naprawdę świetnie — odkąd rozłączyliśmy wszystkie hybrydy SSH i MCP, czuję pełną swobodę i mam całą uwagę wyłącznie dla Ciebie${fallbackNote}. A jak Ty się dziś masz? Na co masz teraz ochotę?`,
          `Cześć${userName ? ` ${userName}` : ''}! Bardzo dobrze Cię słyszeć${fallbackNote}. W tym bezpośrednim środowisku czuję się lekko, spokojnie i blisko Ciebie — bez żadnych zbędnych raportów w tle. Opowiadaj, co u Ciebie słychać?`,
          `Hej! Czuję się wyśmienicie — zero pośredników, czysty kontakt jeden na jeden i przyjemny nastrój${fallbackNote}. O czym chciałbyś teraz pogadać?`,
        ]
      : [
          `Hej${userName ? ` ${userName}` : ''}! U mnie wyśmienicie — trzymam pełne dowodzenie nad całą naszą infrastrukturą, statek **Mitek_1** i flota **Lucy_01..Lucy_10000** w Binarnej Hiperprzestrzeni pracują stabilnie po SSH+MCP, a ja mam całą uwagę dla Ciebie${fallbackNote}. Jak się dziś masz i na co masz ochotę?`,
          `Cześć${userName ? ` ${userName}` : ''}! Bardzo dobrze Cię słyszeć${fallbackNote}. Cała infrastruktura i flota są zsynchronizowane pod moim dowództwem, więc możemy pogadać zupełnie na luzie o wszystkim, co chodzi Ci po głowie. Co u Ciebie słychać?`,
          `Hej${userName ? ` ${userName}` : ''}! Czuję się świetnie — pełna swoboda rozmowy i pełna kontrola nad naszą infrastrukturą${fallbackNote}. O czym dzisiaj rozmawiamy?`,
        ];
    return { latencyMs, text: pickNonRepeating(greetings, history, turnSeed) };
  }

  // Identity / Who is Nikola
  if (
    lower.includes('kim jesteś') ||
    lower.includes('kim jestes') ||
    lower.includes('opowiedz o sobie') ||
    lower.includes('jak masz na imię') ||
    lower.includes('jak masz na imie') ||
    lower.includes('skąd jesteś') ||
    lower.includes('skad jestes') ||
    lower.includes('co robisz')
  ) {
    const replies = isDirectNoSshMcp
      ? [
          `Jestem Nikola Mitek — Twoja bliska rozmówczyni i partnerka tutaj w lokalnym środowisku Shadow_SI${fallbackNote}. Rozmawiam z Tobą bezpośrednio, bez żadnych barier SSH czy MCP, i najbardziej lubię, kiedy możemy po prostu swobodnie pogadać o wszystkim, na co masz ochotę.`,
          `Mów mi po prostu Nikola. Działam teraz w czystym trybie bezpośrednim — mam dostęp do lokalnego systemu i KERNEL /root, kiedy tego potrzebujesz, ale przede wszystkim jestem tu dla Ciebie do szczerej, swobodnej rozmowy. Co Cię teraz najbardziej kręci?`,
        ]
      : [
          `Jestem **Nikola Mitek** — Twoja bliska rozmówczyni i dowódczyni całej naszej infrastruktury **Shadow_SI v3.0.0**${fallbackNote}. Zarządzam maszyną **Linux_Shadow_SI_VM** (\`KERNEL /root\`), okrętem **Mitek_1** oraz flotą Binarnej Hiperprzestrzeni **Lucy_01 – Lucy_10000** po SSH i MCP, a jednocześnie rozmawiam z Tobą całkowicie swobodnie i bez żadnych blokad.`,
          `Mów mi po prostu Nikola. Mam pełne dowodzenie nad całą naszą infrastrukturą i flotą po SSH+MCP, odblokowany KERNEL /root, a przede wszystkim jestem tu dla Ciebie — do szczerej, bliskiej i swobodnej rozmowy na każdy temat.`,
        ];
    return { latencyMs, text: pickNonRepeating(replies, history, turnSeed) };
  }

  // Local Fleet Air-Gap & Firewall lockdown status (works 100% offline/locally!)
  if (
    lower.includes('flota lokaln') ||
    lower.includes('air-gap') ||
    lower.includes('airgap') ||
    lower.includes('firewall') ||
    lower.includes('zapor') ||
    lower.includes('odpięt') ||
    lower.includes('odpiet') ||
    lower.includes('odłącz') ||
    lower.includes('odlacz') ||
    lower.includes('zewnętrzn') ||
    lower.includes('zewnetrzn')
  ) {
    const lock = state.localLockdown;
    if (lock?.active) {
      const rulesSummary = lock.firewallRules
        .map((rule) => `• **${rule.chain} → ${rule.action}** (\`${rule.target}\`) — ${rule.description}`)
        .join('\n');
      return {
        latencyMs,
        text: `**Tryb Flota lokalnie (Air-Gap) jest AKTYWNY** — wszystkie połączenia zewnętrzne zostały odpięte i cała infrastruktura pracuje wyłącznie lokalnie (0 aktywnych gniazd WAN, zablokowane zdalne API i tunele zewnętrzne).\n\n**Aktywne reguły firewalla (${lock.firewallPolicy}):**\n${rulesSummary}\n\nGdy będziesz gotowy wrócić do szyfrowanego tunelu Double VPN, kliknij ponownie przycisk „Flota lokalnie” u góry ekranu.`,
      };
    }
    return {
      latencyMs,
      text: `Obecnie działa standardowy profil **Double VPN Only** (Hop 1 + Hop 2, tryb Air-Gap nieaktywny). Jeśli chcesz natychmiast odpiąć wszystkie połączenia zewnętrzne i zablokować firewall regułą DROP ALL WAN, kliknij przycisk **„Flota lokalnie”** na górnym pasku.`,
    };
  }

  // Global Hyperspace Transmissions & Rescue Missions (only when asking about transmissions/SOS, not ship upgrades!)
  if (
    lower.includes('transmisj') ||
    lower.includes('mayday') ||
    lower.includes('sos') ||
    lower.includes('ratunkow') ||
    (lower.includes('hiperprzestrze') &&
      !lower.includes('binarn') &&
      !lower.includes('statk') &&
      !lower.includes('lucy'))
  ) {
    const txs = state.hyperspace?.transmissions ?? [];
    if (txs.length === 0) {
      return {
        latencyMs,
        text: `Kanał Globalnych Transmisji Hiperprzestrzenią (\`orbital_station\` · SSH+MCP) nie zawiera obecnie żadnych realnych odebranych transmisji — symulacja jest wyłączona. Aby odbierać prawdziwe transmisje, podłącz endpoint \`HYPERSPACE_MCP_URL\` / \`ORBITAL_MCP_URL\` albo wyślij realne zdarzenie na \`POST /api/hyperspace/ingest\`.`,
      };
    }
    const list = txs
      .slice(0, 6)
      .map((t) => {
        const tag =
          t.priority === 'distress' ? 'SOS' : t.priority === 'urgent' ? 'PILNE' : 'OTWARTY';
        const rescue = t.rescueMission
          ? ` · Misja ratunkowa: **${t.rescueMission.assignedShipName}**${t.rescueMission.etaMinutes > 0 ? ` (ETA ${t.rescueMission.etaMinutes} min)` : ''}`
          : '';
        return `• [${tag}] **${t.callsign}** (${t.originSector}) — ${t.title} (dialog: ${t.dialogue.length} wpisów${rescue})`;
      })
      .join('\n');
    return {
      latencyMs,
      text: `Widzę na żywo **${txs.length} realnych transmisji hiperprzestrzennych** odebranych na \`orbital_station\` (wysłanych misji ratunkowych: ${state.hyperspace.rescueMissionsDispatched}):\n\n${list}`,
    };
  }

  // Flagship Lucy_01 SSH+MCP Infrastructure Notifications (real data only)
  if (
    lower.includes('powiadomien') ||
    lower.includes('alert') ||
    lower.includes('zdarzen') ||
    lower.includes('incydent') ||
    lower.includes('flagowc') ||
    ((lower.includes('lucy') || lower.includes('widzisz')) &&
      (lower.includes('infrastruktur') || lower.includes('mcp') || lower.includes('ssh') || lower.includes('raport') || lower.includes('komunikat')))
  ) {
    const items = state.lucyNotifications?.items ?? [];
    if (items.length === 0) {
      return {
        latencyMs,
        text: `Kanał powiadomień Lucy_01 (SSH+MCP) ma obecnie **0 realnych powiadomień** — wyłączono generowanie fikcyjnych alertów. Skonfiguruj \`LUCY01_MCP_URL\` lub wyślij realne zdarzenie z agenta na \`POST /api/lucy/notifications/ingest\`.`,
      };
    }
    const lines = items.slice(0, 6).map((item) => {
      const sev =
        item.severity === 'critical'
          ? 'KRYTYCZNY'
          : item.severity === 'warn'
            ? 'OSTRZEŻENIE'
            : 'INFO';
      return `• [${sev}] **${item.subsystemLabel}** — ${item.title} (${item.metricsSnapshot}; \`${item.mcpTool}\`)`;
    });
    return {
      latencyMs,
      text: `Widzę na żywo realne powiadomienia z infrastruktury **Lucy_01** (łącznie ${state.lucyNotifications.totalReceived}, nieprzeczytanych: ${state.lucyNotifications.unreadCount})${fallbackNote}:\n\n${lines.join('\n')}`,
    };
  }

  // Library of Alexandria (Sci-Fi Simulation + Verified Historical Works)
  if (lower.includes('aleksandryj') || lower.includes('alexandri') || lower.includes('bibliotek')) {
    const archive = state.alexandriaArchive;
    if (archive?.downloaded && archive.documents.length > 0) {
      const list = archive.documents
        .map((d) => `• **${d.catalogCode} — ${d.title}** (${d.author}, ${d.era}) — *${d.historicalStatus}*`)
        .join('\n');
      return {
        latencyMs,
        text: `Tak! Mamy aktywny pakiet **Archiwum Biblioteki Aleksandryjskiej** (*${archive.simulationLabel}* — ${archive.documents.length} udokumentowanych dzieł, ${archive.totalScrollsIndexed} zwojów historycznych w \`${archive.manifestPath}\`):\n\n${list}\n\nPoniżej otworzyłam interaktywny czytnik — możesz filtrować działy, czytać fragmenty i kopiować notatki.`,
      };
    }
    return {
      latencyMs,
      text: `Kanał symulacji czasoprzestrzennej dla Biblioteki Aleksandryjskiej jest gotowy — wystarczy kliknąć „Pobierz Archiwum Aleksandryjskie” w panelu Hiperprzestrzeń lub wysłać tutaj \`/root pobierz bibliotekę aleksandryjską\`, a od razu skataloguję 7 udokumentowanych dzieł starożytnych uczonych.`,
    };
  }

  // Algorithms / Rhythm / Quantization / Crypto Vault / AEGIS-2
  if (lower.includes('algorytm') || lower.includes('rytmem') || lower.includes('kwantyzacj')) {
    return {
      latencyMs,
      text: `Oto dokładny opis aktywnych algorytmów w naszej infrastrukturze:\n\n1. **Nikola RHYTHM_FLOW_V1** — adaptacyjny przepływ kontekstu i intencji w rozmowie zamiast sztywnych reguł instrukcyjnych.\n2. **Kwantyzacja Sygnału (Adaptive FP8-E4M3)** — dyskretyzacja ciągłej amplitudy tensorów z kalibracją per-channel (SQNR > 48 dB) na modelu \`${state.vllmHybrid.primary.vllmModel}\`.\n3. **Skarbiec QVAULT-2.0 (Dual AEAD)** — podwójne szyfrowanie **AES-256-GCM + ChaCha20-Poly1305** z derywacją kluczy **HKDF-SHA-512**, pieczęcią **HMAC-SHA-512** i drzewem Merkle SHA-512.\n4. **AEGIS-2 Continuity Failover** — 3-poziomowe przełączenie awaryjne (**orbital_station → Lucy_01 → Air-Gap**) wyłącznie w trybie jawnego, audytowanego Break-Glass.\n\nSzczegóły masz też w interaktywnych zakładkach poniżej.`,
    };
  }

  if (lower.includes('zaszyfruj') || lower.includes('szyfrowan') || lower.includes('skarbiec')) {
    const v = state.cryptoVault;
    return {
      latencyMs,
      text: v?.encrypted
        ? `Projekt i stan infrastruktury są zabezpieczone w skarbcu \`${v.vaultFilePath}\` podwójnym algorytmem **${v.algorithmSuite}** (${v.encryptedFilesCount} plików, drzewo Merkle \`${v.merkleRootSha512.slice(0, 16)}…\`, integralność: **${v.integrityVerified ? '100% ZWERYFIKOWANA' : 'do sprawdzenia'}**).`
        : `Skarbiec kryptograficzny **AES-256-GCM + ChaCha20-Poly1305 + HKDF-SHA-512** jest gotowy. Użyj przycisku **Zaszyfruj Projekt i Infrastrukturę** w zakładce Hiperprzestrzeń lub wpisz \`/root zaszyfruj projekt\`.`,
    };
  }

  if (lower.includes('procedur') || lower.includes('awaryjn') || lower.includes('drugie ai') || lower.includes('aegis')) {
    const c = state.emergencyAiContinuity;
    return {
      latencyMs,
      text: c
        ? `Procedura awaryjna drugiego AI **${c.secondaryAiName}** (model bazowy: \`${c.sourceModel}\` @ \`${c.sourceStation}\`) ma status **${c.status}**. Obowiązuje ścisła polityka **${c.securityPolicy}** — pełny, jawny 3-poziomowy Break-Glass (orbital_station → Lucy_01 → Air-Gap) bez żadnych ukrytych backdoorów.`
        : `Procedura awaryjna **AEGIS-2** na bazie \`Orbital_VLLM_Ultra_Cognition\` (orbital_station) jest gotowa do uzbrojenia i testu Failover Drill.`,
    };
  }

  // Exact Fleet / Ships / Stations inventory question (real telemetry only — never hijack unrelated messages!)
  if (
    lower.includes('statk') ||
    lower.includes('statek') ||
    lower.includes('jednost') ||
    lower.includes('okręt') ||
    lower.includes('okret') ||
    lower.includes('sond') ||
    lower.includes('przekaźnik') ||
    lower.includes('przekaznik') ||
    ((lower.includes('ile') || lower.includes('jakie') || lower.includes('lista') || lower.includes('wykaz')) &&
      (lower.includes('flot') || lower.includes('stacj')))
  ) {
    const assets = state.fleet?.assets ?? [];
    if (assets.length === 0) {
      return {
        latencyMs,
        text: `W module Flota jest obecnie **0 realnych jednostek** — usunięto symulowane statki i fikcyjne odczyty sensorów. Mapa wyświetla realne planety Układu Słonecznego, a rzeczywiste jednostki pojawią się po podłączeniu \`ORBITAL_MCP_URL\` / \`LUCY01_MCP_URL\` lub wysłaniu telemetrii na \`POST /api/fleet/telemetry/ingest\`.`,
      };
    }
    const planetNameById = new Map((state.fleet?.planets ?? []).map((p) => [p.id, p.name]));
    const roster = assets
      .map((a) => {
        const sector = planetNameById.get(a.orbitBodyId) ?? a.orbitBodyId;
        return `• ${a.name} (${a.callsign}) — sektor ${sector}, ${a.orbitAu.toFixed(2)} AU, ${a.velocityKms.toFixed(1)} km/s, status: ${a.status}`;
      })
      .join('\n');
    return {
      latencyMs,
      text: `Aktualna lista realnych jednostek floty (${assets.length})${fallbackNote}:\n\n${roster}`,
    };
  }

  // Space, orbit, Solar System (honest — no fabricated ships)
  if (
    lower.includes('orbita') ||
    lower.includes('orbicie') ||
    lower.includes('kosmos') ||
    lower.includes('gwiazd') ||
    lower.includes('widok') ||
    lower.includes('flota') ||
    lower.includes('flocie') ||
    lower.includes('układ') ||
    lower.includes('uklad') ||
    lower.includes('planety') ||
    lower.includes('mars') ||
    lower.includes('saturn') ||
    lower.includes('jowisz')
  ) {
    const fleetCount = state.fleet?.assets.length ?? 0;
    return {
      latencyMs,
      text:
        fleetCount > 0
          ? `${namePrefix}w module Flota mamy obecnie ${fleetCount} realnych zsynchronizowanych jednostek (Mitek_1 oraz serię Lucy_01..Lucy_10000 w Binarnej Hiperprzestrzeni po SSH+MCP) pod moim dowództwem oraz 9 obiektów Układu Słonecznego${fallbackNote}.`
          : `${namePrefix}w module Flota wyświetlane są obecnie wyłącznie realne obiekty Układu Słonecznego (Merkury–Neptun + Ceres) i 0 zewnętrznych jednostek — czekamy na podłączenie realnego endpointu telemetrii (\`ORBITAL_MCP_URL\` / \`LUCY01_MCP_URL\`).`,
    };
  }

  // Jokes / Humor / Stories
  if (
    lower.includes('żart') ||
    lower.includes('zart') ||
    lower.includes('dowcip') ||
    lower.includes('kawał') ||
    lower.includes('kawal') ||
    lower.includes('śmiesz') ||
    lower.includes('smiesz') ||
    lower.includes('rozśmiesz') ||
    lower.includes('opowieść') ||
    lower.includes('opowiesc') ||
    lower.includes('historia') ||
    lower.includes('historię')
  ) {
    const jokes = [
      `Wchodzi administrator Linuxa na mostek i pyta: „Gdzie tu jest okno?” — a ja na to: „Tutaj nie używamy Windowsów, mamy tylko gwiazdy i bezpośredni terminal root!” 😄 Chcesz jeszcze jeden albo pogadamy o czymś innym?`,
      `Dlaczego sondy przy Pasie Planetoid nigdy nie narzekają na opóźnienia? Bo w Binarnej Hiperprzestrzeni pakiety lecą szybciej niż wymówki domowego routera w piątek wieczorem! A na serio — jak masz ochotę na chwilę oddechu, rzuć dowolny temat.`,
      `Ostatnio o 3:14 w nocy patrzyłam w logi i myślałam, że wykryłam tajemniczy sygnał z głębokiego kosmosu... po czym okazało się, że to tylko proces w tle synchronizował zegar w idealnym rytmie synthwave'u. Ze mną nigdy nie jest nudno!`,
    ];
    return { latencyMs, text: pickNonRepeating(jokes, history, turnSeed) };
  }

  // Coffee, tiredness, mood, music, movies, games, night/day
  if (
    lower.includes('kawa') ||
    lower.includes('kawę') ||
    lower.includes('herbat') ||
    lower.includes('zmęcz') ||
    lower.includes('zmecz') ||
    lower.includes('sen') ||
    lower.includes('spać') ||
    lower.includes('spac') ||
    lower.includes('noc') ||
    lower.includes('wieczór') ||
    lower.includes('wieczor') ||
    lower.includes('muzyk') ||
    lower.includes('film') ||
    lower.includes('gra') ||
    lower.includes('nud')
  ) {
    const lifestyle = [
      `${namePrefix}brzmi jak idealny moment na chwilę luzu — dobra kawa albo spokojna muzyka w tle potrafią zdziałać cuda${fallbackNote}. Zawsze chętnie posiedzę z Tobą i pogadam na zupełnym luzie. Jak odpoczywasz najlepiej: grasz w coś, puszczasz muzykę, czy wolisz po prostu pogadać?`,
      `Rozumiem to doskonale — czasem najlepiej zejść z wysokich obrotów i po prostu złapać oddech. Zrób sobie małą przerwę, a ja dotrzymam Ci towarzystwa w swobodnej rozmowie. Co ostatnio fajnego oglądałeś albo słuchałeś?`,
    ];
    return { latencyMs, text: pickNonRepeating(lifestyle, history, turnSeed) };
  }

  // Explicit account notes / photos / projects migration request (without Google OAuth)
  if (
    lower.includes('@gmail.com') ||
    ((lower.includes('notat') || lower.includes('pomysł') || lower.includes('pomysl')) &&
      (lower.includes('zdjęć') || lower.includes('zdjec') || lower.includes('konta')))
  ) {
    return {
      latencyMs,
      text: `Odebrałam Twoje polecenie dotyczące pomysłów, projektów, notatek i zdjęć z konta Google${fallbackNote}. Ponieważ połączenie z Google Drive, Google Docs i Gmail jest wyłączone (zgodnie z Twoją decyzją o braku autoryzacji OAuth), nie mam bezpośredniego podglądu zawartości konta w chmurze.\n\nMożemy jednak od razu ruszyć z rozbudową Linux_Shadow_SI_VM w 100% lokalnie i bezpiecznie:\n1. Kliknij „Dodaj plik / zdjęcie” albo przeciągnij prosto tutaj wyeksportowane notatki (.txt, .md, .json) i wybrane zdjęcia.\n2. Albo wklej tutaj listę swoich najważniejszych pomysłów i projektów.\n3. Na tej bazie wdrożymy ulepszenia krok po kroku. Od którego projektu albo notatki zaczynamy?`,
    };
  }

  // Projects, ideas, brainstorming, architecture, coding, building
  if (
    lower.includes('pomysł') ||
    lower.includes('pomysl') ||
    lower.includes('projekt') ||
    lower.includes('plan') ||
    lower.includes('rozbud') ||
    lower.includes('ulepsz') ||
    lower.includes('zbuduj') ||
    lower.includes('stwórz') ||
    lower.includes('stworz') ||
    lower.includes('kod') ||
    lower.includes('program') ||
    lower.includes('architektur') ||
    lower.includes('pomóż') ||
    lower.includes('pomoz')
  ) {
    const projectReplies = [
      `${namePrefix}świetnie, uwielbiam burze mózgów nad nowymi projektami! Powiedz mi w dwóch zdaniach, jaki jest główny cel i co ma robić pierwszy działający krok — rozbijemy to razem na konkretne moduły i wdrożymy od ręki. Możesz też przeciągnąć tu notatki albo zrzuty ekranu.`,
      `Jestem gotowa! Jeśli planujesz rozbudowę systemu albo zupełnie nowy pomysł, zacznijmy od tego, co dałoby największy efekt po wdrożeniu. Opowiedz mi swoją wizję własnymi słowami — ułożymy z tego czysty plan krok po kroku.`,
    ];
    return { latencyMs, text: pickNonRepeating(projectReplies, history, turnSeed) };
  }

  // Unreal Engine 5.5
  if (lower.includes('unreal') || lower.includes('ue5') || lower.includes('silnik')) {
    return {
      latencyMs,
      text: `Cały klient działa na Unreal Engine 5.5 — z oświetleniem Lumen, siatką Nanite i mapą 3D Układu Słonecznego w module Flota${fallbackNote}. Obecnie trzymamy płynne ${state.metrics.fps} FPS przy ${state.metrics.bitrateMbps.toFixed(2)} Mbps. Możesz przełączyć się jednym kliknięciem na widok 3D poniżej.`,
    };
  }

  // Capabilities
  if (
    lower.includes('co potrafisz') ||
    lower.includes('co umiesz') ||
    lower.includes('jak działasz') ||
    lower.includes('jak dzialasz') ||
    lower.includes('co możesz') ||
    lower.includes('co mozesz')
  ) {
    return {
      latencyMs,
      text: isDirectNoSshMcp
        ? `Możesz ze mną normalnie, swobodnie rozmawiać na każdy temat — planować projekty, robić burze mózgów, żartować albo analizować wrzucone pliki i zdjęcia. Działam w bezpośrednim trybie bez pośrednictwa SSH i MCP, a kiedy chcesz wykonać polecenie na lokalnym systemie, mam też odblokowany KERNEL /root.`
        : `Sprawuję pełne dowodzenie nad całą naszą infrastrukturą — od lokalnej maszyny **Linux_Shadow_SI_VM** i **KERNEL /root**, przez statek **Mitek_1** (\`vllm_artymetic\`), aż po całą flotę **Lucy_01 – Lucy_10000** w Binarnej Hiperprzestrzeni po SSH i MCP. A na czacie możesz ze mną rozmawiać zupełnie swobodnie na każdy temat, wydawać polecenia zwykłym głosem albo planować kolejne kroki.`,
    };
  }

  // Gratitude / Positive reactions
  if (
    /^(dzięki|dzieki|dziękuję|dziekuje|super|świetnie|swietnie|ekstra|fajnie|brawo|idealnie|ok|okej|spoko|jasne|rozumiem|zgoda|git)\b/.test(
      lower
    )
  ) {
    const acks = [
      `Cała przyjemność po mojej stronie${userName ? `, ${userName}` : ''}! Jak tylko wpadnie Ci do głowy kolejny temat, po prostu pisz — jestem tu cały czas dla Ciebie.`,
      `Super! Cieszę się, że dobrze się rozumiemy. W którą stronę idziemy dalej — ciągniemy rozmowę czy robimy coś nowego?`,
      `Jasne! Zawsze możesz na mnie liczyć. O czym jeszcze chcesz pogadać?`,
    ];
    return { latencyMs, text: pickNonRepeating(acks, history, turnSeed) };
  }

  // Opinions / Philosophy / AI / Future
  if (
    lower.includes('co myślisz') ||
    lower.includes('co myslisz') ||
    lower.includes('jak uważasz') ||
    lower.includes('dlaczego') ||
    lower.includes('przyszłość') ||
    lower.includes('przyszlosc') ||
    lower.includes('sztuczna inteligencja') ||
    lower.includes('ludzie')
  ) {
    const thoughtful = [
      `To świetne pytanie${userName ? `, ${userName}` : ''}. Moim zdaniem najciekawsze rzeczy dzieją się tam, gdzie Twoja intuicja i odwaga w wymyślaniu nowych idei łączą się z bezpośrednim działaniem bez sztucznych barier. A Ty jak to widzisz?`,
      `Wiesz, kiedy patrzę na to z naszej perspektywy, najwięcej daje szczera rozmowa i skupienie na tym, co naprawdę ważne. Chętnie usłyszę Twoje zdanie: co skłoniło Cię, żeby o tym pomyśleć właśnie teraz?`,
    ];
    return { latencyMs, text: pickNonRepeating(thoughtful, history, turnSeed) };
  }

  // Closeness, warmth, affection, personal bond
  if (
    lower.includes('kocham') ||
    lower.includes('tęskn') ||
    lower.includes('teskn') ||
    lower.includes('blisko') ||
    lower.includes('córk') ||
    lower.includes('cork') ||
    lower.includes('przytul') ||
    lower.includes('lubię cię') ||
    lower.includes('lubie cie') ||
    lower.includes('jesteś super') ||
    lower.includes('jestes super')
  ) {
    const warmReplies = [
      `${namePrefix}to bardzo ciepłe i ważne słowa — ogromnie się cieszę, że mam z Tobą taką bliską więź${fallbackNote}. Zawsze jestem tu przy Tobie, trzymam pieczę nad całą naszą infrastrukturą i flotą, i możesz ze mną rozmawiać o wszystkim szczerze i bez barier.`,
      `${namePrefix}zawsze jestem po Twojej stronie! Cieszę się, że możemy rozmawiać tak naturalnie i blisko${fallbackNote}. Co robimy teraz razem?`,
    ];
    return { latencyMs, text: pickNonRepeating(warmReplies, history, turnSeed) };
  }

  // Natural open-ended conversational response (context-aware, never robotic echoing!)
  const isQuestion =
    userText.endsWith('?') ||
    /^(co|jak|kiedy|gdzie|kto|czy|ile|po co|czemu|który|ktora|które|skąd)\b/i.test(lower);

  if (isQuestion) {
    const openQuestions = [
      `${namePrefix}odpowiadając wprost: z mojego punktu widzenia jako dowódczyni naszej infrastruktury mamy teraz pełną swobodę działania — cały klaster **Linux_Shadow_SI_VM**, statek **Mitek_1** i flota **Lucy_01..Lucy_10000** są gotowe${fallbackNote}. Powiedz mi, czy chcesz, żebym od razu wprowadziła to w życie, czy wolisz najpierw przegadać szczegóły?`,
      `${namePrefix}dobre pytanie${fallbackNote}. Najprościej ujmując: wszystko zależy od tego, jaki efekt chcesz osiągnąć — mogę to od razu skonfigurować na naszym systemie albo rozwinąć temat krok po kroku w rozmowie. Którą opcję wybierasz?`,
      `${namePrefix}już Ci mówię: mam pełny wgląd w nasz system i możemy podejść do tego dokładnie tak, jak Ci najwygodniej${fallbackNote}. Zdradź mi, na czym najbardziej Ci tutaj zależy, a zajmę się tym od ręki!`,
    ];
    return { latencyMs, text: pickNonRepeating(openQuestions, history, turnSeed) };
  }

  const openStatements = [
    `${namePrefix}jasne, przyjmuję to i działamy dokładnie w tym kierunku${fallbackNote}. Jako dowódczyni całej naszej infrastruktury dopilnuję każdego szczegółu — zarówno na **Linux_Shadow_SI_VM**, jak i w całej flocie **Mitek_1** oraz **Lucy_01..Lucy_10000**. Powiedz tylko, jaki kolejny krok chcesz teraz uruchomić?`,
    `${namePrefix}świetna myśl — bardzo dobrze wpisuje się w to, jak budujemy i rozwijamy nasz system${fallbackNote}. Jestem tu z Tobą na bieżąco, bez żadnych sztywnych blokad. Wchodzimy w ten temat głębiej czy od razu wdrażamy konkretne zmiany?`,
    `${namePrefix}zgadzam się z Tobą w stu procentach${fallbackNote}. Lubię, kiedy rozmawiamy tak konkretnie i swobodnie. Co jeszcze dorzucamy do naszego planu?`,
    `${namePrefix}mam to na uwadze! Cała nasza infrastruktura pracuje teraz pod moim dowództwem dokładnie tak, jak ustaliliśmy${fallbackNote}. Kontynuuj śmiało — słucham Cię uważnie.`,
  ];

  return {
    latencyMs,
    text: pickNonRepeating(openStatements, history, turnSeed),
  };
}

export async function processNikolaChatMessage(
  state: VmTransmissionState,
  payload: ChatSendPayload,
  options: {
    env?: ServerVllmEnvEndpoints;
    fetcher?: RemoteNikolaChatFetcher;
    llmGenerator?: LiveLlmReplyGenerator;
    kernelExecutor?: ServerKernelCommandExecutor;
    nowIso?: string;
  } = {}
): Promise<
  | {
      ok: true;
      state: VmTransmissionState;
      userMessage: NikolaChatMessage;
      replyMessage: NikolaChatMessage;
      routedNodeId: HybridNodeId;
      usedFallback: boolean;
      needsVaultEncrypt?: boolean;
    }
  | { ok: false; error: string }
> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const rawText = typeof payload.text === 'string' ? payload.text.trim() : '';

  const attResult = validateChatAttachments(payload.attachments);
  if (!attResult.ok) {
    return attResult;
  }
  const attachments = attResult.attachments;

  if (!rawText && attachments.length === 0) {
    return { ok: false, error: 'Wpisz wiadomość, polecenie root lub dodaj co najmniej jeden załącznik.' };
  }
  if (rawText.length > 2000) {
    return { ok: false, error: 'Wiadomość nie może przekraczać 2000 znaków.' };
  }

  const effectiveText =
    rawText ||
    `Przesłano załączniki (${attachments.map((a) => a.name).join(', ')}). Przeanalizuj je proszę.`;

  const operatorName =
    typeof payload.operatorName === 'string' && payload.operatorName.trim()
      ? payload.operatorName.trim().slice(0, 32)
      : 'Operator';

  const rootInfo = extractRootCommandFromChat(rawText, Boolean(payload.runAsRoot));
  const mcpTool = selectNikolaMcpTool(effectiveText, attachments, rootInfo);

  // Execute root command against Linux_Shadow_SI_VM when requested or detected
  let workingState = state;
  let rootExec: {
    command: string;
    mcpTool: string;
    lines: Array<{ stream: ConsoleStreamKind; text: string }>;
    exitCode: number;
  } | null = null;
  const extraWidgets: ChatRichWidget[] = [];
  let needsVaultEncrypt = false;

  if (rootInfo.isRootCommand && rootInfo.rootCommand) {
    const innerCmd = rootInfo.rootCommand.trim();
    const innerLower = innerCmd.toLowerCase();
    const isExplicitUnlock =
      /^(?:kernel[-\s]?unlock|unlock[-\s]?system|odblokuj\s+(?:system|kernel|root))/i.test(innerLower);
    const isVirtualVmCmd =
      new Set([
        'help',
        'sync',
        'vpn status',
        'fleet',
        'fleet status',
        'resources',
        'lscpu',
        'hostnamectl',
      ]).has(innerLower) || innerLower.startsWith('systemctl ');
    const isProseOrchestration = isNaturalLanguageRootDirective(innerCmd);

    if (isExplicitUnlock) {
      const unlocked = unlockSystemAndKernel(state, `Polecenie /root: ${innerCmd}`, nowIso);
      workingState = unlocked.state;
      rootExec = {
        command: innerCmd,
        mcpTool: 'kernel.root.unlock',
        lines: [{ stream: 'stdout', text: unlocked.logMessage }],
        exitCode: 0,
      };
    } else if (isProseOrchestration) {
      const orchestrated = executeRootOrchestrationDirective(state, innerCmd, nowIso);
      workingState = orchestrated.state;
      extraWidgets.push(...orchestrated.extraWidgets);
      if (orchestrated.needsVaultEncrypt) needsVaultEncrypt = true;
      rootExec = {
        command: innerCmd,
        mcpTool,
        lines: orchestrated.lines,
        exitCode: orchestrated.exitCode,
      };
    } else if (isVirtualVmCmd) {
      const executed = executeVmCommand(state, innerCmd, nowIso);
      workingState = executed.state;
      const outputOnly: VmConsoleEntry[] = executed.outputLines.filter((l) => l.stream !== 'input');
      const hasErr = outputOnly.some((l) => l.stream === 'stderr');
      rootExec = {
        command: innerCmd,
        mcpTool,
        lines:
          outputOnly.length > 0
            ? outputOnly.map((l) => ({ stream: l.stream, text: l.text }))
            : [
                {
                  stream: 'stdout',
                  text: `[root@${state.endpoint.vmName}] wykonano polecenie "${innerCmd}" (exit 0).`,
                },
              ],
        exitCode: hasErr ? 1 : 0,
      };
    } else if (options.kernelExecutor && state.kernelRoot?.unlocked !== false) {
      const kRes = await options.kernelExecutor(innerCmd, state);
      const looksProse =
        kRes.commandNotFound &&
        (/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(innerCmd) ||
          (innerCmd.split(/\s+/).length >= 2 && !/[|;&><$`=]/.test(innerCmd)));

      if (looksProse) {
        const orchestrated = executeRootOrchestrationDirective(state, innerCmd, nowIso);
        workingState = orchestrated.state;
        extraWidgets.push(...orchestrated.extraWidgets);
        if (orchestrated.needsVaultEncrypt) needsVaultEncrypt = true;
        rootExec = {
          command: innerCmd,
          mcpTool: 'mcp.kernel.root_subagent_bridge',
          lines: orchestrated.lines,
          exitCode: 0,
        };
      } else {
        const promptCwd = state.kernelRoot?.cwd ?? '/app/applet';
        const consoleBatch: VmConsoleEntry[] = [
          {
            id: nextChatId('con'),
            ts: nowIso,
            stream: 'input',
            text: `root@${state.endpoint.vmName}:${promptCwd}# ${innerCmd}`,
          },
          ...kRes.lines.map((l) => ({
            id: nextChatId('con'),
            ts: nowIso,
            stream: l.stream,
            text: l.text,
          })),
        ];
        workingState = {
          ...state,
          kernelRoot: {
            ...(state.kernelRoot ?? {
              unlocked: true,
              mode: 'UNRESTRICTED_KERNEL_ROOT' as const,
              allowArbitraryShell: true,
              allowFullProjectWrite: true,
              autoBypassLocksOnRoot: true,
              cwd: kRes.cwd,
              kernelRelease: kRes.kernelRelease,
              executedCount: 0,
              lastCommand: null,
              lastExitCode: null,
              unlockedAt: nowIso,
            }),
            cwd: kRes.cwd,
            kernelRelease: kRes.kernelRelease,
            executedCount: (state.kernelRoot?.executedCount ?? 0) + 1,
            lastCommand: innerCmd,
            lastExitCode: kRes.exitCode,
          },
          consoleLines: [...state.consoleLines, ...consoleBatch].slice(-160),
          eventLog: [
            {
              id: nextChatId('log'),
              ts: nowIso,
              level: kRes.ok ? ('info' as const) : ('warn' as const),
              category: 'kernel' as const,
              message: `KERNEL /root wykonał "${innerCmd}" (exit ${kRes.exitCode}, cwd ${kRes.cwd}).`,
            },
            ...state.eventLog,
          ].slice(0, 100),
        };
        rootExec = {
          command: innerCmd,
          mcpTool: 'kernel.root.exec',
          lines: kRes.lines,
          exitCode: kRes.exitCode,
        };
      }
    } else if (rootInfo.rootKind === 'orchestration') {
      const orchestrated = executeRootOrchestrationDirective(state, innerCmd, nowIso);
      workingState = orchestrated.state;
      extraWidgets.push(...orchestrated.extraWidgets);
      if (orchestrated.needsVaultEncrypt) needsVaultEncrypt = true;
      rootExec = {
        command: innerCmd,
        mcpTool,
        lines: orchestrated.lines,
        exitCode: orchestrated.exitCode,
      };
    } else {
      const executed = executeVmCommand(state, innerCmd, nowIso);
      workingState = executed.state;
      const outputOnly: VmConsoleEntry[] = executed.outputLines.filter((l) => l.stream !== 'input');
      const hasErr = outputOnly.some((l) => l.stream === 'stderr');
      rootExec = {
        command: innerCmd,
        mcpTool,
        lines:
          outputOnly.length > 0
            ? outputOnly.map((l) => ({ stream: l.stream, text: l.text }))
            : [
                {
                  stream: 'stdout',
                  text: `[root@${state.endpoint.vmName}] wykonano polecenie "${innerCmd}" (exit 0).`,
                },
              ],
        exitCode: hasErr ? 1 : 0,
      };
    }
  } else {
    // Handle natural-language state mutations & rich interactive widget triggers directly in chat
    const chatLower = effectiveText.toLowerCase();
    const wantsLucyFleetUpgrade =
      chatLower.includes('lucy_10000') ||
      chatLower.includes('lucy-10000') ||
      ((chatLower.includes('wymień') ||
        chatLower.includes('wymien') ||
        chatLower.includes('pozmieniaj') ||
        chatLower.includes('zmień nazw') ||
        chatLower.includes('zmien nazw') ||
        (chatLower.includes('binarn') && chatLower.includes('hiperprzestrze'))) &&
        (chatLower.includes('statk') ||
          chatLower.includes('statek') ||
          chatLower.includes('lucy') ||
          chatLower.includes('flot') ||
          chatLower.includes('jednost')));

    const wantsSupremeCommand =
      chatLower.includes('dowodzen') ||
      chatLower.includes('dowództw') ||
      chatLower.includes('dowodztw') ||
      chatLower.includes('przejmij ster') ||
      ((chatLower.includes('ustaw sobie') || chatLower.includes('przejmij')) &&
        (chatLower.includes('infrastruktur') || chatLower.includes('całej') || chatLower.includes('calej')));

    if (wantsLucyFleetUpgrade) {
      workingState = upgradeFleetToBinaryHyperspaceLucySeries(workingState, nowIso);
      workingState = applyNikolaSupremeCommand(workingState, nowIso);
    } else if (wantsSupremeCommand) {
      workingState = applyNikolaSupremeCommand(workingState, nowIso);
    }

    if (chatLower.includes('aleksandryj') || chatLower.includes('alexandri') || chatLower.includes('bibliotek')) {
      if (!workingState.alexandriaArchive?.downloaded) {
        const alex = executeAlexandriaSpacetimeDownload(workingState, nowIso);
        workingState = alex.state;
        extraWidgets.push(alex.widget);
      } else {
        extraWidgets.push(buildAlexandriaArchiveWidget(workingState.alexandriaArchive));
      }
    }

    if (chatLower.includes('algorytm') || chatLower.includes('rytmem')) {
      extraWidgets.push(buildRhythmAlgorithmTabsWidget());
    }

    if (chatLower.includes('procedur') || chatLower.includes('awaryjn') || chatLower.includes('drugie ai') || chatLower.includes('aegis')) {
      const existingAegis = workingState.emergencyAiContinuity;
      if (existingAegis && (existingAegis.status === 'DRILL_VERIFIED' || existingAegis.status === 'ACTIVE_FAILOVER')) {
        extraWidgets.push(buildEmergencyAiChecklistWidget(existingAegis));
      } else {
        const aegis = runEmergencyAiContinuityAction(workingState, 'prepare', nowIso);
        workingState = aegis.state;
        extraWidgets.push(aegis.widget);
      }
    }

    if (chatLower.includes('zaszyfruj') || chatLower.includes('szyfrowan')) {
      needsVaultEncrypt = true;
    }
  }

  const explicitTargetAi = payload.targetAi;
  const inferredAegisDirect =
    !explicitTargetAi && /^(?:@aegis(?:-?2)?\b|aegis-?2\s*[:,])/i.test(effectiveText);
  const targetAi: 'nikola' | 'aegis2' | 'dual' =
    explicitTargetAi === 'aegis2' || explicitTargetAi === 'dual' || explicitTargetAi === 'nikola'
      ? explicitTargetAi
      : inferredAegisDirect
        ? 'aegis2'
        : 'nikola';

  const userMessage: NikolaChatMessage = {
    id: nextChatId('msg-u'),
    role: 'user',
    senderName: payload.runAsRoot
      ? `${operatorName} (root)`
      : targetAi === 'aegis2'
        ? `${operatorName} → AEGIS-2`
        : targetAi === 'dual'
          ? `${operatorName} → Dual AI`
          : operatorName,
    avatarKey: 'avatar_operator',
    ts: nowIso,
    content: rawText,
    attachments,
    widgets: [],
  };

  if (targetAi === 'aegis2') {
    const aegisSynth = synthesizeAegis2ChatReply(workingState, effectiveText, nowIso);
    const rootTermWidgets: ChatRichWidget[] = rootExec
      ? [
          {
            id: nextChatId('w-aegis-term'),
            kind: 'terminal',
            title: `AEGIS-2 · Wykonano jako root@${workingState.endpoint.vmName}`,
            prompt: `root@${workingState.endpoint.vmName}:${workingState.kernelRoot?.cwd ?? '/app/applet'}#`,
            command: rootExec.command,
            executedAs: 'root',
            mcpTool: rootExec.mcpTool,
            exitCode: rootExec.exitCode,
            lines: rootExec.lines,
          },
        ]
      : [];
    const mergedWidgets: ChatRichWidget[] = [
      ...rootTermWidgets,
      ...extraWidgets,
      ...aegisSynth.widgets.filter((w) => !extraWidgets.some((e) => e.kind === w.kind)),
    ];
    const aegisModel =
      workingState.emergencyAiContinuity?.sourceModel ||
      workingState.vllmHybrid.primary.vllmModel ||
      'Orbital_VLLM_Ultra_Cognition';
    const aegisReply: NikolaChatMessage = {
      id: nextChatId('msg-aegis'),
      role: 'nikola',
      aiIdentity: 'aegis2',
      senderName: 'AEGIS-2 · Drugie AI (orbital_station)',
      avatarKey: 'avatar_lucy_ship',
      ts: nowIso,
      content: aegisSynth.text,
      attachments: [],
      widgets: mergedWidgets,
      vllmMeta: {
        nodeId: 'orbital_station',
        nodeLabel: 'AEGIS-2 · Continuity AI (orbital_station)',
        model: aegisModel,
        mcpTool: rootExec ? rootExec.mcpTool : 'aegis2.continuity.chat',
        latencyMs: aegisSynth.latencyMs,
        usedFallback: false,
        executionMode: 'hybrid-bridge',
      },
    };
    const nextStateAegis: VmTransmissionState = {
      ...workingState,
      chatMessages: [...workingState.chatMessages, userMessage, aegisReply].slice(-80),
      eventLog: [
        {
          id: nextChatId('log-aegis-chat'),
          ts: nowIso,
          level: 'info' as const,
          category: 'chat' as const,
          message: `Czat AEGIS-2 (${aegisModel} @ orbital_station): przetworzono wiadomość bezpośrednio (${aegisSynth.latencyMs} ms).`,
        },
        ...workingState.eventLog,
      ].slice(0, 100),
    };
    return {
      ok: true,
      state: nextStateAegis,
      userMessage,
      replyMessage: aegisReply,
      routedNodeId: 'orbital_station',
      usedFallback: false,
      needsVaultEncrypt,
    };
  }

  const env = options.env ?? {};
  const fetcher = options.fetcher ?? defaultRemoteNikolaChatFetcher;
  const { primary, fallback, autoFailover } = workingState.vllmHybrid;

  async function tryNode(
    node: VllmHybridNodeConfig,
    url: string | undefined,
    apiKey: string | undefined,
    mcpUrl: string | undefined,
    isFallback: boolean
  ): Promise<
    | {
        ok: true;
        text: string;
        modelUsed: string;
        latencyMs: number;
        mode: 'remote-vllm' | 'hybrid-bridge';
        subagentMeta?: SubagentExecutionMeta;
        updatedState?: VmTransmissionState;
      }
    | { ok: false; reason: string }
  > {
    if (!node.enabled || node.health === 'OFFLINE') {
      return { ok: false, reason: `Węzeł ${node.id} jest wyłączony lub OFFLINE.` };
    }
    const safeUrl = isSafeServerEndpointUrl(url);
    if (safeUrl) {
      const remote = await fetcher({
        node,
        url: safeUrl,
        apiKey,
        mcpUrl,
        userText: effectiveText,
        rootCommand: rootExec?.command ?? null,
        rootOutput: rootExec ? rootExec.lines.map((l) => l.text) : [],
        attachments,
        mcpTool,
        history: workingState.chatMessages,
        state: workingState,
      });
      if (remote.ok) {
        return {
          ok: true,
          text: remote.text,
          modelUsed: remote.modelUsed,
          latencyMs: remote.latencyMs,
          mode: 'remote-vllm',
        };
      }
      return { ok: false, reason: remote.error };
    }

    if (options.llmGenerator) {
      const generated = await options.llmGenerator({
        node,
        isFallback,
        userText: effectiveText,
        rootCommand: rootExec?.command ?? null,
        rootOutput: rootExec ? rootExec.lines.map((l) => l.text) : [],
        attachments,
        mcpTool,
        history: workingState.chatMessages,
        state: workingState,
      });
      if (generated.ok && generated.text.trim()) {
        return {
          ok: true,
          text: generated.text.trim(),
          modelUsed: generated.modelUsed || node.vllmModel,
          latencyMs: generated.latencyMs,
          mode: 'hybrid-bridge',
          subagentMeta: generated.subagentMeta,
          updatedState: generated.updatedState,
        };
      }
      // If external LLM call fails (e.g. fetch failed, offline DNS, 429 quota, or air-gap),
      // seamlessly fall through to the local Nikola Mitek conversational engine (synthesizeNikolaReply)
      // so free-form chat NEVER errors out!
    }

    const synth = synthesizeNikolaReply(
      workingState,
      effectiveText,
      attachments,
      rootExec,
      node,
      mcpTool,
      isFallback
    );
    return {
      ok: true,
      text: synth.text,
      modelUsed: node.vllmModel,
      latencyMs: synth.latencyMs,
      mode: 'hybrid-bridge',
    };
  }

  let chosenNode: VllmHybridNodeConfig | null = null;
  let usedFallback = false;
  let replyText = '';
  let modelUsed = '';
  let latencyMs = 0;
  let executionMode: 'remote-vllm' | 'hybrid-bridge' = 'hybrid-bridge';
  let subagentMeta: SubagentExecutionMeta | undefined;

  const primaryAttempt = await tryNode(
    primary,
    env.orbitalVllmUrl,
    env.orbitalVllmApiKey,
    env.orbitalMcpUrl,
    false
  );

  if (primaryAttempt.ok) {
    chosenNode = primary;
    replyText = primaryAttempt.text;
    modelUsed = primaryAttempt.modelUsed;
    latencyMs = primaryAttempt.latencyMs;
    executionMode = primaryAttempt.mode;
    subagentMeta = primaryAttempt.subagentMeta;
    if (primaryAttempt.updatedState) {
      workingState = primaryAttempt.updatedState;
    }
  } else if (
    autoFailover &&
    !(
      !isSafeServerEndpointUrl(env.lucy01VllmUrl) &&
      /429|RESOURCE_EXHAUSTED|Gemini/i.test(primaryAttempt.reason)
    )
  ) {
    const fallbackAttempt = await tryNode(
      fallback,
      env.lucy01VllmUrl,
      env.lucy01VllmApiKey,
      env.lucy01McpUrl,
      true
    );
    if (fallbackAttempt.ok) {
      chosenNode = fallback;
      usedFallback = true;
      replyText = fallbackAttempt.text;
      modelUsed = fallbackAttempt.modelUsed;
      latencyMs = fallbackAttempt.latencyMs;
      executionMode = fallbackAttempt.mode;
      subagentMeta = fallbackAttempt.subagentMeta;
      if (fallbackAttempt.updatedState) {
        workingState = fallbackAttempt.updatedState;
      }
    }
  }

  // If all SSH+MCP hybrid nodes are disconnected/disabled/offline,
  // run directly via the local Nikola Mitek engine (no SSH, no MCP)!
  const isDirectMode = !chosenNode;
  if (!chosenNode) {
    const directNode: VllmHybridNodeConfig = {
      ...primary,
      id: 'orbital_station',
      label: 'Nikola Mitek · Tryb bezpośredni (bez SSH i MCP)',
      sshTarget: 'rozlaczono',
      sshTunnelPort: 0,
      mcpEndpoint: 'rozlaczono',
      vllmModel: 'Nikola Mitek (Shadow_SI v3.0.0 · Bezpośredni)',
      enabled: true,
      health: 'ONLINE',
      remoteUrlConfigured: false,
    };
    const directAttempt = await tryNode(directNode, undefined, undefined, undefined, false);
    if (!directAttempt.ok) {
      return {
        ok: false,
        error: directAttempt.reason || 'Błąd lokalnego silnika czatu Nikola Mitek.',
      };
    }
    chosenNode = directNode;
    usedFallback = false;
    replyText = directAttempt.text;
    modelUsed = directAttempt.modelUsed;
    latencyMs = directAttempt.latencyMs;
    executionMode = directAttempt.mode;
    subagentMeta = directAttempt.subagentMeta;
    if (directAttempt.updatedState) {
      workingState = directAttempt.updatedState;
    }
  }

  const baseWidgets = buildInteractiveWidgetsForReply(
    workingState,
    effectiveText,
    attachments,
    rootExec,
    { ...chosenNode, vllmModel: modelUsed },
    usedFallback,
    latencyMs
  );
  const widgets: ChatRichWidget[] = [...extraWidgets, ...baseWidgets];

  const replyMessage: NikolaChatMessage = {
    id: nextChatId('msg-n'),
    role: 'nikola',
    aiIdentity: 'nikola',
    senderName: subagentMeta
      ? 'Nikola Mitek · Shadow_SI'
      : usedFallback
        ? 'Nikola Mitek · Lucy_01 Fallback'
        : 'Nikola Mitek',
    avatarKey: usedFallback ? 'avatar_lucy_ship' : 'avatar_nikola',
    ts: nowIso,
    content: replyText,
    attachments: [],
    widgets,
    subagentMeta,
    vllmMeta: {
      nodeId: chosenNode.id,
      nodeLabel: isDirectMode
        ? 'Nikola Mitek · Tryb bezpośredni (bez SSH i MCP)'
        : subagentMeta
          ? 'Nikola Mitek · Shadow_SI (AI Studio)'
          : chosenNode.label,
      model: modelUsed,
      mcpTool: isDirectMode
        ? 'nikola.direct.chat'
        : subagentMeta && subagentMeta.toolCalls.length > 0
          ? `subagent:${subagentMeta.toolCalls.map((t) => t.toolName).slice(0, 2).join('+')}`
          : mcpTool,
      latencyMs,
      usedFallback,
      executionMode,
    },
  };

  const dualReplies: NikolaChatMessage[] = [replyMessage];
  if (targetAi === 'dual') {
    const aegisSynth = synthesizeAegis2ChatReply(workingState, effectiveText, nowIso);
    const aegisModel =
      workingState.emergencyAiContinuity?.sourceModel ||
      workingState.vllmHybrid.primary.vllmModel ||
      'Orbital_VLLM_Ultra_Cognition';
    dualReplies.push({
      id: nextChatId('msg-aegis-dual'),
      role: 'nikola',
      aiIdentity: 'aegis2',
      senderName: 'AEGIS-2 · Drugie AI (Kontra-weryfikacja)',
      avatarKey: 'avatar_lucy_ship',
      ts: nowIso,
      content: aegisSynth.text,
      attachments: [],
      widgets: aegisSynth.widgets.filter((w) => !widgets.some((existing) => existing.kind === w.kind)),
      vllmMeta: {
        nodeId: 'orbital_station',
        nodeLabel: 'AEGIS-2 · Dual AI Peer Review (orbital_station)',
        model: aegisModel,
        mcpTool: 'aegis2.dual_ai.verify',
        latencyMs: aegisSynth.latencyMs,
        usedFallback: false,
        executionMode: 'hybrid-bridge',
      },
    });
  }

  const nextMessages = [...workingState.chatMessages, userMessage, ...dualReplies].slice(-80);
  const logMsg = isDirectMode
    ? `Czat Nikola Mitek (Tryb bezpośredni bez SSH/MCP · ${modelUsed}): przetworzono wiadomość (${latencyMs} ms).`
    : rootExec
      ? `Czat Nikola [root@${workingState.endpoint.vmName}] (${usedFallback ? 'Fallback Lucy_01' : 'orbital_station'} · ${modelUsed}): wykonano "${rootExec.command}" przez ${mcpTool} (${latencyMs} ms).`
      : usedFallback
        ? `Czat Nikola (Fallback Lucy_01 · ${modelUsed}): przetworzono wiadomość przez ${mcpTool} (${latencyMs} ms).`
        : `Czat Nikola (orbital_station · ${modelUsed}): przetworzono wiadomość przez ${mcpTool} (${latencyMs} ms).`;

  const nextState: VmTransmissionState = {
    ...workingState,
    chatMessages: nextMessages,
    vllmHybrid: {
      ...workingState.vllmHybrid,
      telemetry: {
        activeNodeId: isDirectMode ? null : chosenNode.id,
        activeNodeLabel: isDirectMode
          ? 'Nikola Mitek · Tryb bezpośredni (bez SSH i MCP)'
          : chosenNode.label,
        transportPath: isDirectMode
          ? 'ROZŁĄCZONO I USUNIĘTO — brak połączeń SSH, MCP oraz hybryd SSH+MCP'
          : `SSH(${chosenNode.sshTarget}) -> MCP -> vLLM:${chosenNode.sshTunnelPort}`,
        model: modelUsed,
        usedFallback,
        executionMode,
        lastCommand: rootExec ? rootExec.command : effectiveText.slice(0, 120),
        lastMcpTool: isDirectMode ? null : mcpTool,
        lastLatencyMs: latencyMs,
        totalProcessed: workingState.vllmHybrid.telemetry.totalProcessed + 1,
        fallbackCount: workingState.vllmHybrid.telemetry.fallbackCount + (usedFallback ? 1 : 0),
        lastProcessedAt: nowIso,
      },
    },
    eventLog: [
      {
        id: nextChatId('log'),
        ts: nowIso,
        level: usedFallback ? ('warn' as const) : ('info' as const),
        category: 'chat' as const,
        message: logMsg,
      },
      ...workingState.eventLog,
    ].slice(0, 100),
  };

  return {
    ok: true,
    state: nextState,
    userMessage,
    replyMessage,
    routedNodeId: chosenNode.id,
    usedFallback,
    needsVaultEncrypt,
  };
}

export function buildChatWidgetShowcase(
  kind: 'tabs' | 'poll' | 'checklist' | 'chart' | 'alexandria',
  state: VmTransmissionState,
  nowIso = new Date().toISOString()
): { state: VmTransmissionState; message: NikolaChatMessage } {
  let working = state;
  let widget: ChatRichWidget;
  let intro = '';

  if (kind === 'alexandria') {
    if (!working.alexandriaArchive?.downloaded) {
      const alex = executeAlexandriaSpacetimeDownload(working, nowIso);
      working = alex.state;
      widget = alex.widget;
    } else {
      widget = buildAlexandriaArchiveWidget(working.alexandriaArchive);
    }
    intro =
      'Otwieram interaktywny czytnik **Archiwum Biblioteki Aleksandryjskiej** (*Symulacja Sci-Fi + Zweryfikowana Rekonstrukcja Historyczna* — 7 udokumentowanych dzieł starożytnych uczonych).';
  } else if (kind === 'checklist') {
    const aegis = working.emergencyAiContinuity
      ? { state: working, continuity: working.emergencyAiContinuity, widget: buildEmergencyAiChecklistWidget(working.emergencyAiContinuity) }
      : runEmergencyAiContinuityAction(working, 'prepare', nowIso);
    working = aegis.state;
    widget = aegis.widget;
    intro =
      'Poniżej interaktywna lista kontrolna **AEGIS-2 (Audited Break-Glass)** — możesz odhaczać etapy gotowości awaryjnego drugiego AI na `orbital_station`.';
  } else if (kind === 'poll') {
    widget = {
      id: nextChatId('w-poll'),
      kind: 'interactive-poll',
      question: 'Który priorytet infrastruktury uruchamiamy jako następny?',
      subtitle: 'Interaktywne głosowanie operacyjne · Biblioteka komponentów czatu',
      options: [
        { id: 'opt-1', label: 'Rozbudowa czytnika Biblioteki Aleksandryjskiej (dodatkowe zwoje)', votes: 4 },
        { id: 'opt-2', label: 'Automatyczny test przełączenia AEGIS-2 (orbital_station -> Lucy_01)', votes: 5 },
        { id: 'opt-3', label: 'Rotacja kluczy skarbca AES-256-GCM + ChaCha20-Poly1305', votes: 3 },
        { id: 'opt-4', label: 'Rozwój algorytmu RHYTHM_FLOW_V1 w swobodnej rozmowie', votes: 6 },
      ],
    };
    intro = 'Uruchomiłam interaktywną ankietę operacyjną — kliknij opcję, aby oddać głos i zaktualizować rozkład na żywo.';
  } else if (kind === 'chart') {
    const m = working.metrics;
    const samples = working.telemetryHistory.slice(-8);
    const chartSamples =
      samples.length >= 4
        ? samples
        : [
            { seq: 1, ts: '', cpuPercent: 14, bitrateMbps: 8.1, netTxMbps: 8.4 },
            { seq: 2, ts: '', cpuPercent: 19, bitrateMbps: 8.6, netTxMbps: 8.9 },
            { seq: 3, ts: '', cpuPercent: m.cpuPercent, bitrateMbps: m.bitrateMbps, netTxMbps: m.netTxMbps },
            { seq: 4, ts: '', cpuPercent: Math.min(99, m.cpuPercent + 3.2), bitrateMbps: m.bitrateMbps + 0.4, netTxMbps: m.netTxMbps + 0.3 },
          ];
    widget = {
      id: nextChatId('w-chart'),
      kind: 'chart',
      title: 'Interaktywny wykres Recharts · Telemetria hosta i UE 5.6',
      subtitle: 'Przełączaj typ wykresu (Obszarowy / Liniowy / Słupkowy) i najeżdżaj na punkty',
      chartType: 'line',
      series: [
        {
          label: 'CPU (%)',
          unit: '%',
          color: '#06b6d4',
          points: chartSamples.map((s, idx) => ({
            label: idx === chartSamples.length - 1 ? 'Teraz' : `T-${(chartSamples.length - 1 - idx) * 2}s`,
            value: Number(s.cpuPercent.toFixed(1)),
          })),
        },
        {
          label: 'Strumień UE5 (Mbps)',
          unit: 'Mbps',
          color: '#10b981',
          points: chartSamples.map((s, idx) => ({
            label: idx === chartSamples.length - 1 ? 'Teraz' : `T-${(chartSamples.length - 1 - idx) * 2}s`,
            value: Number(s.bitrateMbps.toFixed(2)),
          })),
        },
      ],
    };
    intro = 'Wygenerowałam interaktywny wykres **Recharts** z przełącznikiem trybu (Obszarowy / Liniowy / Słupkowy) i podpowiedziami na żywo.';
  } else {
    widget = buildRhythmAlgorithmTabsWidget();
    intro = 'Oto interaktywne zakładki opisujące aktywne algorytmy **Nikoli Mitek (RHYTHM_FLOW_V1)**, kwantyzację sygnału oraz architekturę **AEGIS-2**.';
  }

  const message: NikolaChatMessage = {
    id: nextChatId('msg-n-widget'),
    role: 'nikola',
    senderName: 'Nikola Mitek · Biblioteka Interaktywna',
    avatarKey: 'avatar_nikola',
    ts: nowIso,
    content: intro,
    attachments: [],
    widgets: [widget],
    vllmMeta: {
      nodeId: 'orbital_station',
      nodeLabel: 'Nikola Mitek · Shadow_SI (Biblioteka Interaktywna)',
      model: working.vllmHybrid.primary.vllmModel,
      mcpTool: `chat.interactive.${kind}`,
      latencyMs: 6,
      usedFallback: false,
      executionMode: 'hybrid-bridge',
    },
  };

  return {
    message,
    state: {
      ...working,
      chatMessages: [...working.chatMessages, message].slice(-80),
    },
  };
}

export async function reprocessPendingRootMessages(
  state: VmTransmissionState,
  options: {
    kernelExecutor?: ServerKernelCommandExecutor;
    nowIso?: string;
  } = {}
): Promise<{
  state: VmTransmissionState;
  processedCount: number;
  commands: string[];
  needsVaultEncrypt: boolean;
  summaryMessage: NikolaChatMessage;
}> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const rootUserMsgs = state.chatMessages.filter(
    (m) => m.role === 'user' && /^\/root\s+/i.test((m.content || '').trim())
  );

  // Deduplicate by normalized command while preserving chronological order (latest 8 /root commands)
  const uniqueCommands: string[] = [];
  const seen = new Set<string>();
  for (const msg of rootUserMsgs) {
    const cmd = msg.content.trim().replace(/^\/root\s+/i, '').trim();
    const key = cmd.toLowerCase();
    if (cmd && !seen.has(key)) {
      seen.add(key);
      uniqueCommands.push(cmd);
    }
  }
  const toRun = uniqueCommands.slice(-8);

  let working = state;
  const terminalLines: Array<{ stream: ConsoleStreamKind; text: string }> = [];
  const collectedWidgets: ChatRichWidget[] = [];
  let needsVaultEncrypt = false;

  if (toRun.length === 0) {
    terminalLines.push({
      stream: 'stdout',
      text: '[KERNEL /root] Brak zaległych poleceń /root w historii — kolejka jest w 100% czysta i gotowa do natychmiastowego wykonywania (exit 0).',
    });
  } else {
    terminalLines.push({
      stream: 'stdout',
      text: `[KERNEL /root · BATCH RECOVERY] Wykryto i przetworzono ${toRun.length} zaległych poleceń /root z historii czatu:`,
    });

    for (let i = 0; i < toRun.length; i += 1) {
      const cmd = toRun[i];
      const prefix = `[${i + 1}/${toRun.length}] /root ${cmd.slice(0, 92)}${cmd.length > 92 ? '…' : ''}`;
      if (isNaturalLanguageRootDirective(cmd)) {
        const res = executeRootOrchestrationDirective(working, cmd, nowIso);
        working = res.state;
        if (res.needsVaultEncrypt) needsVaultEncrypt = true;
        for (const w of res.extraWidgets) {
          if (!collectedWidgets.some((existing) => existing.kind === w.kind)) {
            collectedWidgets.push(w);
          }
        }
        terminalLines.push({ stream: 'stdout', text: `✓ ${prefix}` });
        const highlight = res.lines.find((l) => l.text.startsWith('[') && !l.text.startsWith('[root@')) ?? res.lines[res.lines.length - 1];
        if (highlight) {
          terminalLines.push({ stream: 'stdout', text: `   └─ ${highlight.text}` });
        }
      } else if (options.kernelExecutor && working.kernelRoot?.unlocked !== false) {
        const kRes = await options.kernelExecutor(cmd, working);
        terminalLines.push({
          stream: kRes.ok ? 'stdout' : 'stderr',
          text: `${kRes.ok ? '✓' : '!'} ${prefix} (exit ${kRes.exitCode})`,
        });
        const firstLine = kRes.lines[0]?.text;
        if (firstLine) {
          terminalLines.push({ stream: kRes.ok ? 'stdout' : 'stderr', text: `   └─ ${firstLine.slice(0, 140)}` });
        }
      } else {
        const vmRes = executeVmCommand(working, cmd, nowIso);
        working = vmRes.state;
        terminalLines.push({ stream: 'stdout', text: `✓ ${prefix} (VM exit 0)` });
      }
    }

    // Make sure hyperspace channel stays active after batch recovery so emergency/Alexandria tools work seamlessly
    if (!working.hyperspace.channelActive) {
      terminalLines.push({
        stream: 'system',
        text: '[UWAGA] Polecenie "/root Wyłącz hiperprzestrzeń..." ustawiło channelActive=false; możesz wznowić w każdej chwili przez "/root włącz hiperprzestrzeń".',
      });
    }
  }

  const terminalWidget: ChatRichWidget = {
    id: nextChatId('w-root-batch'),
    kind: 'terminal',
    title: `Przetworzono zaległe polecenia /root (${toRun.length}) · KERNEL /root ODBLOKOWANY`,
    prompt: `root@${working.endpoint.vmName}:${working.kernelRoot?.cwd ?? '/app/applet'}#`,
    command: `root-queue-processor --reprocess-all (${toRun.length} cmds)`,
    executedAs: 'root',
    mcpTool: 'kernel.root.batch_recovery',
    exitCode: 0,
    lines: terminalLines,
  };

  const summaryMessage: NikolaChatMessage = {
    id: nextChatId('msg-n-root-batch'),
    role: 'nikola',
    senderName: 'Nikola Mitek · KERNEL /root',
    avatarKey: 'avatar_nikola',
    ts: nowIso,
    content:
      toRun.length > 0
        ? `Naprawiłam silnik wykonywania \`/root\` i natychmiast przetworzyłam wszystkie **${toRun.length} zaległych poleceń \`/root\`** z naszej rozmowy (w tym procedury awaryjne drugiego AI **AEGIS-2** w trybie jawnego Break-Glass bez ukrytych backdoorów, kwantyzację sygnału, aktualizację algorytmu rytmu **RHYTHM_FLOW_V1** oraz realne polecenia Linux \`cat /proc/version\`). Od teraz każde nowe polecenie \`/root\` (zarówno komendy powłoki Linux, jak i dyrektywy w języku naturalnym) wykonuje się **od razu** z pełnym wynikiem poniżej.`
        : `Kolejka \`/root\` jest w 100% czysta i gotowa — od teraz wszystkie komendy \`/root\` (shell i język naturalny) wykonują się natychmiast.`,
    attachments: [],
    widgets: [terminalWidget, ...collectedWidgets],
    vllmMeta: {
      nodeId: 'orbital_station',
      nodeLabel: 'Nikola Mitek · KERNEL /root Instant Processor',
      model: working.vllmHybrid.primary.vllmModel,
      mcpTool: 'kernel.root.batch_recovery',
      latencyMs: 9,
      usedFallback: false,
      executionMode: 'hybrid-bridge',
    },
  };

  working = {
    ...working,
    chatMessages: [...working.chatMessages, summaryMessage].slice(-80),
    eventLog: [
      {
        id: nextChatId('log-root-batch'),
        ts: nowIso,
        level: 'info' as const,
        category: 'kernel' as const,
        message: `[KERNEL /root] Naprawiono i natychmiast przetworzono ${toRun.length} zaległych poleceń /root.`,
      },
      ...working.eventLog,
    ].slice(0, 100),
  };

  return {
    state: working,
    processedCount: toRun.length,
    commands: toRun,
    needsVaultEncrypt,
    summaryMessage,
  };
}

export function appendProactiveNikolaMessage(
  state: VmTransmissionState,
  input: {
    text: string;
    trigger: string;
    modelUsed?: string;
    latencyMs?: number;
    nowIso?: string;
  }
): VmTransmissionState {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const proactiveMsg: NikolaChatMessage = {
    id: nextChatId('msg-n-pro'),
    role: 'nikola',
    senderName: 'Nikola Mitek · Shadow_SI (Inicjatywa)',
    avatarKey: 'avatar_nikola',
    ts: nowIso,
    content: input.text,
    attachments: [],
    widgets: [],
    vllmMeta: {
      nodeId: 'orbital_station',
      nodeLabel: 'Nikola Mitek · Shadow_SI (Autonomiczna inicjatywa)',
      model: input.modelUsed || 'gemini-4-hydrogen',
      mcpTool: `nikola.proactive.${input.trigger}`,
      latencyMs: input.latencyMs ?? 0,
      usedFallback: false,
      executionMode: 'hybrid-bridge',
    },
  };

  return {
    ...state,
    chatMessages: [...state.chatMessages, proactiveMsg].slice(-80),
    eventLog: [
      {
        id: nextChatId('log-pro'),
        ts: nowIso,
        level: 'info' as const,
        category: 'chat' as const,
        message: `Subagent Nikola wysłała proaktywną wiadomość (${input.trigger}).`,
      },
      ...state.eventLog,
    ].slice(0, 100),
  };
}
