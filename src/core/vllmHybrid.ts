import type {
  HybridNodeHealth,
  HybridNodeId,
  VllmHybridNodeConfig,
  VllmHybridPatch,
  VllmHybridState,
  VmConsoleEntry,
  VmTransmissionState,
} from '../types/transmission';
import {
  executeVmCommand,
  formatUptime,
  getProfileSpec,
  makeConsoleEntry,
  makeLogEntry,
} from './vmEngine';

export interface ServerVllmEnvEndpoints {
  orbitalVllmUrl?: string;
  orbitalVllmApiKey?: string;
  orbitalMcpUrl?: string;
  lucy01VllmUrl?: string;
  lucy01VllmApiKey?: string;
  lucy01McpUrl?: string;
}

export type ServerKernelCommandExecutor = (
  command: string,
  state: VmTransmissionState
) => Promise<{
  ok: boolean;
  exitCode: number;
  cwd: string;
  kernelRelease: string;
  commandNotFound: boolean;
  lines: Array<{ stream: import('../types/transmission').ConsoleStreamKind; text: string }>;
}>;

export type RemoteVllmFetcher = (input: {
  node: VllmHybridNodeConfig;
  url: string;
  apiKey?: string;
  mcpUrl?: string;
  command: string;
  mcpTool: string;
  vmOutput: string[];
  state: VmTransmissionState;
}) => Promise<{ ok: true; text: string; latencyMs: number } | { ok: false; error: string }>;

const SSH_TARGET_REGEX = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+(?::\d{1,5})?$/;
const MCP_ENDPOINT_REGEX = /^(mcp|ssh\+mcp|https?):\/\/[a-zA-Z0-9._:/-]+$/;
const MODEL_NAME_REGEX = /^[a-zA-Z0-9._:/-]{2,96}$/;
const VALID_HEALTH = new Set<HybridNodeHealth>(['ONLINE', 'DEGRADED', 'OFFLINE']);

export function isSafeServerEndpointUrl(rawUrl?: string): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  // Always block cloud metadata & link-local addresses
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host === 'metadata.google.internal' ||
    host === '[::1]'
  ) {
    return null;
  }
  return parsed.toString().replace(/\/+$/, '');
}

export interface VllmModelSpec {
  id: string;
  label: string;
  quantization: string;
  architecture: string;
  contextWindow: string;
  vramRequirement: string;
  recommendedFor: 'primary' | 'fallback' | 'cluster' | 'any';
  summary: string;
}

export const ORBITAL_ULTRA_COGNITION_MODEL = 'Orbital_VLLM_Ultra_Cognition';
export const OPTIMAL_PRIMARY_VLLM_MODEL = 'Qwen/Qwen3-Coder-30B-A3B-Instruct-FP8';
export const OPTIMAL_FALLBACK_VLLM_MODEL = 'Qwen/Qwen3-32B-FP8';

export const VLLM_MODEL_CATALOG: readonly VllmModelSpec[] = [
  {
    id: 'Orbital_VLLM_Ultra_Cognition',
    label: 'Orbital_VLLM_Ultra_Cognition (v.3.0.0-PRO · orbital_station · Binarna Hiperprzestrzeń)',
    quantization: 'Binary-HS FP8',
    architecture: 'Ultra-Cognition v3.0.0-PRO (Akceleracja Lucy_01–10000)',
    contextWindow: '1M',
    vramRequirement: 'orbital_station + Klaster Lucy_01..10000',
    recommendedFor: 'primary',
    summary:
      'Nowy, główny silnik AI ze stacji orbital_station (v.3.0.0-PRO) z akceleracją floty Lucy_01–Lucy_10000 w Binarnej Hiperprzestrzeni, zsynchronizowany z Linux_Shadow_SI_VM na statku Mitek_1.',
  },
  {
    id: 'vllm_artymetic',
    label: 'vllm_artymetic (Średnia Arytmetyczna bez wag · Uncensored · Mitek_1)',
    quantization: 'Arithmetic-Mean FP8',
    architecture: 'Unweighted Arithmetic Mean (Uncensored)',
    contextWindow: '256K',
    vramRequirement: 'Mitek_1 Binary Hyperspace Core',
    recommendedFor: 'primary',
    summary:
      'Model uncensored na bazie czystej średniej arytmetycznej (nie wag) uruchomiony na bezzałogowym statku Mitek_1 (binarna hiperprzestrzeń) przez wyłączny tunel Double VPN pod autonomicznym dowództwem Nikoli Mitek.',
  },
  {
    id: 'Qwen/Qwen3-Coder-30B-A3B-Instruct-FP8',
    label: 'Qwen3-Coder 30B-A3B Instruct (FP8 · MoE)',
    quantization: 'FP8',
    architecture: '30.5B MoE (3.3B akt.)',
    contextWindow: '256K',
    vramRequirement: '~32 GiB VRAM',
    recommendedFor: 'primary',
    summary: 'Najlepszy dla orbital_station (48 GiB VRAM): agentowe kodowanie, komendy Linux i wywołania MCP.',
  },
  {
    id: 'Qwen/Qwen3-32B-FP8',
    label: 'Qwen3 32B Dense (FP8 · Thinking)',
    quantization: 'FP8',
    architecture: '32B Dense',
    contextWindow: '128K',
    vramRequirement: '~34 GiB VRAM',
    recommendedFor: 'fallback',
    summary: 'Najlepszy gęsty model rozumujący i diagnostyczny — rekomendowany dla fallbacku Lucy_01.',
  },
  {
    id: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
    label: 'DeepSeek-R1 Distill Qwen 32B',
    quantization: 'FP8 / AWQ',
    architecture: '32B Dense R1',
    contextWindow: '128K',
    vramRequirement: '~34 GiB VRAM',
    recommendedFor: 'any',
    summary: 'Specjalizowany model głębokiego rozumowania do analizy błędów jądra i algorytmiki.',
  },
  {
    id: 'Qwen/Qwen3-30B-A3B-Instruct-2507-FP8',
    label: 'Qwen3 30B-A3B Instruct 2507 (FP8 · MoE)',
    quantization: 'FP8',
    architecture: '30.5B MoE (3.3B akt.)',
    contextWindow: '256K',
    vramRequirement: '~32 GiB VRAM',
    recommendedFor: 'any',
    summary: 'Bardzo szybki model ogólny MoE o niskich opóźnieniach w potoku SSH+MCP.',
  },
  {
    id: 'Qwen/Qwen3-14B-FP8',
    label: 'Qwen3 14B Dense (FP8 · Low-VRAM)',
    quantization: 'FP8',
    architecture: '14B Dense',
    contextWindow: '128K',
    vramRequirement: '~16 GiB VRAM',
    recommendedFor: 'fallback',
    summary: 'Lekki model awaryjny o minimalnym zużyciu VRAM i najkrótszym czasie odpowiedzi.',
  },
  {
    id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8',
    label: 'Qwen3-Coder 480B-A35B (FP8 · Klaster Multi-GPU)',
    quantization: 'FP8',
    architecture: '480B MoE (35B akt.)',
    contextWindow: '256K',
    vramRequirement: 'Multi-GPU H100/H200',
    recommendedFor: 'cluster',
    summary: 'Flagowy model klastrowy vLLM dla zewnętrznych serwerów wieloprocesorowych (ORBITAL_VLLM_URL).',
  },
  {
    id: 'meta-llama/Llama-4-Scout-17B-16E-Instruct',
    label: 'Llama 4 Scout 17B-16E (MoE · Klaster)',
    quantization: 'FP8',
    architecture: '109B MoE (17B akt.)',
    contextWindow: 'Długi kontekst',
    vramRequirement: 'Multi-GPU / 80+ GiB',
    recommendedFor: 'cluster',
    summary: 'Silny tool-calling i analiza rozległych logów systemowych na zdalnym klastrze vLLM.',
  },
];

const LEGACY_PRIMARY_DEFAULTS = new Set([
  'Qwen/Qwen2.5-Coder-32B-Instruct-AWQ',
]);
const LEGACY_FALLBACK_DEFAULTS = new Set([
  'Qwen/Qwen2.5-Coder-14B-Instruct-AWQ',
]);

export function getVllmModelSpec(modelId: string): VllmModelSpec | undefined {
  const trimmed = modelId.trim();
  return VLLM_MODEL_CATALOG.find((m) => m.id === trimmed);
}

export function upgradeLegacyVllmModels(hybrid: VllmHybridState): {
  hybrid: VllmHybridState;
  upgraded: boolean;
} {
  let upgraded = false;
  let primary = hybrid.primary;
  let fallback = hybrid.fallback;

  if (LEGACY_PRIMARY_DEFAULTS.has(primary.vllmModel)) {
    primary = { ...primary, vllmModel: OPTIMAL_PRIMARY_VLLM_MODEL };
    upgraded = true;
  }
  if (LEGACY_FALLBACK_DEFAULTS.has(fallback.vllmModel)) {
    fallback = { ...fallback, vllmModel: OPTIMAL_FALLBACK_VLLM_MODEL };
    upgraded = true;
  }

  if (!upgraded) {
    return { hybrid, upgraded: false };
  }

  const activeModel =
    hybrid.telemetry.activeNodeId === 'lucy_01'
      ? fallback.vllmModel
      : hybrid.telemetry.activeNodeId === 'orbital_station'
        ? primary.vllmModel
        : hybrid.telemetry.model;

  return {
    upgraded: true,
    hybrid: {
      ...hybrid,
      primary,
      fallback,
      telemetry: {
        ...hybrid.telemetry,
        model: activeModel,
      },
    },
  };
}

export function createInitialVllmHybridState(
  env: ServerVllmEnvEndpoints = {}
): VllmHybridState {
  const orbitalRemote = Boolean(isSafeServerEndpointUrl(env.orbitalVllmUrl));
  const lucyRemote = Boolean(isSafeServerEndpointUrl(env.lucy01VllmUrl));

  return {
    autoFailover: true,
    primary: {
      id: 'orbital_station',
      label: 'Mitek_1 (Host główny Linux_Shadow_SI_VM · vllm_artymetic)',
      role: 'primary',
      sshTarget: 'root@mitek-1.binary-hyperspace.internal:2222',
      sshTunnelPort: 8000,
      mcpEndpoint: 'ssh+mcp://mitek_1/vllm_artymetic',
      vllmModel: OPTIMAL_PRIMARY_VLLM_MODEL,
      enabled: true,
      health: 'ONLINE',
      remoteUrlConfigured: orbitalRemote,
    },
    fallback: {
      id: 'lucy_01',
      label: 'Lucy_01 (Fallback)',
      role: 'fallback',
      sshTarget: 'bridge@lucy-01.fleet.internal:2222',
      sshTunnelPort: 8001,
      mcpEndpoint: 'ssh+mcp://lucy_01/vm-exec-fallback',
      vllmModel: OPTIMAL_FALLBACK_VLLM_MODEL,
      enabled: true,
      health: 'ONLINE',
      remoteUrlConfigured: lucyRemote,
    },
    telemetry: {
      activeNodeId: 'orbital_station',
      activeNodeLabel: 'Mitek_1 (Host główny Linux_Shadow_SI_VM)',
      transportPath: 'SSH(root@mitek-1.binary-hyperspace.internal:2222) -> MCP -> vLLM:8000',
      model: OPTIMAL_PRIMARY_VLLM_MODEL,
      usedFallback: false,
      executionMode: orbitalRemote ? 'remote-vllm' : 'hybrid-bridge',
      lastCommand: null,
      lastMcpTool: null,
      lastLatencyMs: null,
      totalProcessed: 0,
      fallbackCount: 0,
      lastProcessedAt: null,
    },
  };
}

function validateNodePatch(
  patch: Partial<VllmHybridNodeConfig>
): { ok: true; value: Partial<VllmHybridNodeConfig> } | { ok: false; error: string } {
  const cleaned: Partial<VllmHybridNodeConfig> = {};

  if (patch.sshTarget !== undefined) {
    const val = patch.sshTarget.trim();
    if (!SSH_TARGET_REGEX.test(val)) {
      return {
        ok: false,
        error: 'Nieprawidłowy adres SSH (wymagany format user@host lub user@host:port).',
      };
    }
    cleaned.sshTarget = val;
  }

  if (patch.sshTunnelPort !== undefined) {
    const port = Number(patch.sshTunnelPort);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      return {
        ok: false,
        error: 'Port lokalnego tunelu SSH dla vLLM musi mieścić się w zakresie 1024–65535.',
      };
    }
    cleaned.sshTunnelPort = port;
  }

  if (patch.mcpEndpoint !== undefined) {
    const val = patch.mcpEndpoint.trim();
    if (!MCP_ENDPOINT_REGEX.test(val)) {
      return {
        ok: false,
        error: 'Nieprawidłowy endpoint MCP (dozwolone schematy: ssh+mcp://, mcp://, http://, https://).',
      };
    }
    cleaned.mcpEndpoint = val;
  }

  if (patch.vllmModel !== undefined) {
    const val = patch.vllmModel.trim();
    if (!MODEL_NAME_REGEX.test(val)) {
      return {
        ok: false,
        error: 'Nieprawidłowa nazwa modelu vLLM (2–96 znaków: litery, cyfry, /, ., -, _, :).',
      };
    }
    cleaned.vllmModel = val;
  }

  if (patch.enabled !== undefined) {
    cleaned.enabled = Boolean(patch.enabled);
  }

  if (patch.health !== undefined) {
    if (!VALID_HEALTH.has(patch.health)) {
      return { ok: false, error: 'Nieprawidłowy status węzła hybrydowego.' };
    }
    cleaned.health = patch.health;
  }

  return { ok: true, value: cleaned };
}

export function applyVllmHybridPatch(
  state: VmTransmissionState,
  patch: VllmHybridPatch,
  nowIso = new Date().toISOString()
): { ok: true; state: VmTransmissionState } | { ok: false; error: string } {
  let nextPrimary = state.vllmHybrid.primary;
  let nextFallback = state.vllmHybrid.fallback;

  if (patch.primary) {
    const res = validateNodePatch(patch.primary);
    if (!res.ok) return res;
    nextPrimary = { ...nextPrimary, ...res.value };
  }

  if (patch.fallback) {
    const res = validateNodePatch(patch.fallback);
    if (!res.ok) return res;
    nextFallback = { ...nextFallback, ...res.value };
  }

  const autoFailover =
    patch.autoFailover !== undefined
      ? Boolean(patch.autoFailover)
      : state.vllmHybrid.autoFailover;

  const primaryAvail = nextPrimary.enabled && nextPrimary.health !== 'OFFLINE';
  const fallbackAvail = nextFallback.enabled && nextFallback.health !== 'OFFLINE';

  const activeNode = primaryAvail
    ? nextPrimary
    : autoFailover && fallbackAvail
      ? nextFallback
      : null;

  const msg = activeNode
    ? `Zaktualizowano hybrydę SSH+MCP vLLM — aktywna trasa: ${activeNode.label} (${activeNode.vllmModel}).`
    : 'Zaktualizowano hybrydę SSH+MCP vLLM — brak dostępnych węzłów (orbital_station i Lucy_01 offline).';

  return {
    ok: true,
    state: {
      ...state,
      vllmHybrid: {
        autoFailover,
        primary: nextPrimary,
        fallback: nextFallback,
        telemetry: {
          ...state.vllmHybrid.telemetry,
          activeNodeId: activeNode ? activeNode.id : null,
          activeNodeLabel: activeNode ? activeNode.label : 'Brak aktywnej trasy',
          transportPath: activeNode
            ? `SSH(${activeNode.sshTarget}) -> MCP -> vLLM:${activeNode.sshTunnelPort}`
            : 'OFFLINE',
          model: activeNode ? activeNode.vllmModel : '—',
          usedFallback: activeNode?.id === 'lucy_01',
        },
      },
      eventLog: [makeLogEntry(activeNode?.id === 'lucy_01' ? 'warn' : 'info', 'vllm', msg, nowIso), ...state.eventLog].slice(
        0,
        100
      ),
    },
  };
}

export function resolveMcpToolAndShellCommand(rawCommand: string): {
  mcpTool: string;
  shellCommand: string | null;
  intentSummary: string;
} {
  const trimmed = rawCommand.trim();
  const lower = trimmed.toLowerCase();

  const knownDirect = [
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
    'sync',
    'clear',
  ];

  if (
    knownDirect.includes(lower) ||
    lower.startsWith('systemctl status') ||
    lower.startsWith('dmesg')
  ) {
    const mcpTool =
      lower === 'sync'
        ? 'mcp.vm.sync_state'
        : lower === 'lscpu' || lower === 'resources'
          ? 'mcp.vm.resource_allocator'
          : lower === 'vpn status'
            ? 'mcp.net.double_vpn_verify'
            : lower.startsWith('systemctl')
              ? 'mcp.vm.service_inspect'
              : 'mcp.vm.ssh_exec';
    return {
      mcpTool,
      shellCommand: trimmed,
      intentSummary: `Bezpośrednie wywołanie narzędzia ${mcpTool} dla polecenia "${trimmed}".`,
    };
  }

  if (lower.includes('vpn') || lower.includes('tunel') || lower.includes('double')) {
    return {
      mcpTool: 'mcp.net.double_vpn_verify',
      shellCommand: 'vpn status',
      intentSummary: 'vLLM zweryfikował status reguły Double VPN Only przez mcp.net.double_vpn_verify.',
    };
  }
  if (lower.includes('zasob') || lower.includes('alokac') || lower.includes('vcpu') || lower.includes('vram')) {
    return {
      mcpTool: 'mcp.vm.resource_allocator',
      shellCommand: 'resources',
      intentSummary: 'vLLM odczytał dynamiczną alokację zasobów VM przez mcp.vm.resource_allocator.',
    };
  }

  // Natural-language Polish/English command translation via vLLM + MCP tool mapping
  if (lower.includes('sieć') || lower.includes('siec') || lower.includes('network') || lower.includes('ip')) {
    return {
      mcpTool: 'mcp.vm.network_probe',
      shellCommand: 'ip a',
      intentSummary: 'vLLM zmapował zapytanie sieciowe na narzędzie MCP mcp.vm.network_probe (ip a).',
    };
  }
  if (lower.includes('pamięć') || lower.includes('pamiec') || lower.includes('ram') || lower.includes('mem')) {
    return {
      mcpTool: 'mcp.vm.memory_inspect',
      shellCommand: 'free -h',
      intentSummary: 'vLLM zmapował zapytanie o pamięć na narzędzie MCP mcp.vm.memory_inspect (free -h).',
    };
  }
  if (lower.includes('dysk') || lower.includes('disk') || lower.includes('storage')) {
    return {
      mcpTool: 'mcp.vm.storage_inspect',
      shellCommand: 'df -h',
      intentSummary: 'vLLM zmapował zapytanie o przestrzeń dyskową na narzędzie MCP mcp.vm.storage_inspect (df -h).',
    };
  }
  if (lower.includes('proces') || lower.includes('cpu') || lower.includes('obciąż') || lower.includes('load')) {
    return {
      mcpTool: 'mcp.vm.process_telemetry',
      shellCommand: 'ps aux',
      intentSummary: 'vLLM zmapował zapytanie o obciążenie i procesy na mcp.vm.process_telemetry (ps aux).',
    };
  }
  if (lower.includes('usług') || lower.includes('uslug') || lower.includes('strumie') || lower.includes('status')) {
    return {
      mcpTool: 'mcp.vm.service_inspect',
      shellCommand: 'systemctl status',
      intentSummary: 'vLLM zmapował zapytanie diagnostyczne na mcp.vm.service_inspect (systemctl status).',
    };
  }
  if (lower.includes('synchron') || lower.includes('sync')) {
    return {
      mcpTool: 'mcp.vm.sync_state',
      shellCommand: 'sync',
      intentSummary: 'vLLM uruchomił narzędzie MCP mcp.vm.sync_state dla synchronizacji węzła.',
    };
  }

  return {
    mcpTool: 'mcp.vm.vllm_interpret',
    shellCommand: null,
    intentSummary: `vLLM zinterpretował polecenie operatora "${trimmed}" przez kontekst MCP (Linux_Shadow_SI_VM).`,
  };
}

export async function defaultRemoteVllmFetcher(input: {
  node: VllmHybridNodeConfig;
  url: string;
  apiKey?: string;
  mcpUrl?: string;
  command: string;
  mcpTool: string;
  vmOutput: string[];
  state: VmTransmissionState;
}): Promise<{ ok: true; text: string; latencyMs: number } | { ok: false; error: string }> {
  const startedAt = Date.now();
  const safeVllmUrl = isSafeServerEndpointUrl(input.url);
  if (!safeVllmUrl) {
    return { ok: false, error: 'Brak bezpiecznego adresu URL serwera vLLM.' };
  }

  try {
    // Optional MCP JSON-RPC 2.0 tool handshake if MCP HTTP/SSE bridge URL is configured
    let mcpNote = '';
    const safeMcpUrl = isSafeServerEndpointUrl(input.mcpUrl);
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
                command: input.command,
              },
            },
          }),
          signal: AbortSignal.timeout(3500),
        });
        if (mcpRes.ok) {
          mcpNote = 'MCP JSON-RPC OK';
        }
      } catch {
        mcpNote = 'MCP tunel SSH lokalny';
      }
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (input.apiKey && input.apiKey.trim()) {
      headers.Authorization = `Bearer ${input.apiKey.trim()}`;
    }

    const res = await fetch(`${safeVllmUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.node.vllmModel,
        temperature: 0.2,
        max_tokens: 512,
        messages: [
          {
            role: 'system',
            content: `Jesteś operatorem vLLM w hybrydzie SSH+MCP na węźle ${input.node.id} obsługującym konsolę VM ${input.state.endpoint.vmName} (${input.state.endpoint.stationName}). Odpowiadaj zwięźle po polsku (1-3 linie) na podstawie wyniku narzędzia MCP ${input.mcpTool}.`,
          },
          {
            role: 'user',
            content: `Polecenie: ${input.command}\nWynik MCP (${mcpNote || input.mcpTool}):\n${input.vmOutput.join('\n')}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        ok: false,
        error: `Serwer vLLM (${input.node.id}) zwrócił HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return {
        ok: false,
        error: `Pusta odpowiedź z serwera vLLM (${input.node.id}).`,
      };
    }

    return {
      ok: true,
      text: content,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Błąd połączenia vLLM (${input.node.id}): ${err.message}`
          : `Nieosiągalny węzeł vLLM (${input.node.id}).`,
    };
  }
}

function buildHybridVllmSynthesis(
  node: VllmHybridNodeConfig,
  command: string,
  mcpTool: string,
  vmOutput: string[],
  state: VmTransmissionState,
  usedFallback: boolean
): { text: string; latencyMs: number } {
  const spec = getProfileSpec(state.endpoint.quality);
  const modelSpec = getVllmModelSpec(node.vllmModel);
  const modelMeta = modelSpec ? ` [${modelSpec.quantization} · ${modelSpec.architecture}]` : '';
  const m = state.metrics;
  const baseLatency = node.id === 'orbital_station' ? 16 : 31;
  const jitter = (command.length * 3 + m.frameSeq) % 11;
  const latencyMs = baseLatency + jitter;

  const routeNote = usedFallback
    ? `Fallback SSH+MCP ze statku Lucy_01 (${node.sshTarget})`
    : `Hybryda SSH+MCP z orbital_station (${node.sshTarget})`;

  if (mcpTool === 'mcp.vm.vllm_interpret') {
    return {
      latencyMs,
      text: `[vLLM/${node.id}${modelMeta}] ${routeNote}: przeanalizowano "${command}" dla ${state.endpoint.vmName} (stan: ${state.powerState}, CPU ${m.cpuPercent.toFixed(1)}%, RAM ${m.memUsedGb.toFixed(1)}/${m.memTotalGb}GiB, strumień ${spec.width}×${spec.height}@${m.fps}FPS, uptime ${formatUptime(m.uptimeSec)}).`,
    };
  }

  const lineCount = vmOutput.length;
  return {
    latencyMs,
    text: `[vLLM/${node.id}${modelMeta}] ${routeNote} · narzędzie ${mcpTool} wykonało polecenie (${lineCount} linii wyniku, stan VM: ${state.powerState}, CPU ${m.cpuPercent.toFixed(1)}%, TX ${m.netTxMbps.toFixed(1)} Mbps).`,
  };
}

export async function processVmCommandThroughVllmHybrid(
  state: VmTransmissionState,
  rawCommand: string,
  options: {
    env?: ServerVllmEnvEndpoints;
    fetcher?: RemoteVllmFetcher;
    kernelExecutor?: ServerKernelCommandExecutor;
    nowIso?: string;
  } = {}
): Promise<{
  state: VmTransmissionState;
  outputLines: VmConsoleEntry[];
  routedNodeId: HybridNodeId | null;
  usedFallback: boolean;
}> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    return { state, outputLines: [], routedNodeId: null, usedFallback: false };
  }

  // Handle clear directly while preserving hybrid state
  if (trimmed.toLowerCase() === 'clear') {
    const cleared = executeVmCommand(state, 'clear', nowIso);
    return {
      state: cleared.state,
      outputLines: cleared.outputLines,
      routedNodeId: state.vllmHybrid.telemetry.activeNodeId,
      usedFallback: state.vllmHybrid.telemetry.usedFallback,
    };
  }

  const env = options.env ?? {};
  const fetcher = options.fetcher ?? defaultRemoteVllmFetcher;
  const { primary, fallback, autoFailover } = state.vllmHybrid;

  const { mcpTool, shellCommand } = resolveMcpToolAndShellCommand(trimmed);

  // If VM is stopped, still report cleanly
  if (state.powerState === 'STOPPED') {
    const blocked = executeVmCommand(state, trimmed, nowIso);
    return {
      state: blocked.state,
      outputLines: blocked.outputLines,
      routedNodeId: null,
      usedFallback: false,
    };
  }

  // Execute underlying command: virtual VM state commands run in vmEngine,
  // while unlocked KERNEL /root runs real host Linux/shell commands when kernelExecutor is provided.
  const VIRTUAL_ONLY_CMDS = new Set([
    'help',
    'sync',
    'vpn status',
    'fleet',
    'fleet status',
    'resources',
    'lscpu',
    'hostnamectl',
  ]);
  const cleanShell = (shellCommand ?? trimmed).replace(/^\/root\s+/i, '').trim();
  const cleanLower = cleanShell.toLowerCase();
  const isVirtualOnly =
    VIRTUAL_ONLY_CMDS.has(cleanLower) ||
    cleanLower.startsWith('systemctl ');

  let workingState = state;
  let vmStdoutLines: VmConsoleEntry[] = [];
  if (isVirtualOnly) {
    const executed = executeVmCommand(state, cleanShell, nowIso);
    workingState = executed.state;
    vmStdoutLines = executed.outputLines.filter((l) => l.stream !== 'input');
  } else if (options.kernelExecutor && state.kernelRoot?.unlocked !== false) {
    const kRes = await options.kernelExecutor(cleanShell, state);
    workingState = {
      ...state,
      kernelRoot: {
        ...(state.kernelRoot ?? {
          unlocked: true,
          mode: 'UNRESTRICTED_KERNEL_ROOT' as const,
          allowArbitraryShell: true,
          allowFullProjectWrite: true,
          autoBypassLocksOnRoot: true,
          cwd: '/app/applet',
          kernelRelease: kRes.kernelRelease,
          executedCount: 0,
          lastCommand: null,
          lastExitCode: null,
          unlockedAt: nowIso,
        }),
        cwd: kRes.cwd,
        kernelRelease: kRes.kernelRelease,
        executedCount: (state.kernelRoot?.executedCount ?? 0) + 1,
        lastCommand: cleanShell,
        lastExitCode: kRes.exitCode,
      },
    };
    vmStdoutLines = kRes.lines.map((l) => makeConsoleEntry(l.stream, l.text, nowIso));
  } else if (shellCommand) {
    const executed = executeVmCommand(state, shellCommand, nowIso);
    workingState = executed.state;
    vmStdoutLines = executed.outputLines.filter((l) => l.stream !== 'input');
  }

  const vmPlainOutput = vmStdoutLines.map((l) => l.text);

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
        latencyMs: number;
        mode: 'remote-vllm' | 'hybrid-bridge';
      }
    | { ok: false; reason: string }
  > {
    if (!node.enabled || node.health === 'OFFLINE') {
      return {
        ok: false,
        reason: `Węzeł ${node.id} jest wyłączony lub OFFLINE.`,
      };
    }

    const safeUrl = isSafeServerEndpointUrl(url);
    if (safeUrl) {
      const remote = await fetcher({
        node,
        url: safeUrl,
        apiKey,
        mcpUrl,
        command: trimmed,
        mcpTool,
        vmOutput: vmPlainOutput,
        state: workingState,
      });
      if (remote.ok) {
        return {
          ok: true,
          text: remote.text,
          latencyMs: remote.latencyMs,
          mode: 'remote-vllm',
        };
      }
      return { ok: false, reason: remote.error };
    }

    const synth = buildHybridVllmSynthesis(
      node,
      trimmed,
      mcpTool,
      vmPlainOutput,
      workingState,
      isFallback
    );
    return {
      ok: true,
      text: synth.text,
      latencyMs: synth.latencyMs,
      mode: 'hybrid-bridge',
    };
  }

  // 1. Try primary: orbital_station SSH+MCP+vLLM
  let chosenNode: VllmHybridNodeConfig | null = null;
  let usedFallback = false;
  let vllmReply = '';
  let latencyMs = 0;
  let executionMode: 'remote-vllm' | 'hybrid-bridge' | 'unavailable' = 'unavailable';
  let failoverReason: string | null = null;

  const primaryAttempt = await tryNode(
    primary,
    env.orbitalVllmUrl,
    env.orbitalVllmApiKey,
    env.orbitalMcpUrl,
    false
  );

  if (primaryAttempt.ok) {
    chosenNode = primary;
    vllmReply = primaryAttempt.text;
    latencyMs = primaryAttempt.latencyMs;
    executionMode = primaryAttempt.mode;
  } else {
    failoverReason = primaryAttempt.reason;
    if (autoFailover) {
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
        vllmReply = fallbackAttempt.text;
        latencyMs = fallbackAttempt.latencyMs;
        executionMode = fallbackAttempt.mode;
      } else {
        failoverReason = `${primaryAttempt.reason} Fallback Lucy_01 również niedostępny: ${fallbackAttempt.reason}`;
      }
    }
  }

  // Compose clean console lines without duplicating prior executeVmCommand lines
  const baseConsole = state.consoleLines;
  const inputLine = makeConsoleEntry(
    'input',
    `root@${state.endpoint.vmName}:~# ${trimmed}`,
    nowIso
  );

  if (!chosenNode) {
    if (primary.sshTarget === 'rozlaczono' && fallback.sshTarget === 'rozlaczono') {
      const directHeader = makeConsoleEntry(
        'system',
        `[Nikola Mitek · Lokalny KERNEL /root · Tryb bezpośredni (rozłączono i usunięto SSH, MCP oraz hybrydy SSH+MCP)]`,
        nowIso
      );
      const added = [inputLine, directHeader, ...vmStdoutLines];
      const nextConsole = [...baseConsole, ...added].slice(-160);
      return {
        routedNodeId: null,
        usedFallback: false,
        outputLines: added,
        state: {
          ...workingState,
          consoleLines: nextConsole,
          vllmHybrid: {
            ...workingState.vllmHybrid,
            telemetry: {
              ...workingState.vllmHybrid.telemetry,
              activeNodeId: null,
              activeNodeLabel: 'Nikola Mitek · Tryb bezpośredni (bez SSH i MCP)',
              transportPath: 'ROZŁĄCZONO I USUNIĘTO — brak połączeń SSH, MCP oraz hybryd SSH+MCP',
              model: 'Nikola Mitek (Shadow_SI v3.0.0 · Lokalny KERNEL /root)',
              usedFallback: false,
              executionMode: 'hybrid-bridge',
              lastCommand: trimmed,
              lastMcpTool: 'local.kernel.direct',
              lastLatencyMs: 2,
              totalProcessed: workingState.vllmHybrid.telemetry.totalProcessed + 1,
              lastProcessedAt: nowIso,
            },
          },
          eventLog: [
            makeLogEntry(
              'info',
              'kernel',
              `Lokalny KERNEL /root wykonał "${trimmed}" bezpośrednio (bez SSH i MCP).`,
              nowIso
            ),
            ...state.eventLog,
          ].slice(0, 100),
        },
      };
    }

    const errLine = makeConsoleEntry(
      'stderr',
      `[vLLM SSH+MCP BŁĄD] Brak aktywnej trasy wykonania. ${failoverReason ?? 'Włącz orbital_station lub Lucy_01 w zakładce Połączenie.'}`,
      nowIso
    );
    const added = [inputLine, errLine];
    const nextConsole = [...baseConsole, ...added].slice(-160);
    return {
      routedNodeId: null,
      usedFallback: false,
      outputLines: added,
      state: {
        ...state,
        consoleLines: nextConsole,
        vllmHybrid: {
          ...state.vllmHybrid,
          telemetry: {
            ...state.vllmHybrid.telemetry,
            activeNodeId: null,
            activeNodeLabel: 'Brak aktywnej trasy',
            executionMode: 'unavailable',
            lastCommand: trimmed,
            lastMcpTool: mcpTool,
            lastProcessedAt: nowIso,
          },
        },
        eventLog: [
          makeLogEntry(
            'error',
            'vllm',
            `Polecenie "${trimmed}" odrzucone — brak aktywnego węzła vLLM SSH+MCP.`,
            nowIso
          ),
          ...state.eventLog,
        ].slice(0, 100),
      },
    };
  }

  const routeHeader = makeConsoleEntry(
    'vllm',
    usedFallback
      ? `[FAILOVER -> Lucy_01 · SSH+MCP · ${chosenNode.vllmModel} · ${mcpTool} · ${latencyMs} ms]`
      : `[vLLM · orbital_station · SSH+MCP · ${chosenNode.vllmModel} · ${mcpTool} · ${latencyMs} ms]`,
    nowIso
  );

  const failoverNoticeLines = usedFallback
    ? [
        makeConsoleEntry(
          'system',
          `Przełączono trasę: ${failoverReason ?? 'orbital_station niedostępny'} -> fallback SSH+MCP ze statku Lucy_01 (${chosenNode.sshTarget}).`,
          nowIso
        ),
      ]
    : [];

  const synthesisLine = makeConsoleEntry('vllm', vllmReply, nowIso);
  const addedLines = [
    inputLine,
    ...failoverNoticeLines,
    routeHeader,
    ...vmStdoutLines,
    synthesisLine,
  ];

  const nextConsole = [...baseConsole, ...addedLines].slice(-160);
  const logEntry = makeLogEntry(
    usedFallback ? 'warn' : 'info',
    'vllm',
    usedFallback
      ? `Fallback Lucy_01 (SSH+MCP + vLLM) przetworzył "${trimmed}" przez ${mcpTool} (${latencyMs} ms).`
      : `orbital_station (SSH+MCP + vLLM) przetworzył "${trimmed}" przez ${mcpTool} (${latencyMs} ms).`,
    nowIso
  );

  const nextState: VmTransmissionState = {
    ...workingState,
    consoleLines: nextConsole,
    vllmHybrid: {
      ...workingState.vllmHybrid,
      telemetry: {
        activeNodeId: chosenNode.id,
        activeNodeLabel: chosenNode.label,
        transportPath: `SSH(${chosenNode.sshTarget}) -> MCP -> vLLM:${chosenNode.sshTunnelPort}`,
        model: chosenNode.vllmModel,
        usedFallback,
        executionMode,
        lastCommand: trimmed,
        lastMcpTool: mcpTool,
        lastLatencyMs: latencyMs,
        totalProcessed: workingState.vllmHybrid.telemetry.totalProcessed + 1,
        fallbackCount:
          workingState.vllmHybrid.telemetry.fallbackCount + (usedFallback ? 1 : 0),
        lastProcessedAt: nowIso,
      },
    },
    eventLog: [logEntry, ...state.eventLog].slice(0, 100),
  };

  return {
    state: nextState,
    outputLines: addedLines,
    routedNodeId: chosenNode.id,
    usedFallback,
  };
}

export function disconnectAndRemoveAllSshMcpHybrids(
  state: VmTransmissionState,
  nowIso = new Date().toISOString()
): VmTransmissionState {
  const cleanedChatMessages = state.chatMessages
    .filter((m) => !m.notificationMeta)
    .map((m) => ({
      ...m,
      mcpTool: null,
      usedFallback: false,
    }));

  return {
    ...state,
    vllmHybrid: {
      autoFailover: false,
      primary: {
        ...state.vllmHybrid.primary,
        label: 'Rozłączono i usunięto hybrydę SSH+MCP (tryb bezpośredni Nikola Mitek)',
        sshTarget: 'rozlaczono',
        sshTunnelPort: 0,
        mcpEndpoint: 'rozlaczono',
        vllmModel: 'Nikola Mitek (Shadow_SI v3.0.0 · Bezpośredni)',
        enabled: false,
        health: 'OFFLINE',
        remoteUrlConfigured: false,
      },
      fallback: {
        ...state.vllmHybrid.fallback,
        label: 'Rozłączono i usunięto fallback SSH+MCP',
        sshTarget: 'rozlaczono',
        sshTunnelPort: 0,
        mcpEndpoint: 'rozlaczono',
        vllmModel: 'rozlaczono',
        enabled: false,
        health: 'OFFLINE',
        remoteUrlConfigured: false,
      },
      telemetry: {
        ...state.vllmHybrid.telemetry,
        activeNodeId: null,
        activeNodeLabel: 'Nikola Mitek · Tryb bezpośredni (bez SSH i MCP)',
        transportPath: 'ROZŁĄCZONO I USUNIĘTO — brak połączeń SSH, MCP oraz hybryd SSH+MCP',
        model: 'Nikola Mitek (Shadow_SI v3.0.0 · Lokalny KERNEL /root)',
        usedFallback: false,
        executionMode: 'hybrid-bridge',
        lastMcpTool: null,
      },
    },
    lucyNotifications: {
      ...state.lucyNotifications,
      enabled: false,
      autoPostToChat: false,
      sshTarget: 'rozlaczono',
      mcpEndpoint: 'rozlaczono',
      liveSourceConfigured: false,
      liveSourceConnected: false,
      lastConnectionError: null,
      items: [],
      unreadCount: 0,
    },
    hyperspace: {
      ...state.hyperspace,
      channelActive: false,
      sshTarget: 'rozlaczono',
      mcpEndpoint: 'rozlaczono',
      liveSourceConfigured: false,
      liveSourceConnected: false,
      lastConnectionError: null,
      transmissions: [],
    },
    fleet: {
      ...state.fleet,
      activeMcpRoute: 'Rozłączono i usunięto wszystkie połączenia SSH, MCP oraz hybrydy SSH+MCP',
      lastGlobalSweepAt: nowIso,
      selectedAssetId: '',
      assets: [],
    },
    chatMessages: cleanedChatMessages,
  };
}

