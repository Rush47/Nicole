import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import type {
  ChatAttachment,
  NikolaChatMessage,
  SubagentExecutionMeta,
  SubagentToolCallRecord,
  VmTransmissionState,
} from '../types/transmission';
import { runFleetSensorScan } from './fleetSolarMap';
import {
  broadcastGlobalEmergencyHyperspace,
  syncHyperspaceFromRealMcp,
  syncHyperspaceWithMitek1RealTelemetry,
} from './hyperspaceChannel';
import { setLocalFleetLockdown } from './localFleetLockdown';
import { pollLucyFlagshipInfrastructure } from './lucyInfraNotifications';
import { readRealHostTelemetry } from './realHostTelemetry';
import {
  executeRealKernelRootCommand,
  isCatastrophicKernelCommand,
} from './kernelRootExecutor';
import { synchronizeSystemState, unlockSystemAndKernel } from './vmEngine';
import type { ServerVllmEnvEndpoints } from './vllmHybrid';
import { executeAlexandriaSpacetimeDownload } from './alexandriaArchive';
import { runEmergencyAiContinuityAction } from './emergencyAiContinuity';
import { activateAllWorldRestoration } from './worldRestoration';

const execFileAsync = promisify(execFile);

export const NIKOLA_SUBAGENT_ID = 'nikola-aistudio-subagent' as const;
export const NIKOLA_SUBAGENT_MODEL_PRIMARY = 'gemini-4-hydrogen';
export const NIKOLA_SUBAGENT_MODEL_FALLBACK = 'gemini-3.1-flash-lite';

const modelCooldownUntilMs = new Map<string, number>();

export function isGeminiQuotaError(message: string): boolean {
  return /429|RESOURCE_EXHAUSTED|Quota exceeded|rate.?limit/i.test(message);
}

export function parseRetryDelayMs(message: string): number {
  const match = message.match(/"retryDelay"\s*:\s*"(\d+)s"/i) || message.match(/retry in\s+(\d+)h(\d+)m/i);
  if (match && match[2] !== undefined) {
    // Cap cooldown to 45s so a transient burst never locks out free-form conversation for hours
    return 45_000;
  }
  if (match && match[1]) {
    const secs = Number(match[1]) || 20;
    return Math.min(45_000, Math.max(5_000, secs * 1000));
  }
  return 20_000;
}

export function getSubagentQuotaStatus(nowMs = Date.now()): {
  preferredModel: string;
  cooldowns: Array<{ model: string; retryAtIso: string; remainingSec: number }>;
} {
  const cooldowns: Array<{ model: string; retryAtIso: string; remainingSec: number }> = [];
  for (const [model, until] of modelCooldownUntilMs.entries()) {
    if (until > nowMs) {
      cooldowns.push({
        model,
        retryAtIso: new Date(until).toISOString(),
        remainingSec: Math.ceil((until - nowMs) / 1000),
      });
    } else {
      modelCooldownUntilMs.delete(model);
    }
  }
  const primaryBlocked = (modelCooldownUntilMs.get(NIKOLA_SUBAGENT_MODEL_PRIMARY) ?? 0) > nowMs;
  return {
    preferredModel: primaryBlocked ? NIKOLA_SUBAGENT_MODEL_FALLBACK : NIKOLA_SUBAGENT_MODEL_PRIMARY,
    cooldowns,
  };
}

export function resetSubagentQuotaCooldowns(): void {
  modelCooldownUntilMs.clear();
}

const MAX_TOOL_ROUNDS = 5;
const MAX_READ_LINES = 250;
const MAX_WRITE_BYTES = 256 * 1024;
const MAX_CMD_OUTPUT_CHARS = 7000;
const CMD_TIMEOUT_MS = 25_000;

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.playwright-cli',
  '.aistudio',
]);

const FORBIDDEN_BASENAME_PATTERNS = [
  /^\.env(\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /credentials\.json$/i,
  /service-account.*\.json$/i,
];

const ALLOWED_WRITE_PREFIXES = ['src/', 'data/', 'docs/', 'linux_shadow_si_vm/'];
const ALLOWED_WRITE_EXACT = new Set(['README.md']);

export type AllowedProjectCommand =
  | 'host_info'
  | 'typecheck'
  | 'test'
  | 'build'
  | 'git_status'
  | 'git_log'
  | 'list_endpoints';

export const ALLOWED_PROJECT_COMMANDS: readonly AllowedProjectCommand[] = [
  'host_info',
  'typecheck',
  'test',
  'build',
  'git_status',
  'git_log',
  'list_endpoints',
] as const;

export const NIKOLA_SUBAGENT_TOOL_NAMES = [
  'project_list_files',
  'project_read_file',
  'project_search_code',
  'project_write_file',
  'project_run_command',
  'project_system_action',
] as const;

export const NIKOLA_SUBAGENT_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'project_list_files',
    description:
      'Wyświetla realną listę plików i katalogów w bieżącym projekcie AI Studio (domyślnie katalog główny lub wskazany podkatalog, np. "src/core").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directory: {
          type: Type.STRING,
          description:
            'Względna ścieżka katalogu w projekcie (np. ".", "src", "src/core", "src/components"). Domyślnie ".".',
        },
        recursive: {
          type: Type.BOOLEAN,
          description: 'Czy listować rekurencyjnie (maks. 2 poziomy, maks. 120 pozycji).',
        },
      },
    },
  },
  {
    name: 'project_read_file',
    description:
      'Odczytuje realną zawartość pliku źródłowego lub konfiguracyjnego w tym projekcie AI Studio (z opcjonalnym zakresem linii; pliki .env i klucze prywatne są zablokowane).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Względna ścieżka pliku w projekcie, np. "package.json" lub "src/App.tsx".',
        },
        startLine: {
          type: Type.INTEGER,
          description: 'Numer pierwszej linii (1-indeksowany, domyślnie 1).',
        },
        endLine: {
          type: Type.INTEGER,
          description: 'Numer ostatniej linii (maksymalnie 250 linii na jedno wywołanie).',
        },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'project_search_code',
    description:
      'Przeszukuje realne pliki kodu źródłowego w tym projekcie AI Studio pod kątem podanej frazy tekstowej i zwraca dokładne ścieżki oraz numery linii.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Szukana fraza tekstowa (bez rozróżniania wielkości liter).',
        },
        directory: {
          type: Type.STRING,
          description: 'Opcjonalny podkatalog do przeszukania (np. "src", "src/core"). Domyślnie cały projekt.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'project_write_file',
    description:
      'Tworzy lub aktualizuje dowolny plik roboczy w projekcie AI Studio (src/, data/, docs/, linux_shadow_si_vm/, server.ts, index.html, README.md, skrypty itp. — z wyłączeniem .env, kluczy prywatnych oraz package.json).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Względna ścieżka pliku w projekcie (np. "src/App.tsx", "data/notes.json", "docs/raport.md").',
        },
        content: {
          type: Type.STRING,
          description: 'Pełna treść do zapisania w pliku.',
        },
      },
      required: ['filePath', 'content'],
    },
  },
  {
    name: 'project_run_command',
    description:
      'KERNEL /root ODBLOKOWANY: uruchamia DOWOLNE realne polecenie Linux/shell/kernel na hoście projektu ("uname -a", "cat /proc/version", "ls -la", "ps aux", "sysctl ...", "node -v", itp.) lub skrót diagnostyczny ("host_info", "typecheck", "test", "build", "git_status", "git_log", "list_endpoints").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description:
            'Dowolne polecenie Linux /root lub jeden ze skrótów: "host_info", "typecheck", "test", "build", "git_status", "git_log", "list_endpoints".',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'project_system_action',
    description:
      'Wykonuje realną akcję na żywym stanie aplikacji w AI Studio: "get_live_state", "sync_system", "emergency_broadcast", "repair_world", "alexandria_download", "emergency_ai_prepare", "unlock_system", "toggle_local_lockdown", "scan_hyperspace", "poll_lucy", "scan_fleet".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'Akcja: "get_live_state", "sync_system", "emergency_broadcast", "repair_world", "alexandria_download", "emergency_ai_prepare", "unlock_system", "toggle_local_lockdown", "scan_hyperspace", "poll_lucy", "scan_fleet".',
        },
        message: {
          type: Type.STRING,
          description: 'Treść globalnej transmisji alarmowej dla akcji "emergency_broadcast" lub powód synchronizacji dla "sync_system".',
        },
        lockdownActive: {
          type: Type.BOOLEAN,
          description:
            'Dla akcji "toggle_local_lockdown": true aby włączyć blokadę Flota lokalnie (Air-Gap), false aby ją wyłączyć.',
        },
      },
      required: ['action'],
    },
  },
];

export function isForbiddenSensitivePath(relativePosixPath: string): boolean {
  const clean = relativePosixPath.replace(/^\/+/, '').replace(/\\/g, '/');
  const segments = clean.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '..' || IGNORED_DIRS.has(seg)) {
      return true;
    }
    if (FORBIDDEN_BASENAME_PATTERNS.some((pattern) => pattern.test(seg))) {
      return true;
    }
  }
  return false;
}

export function resolveSafeProjectPath(
  workspaceRoot: string,
  userPath: string
): { ok: true; fullPath: string; relativePath: string } | { ok: false; error: string } {
  const baseDir = path.resolve(workspaceRoot);
  const raw = typeof userPath === 'string' && userPath.trim() ? userPath.trim() : '.';
  if (raw.includes('\0')) {
    return { ok: false, error: 'Nieprawidłowa ścieżka (znak zerowy).' };
  }
  const normalizedInput = raw.replace(/^\/+/, '');
  const fullPath = path.resolve(baseDir, normalizedInput);
  if (fullPath !== baseDir && !fullPath.startsWith(baseDir + path.sep)) {
    return { ok: false, error: 'Odmowa dostępu: ścieżka wykracza poza katalog projektu.' };
  }
  const relativePath = path.relative(baseDir, fullPath).replace(/\\/g, '/') || '.';
  if (relativePath !== '.' && isForbiddenSensitivePath(relativePath)) {
    return {
      ok: false,
      error: `Odmowa dostępu do chronionej ścieżki lub pliku sekretów: "${relativePath}".`,
    };
  }
  return { ok: true, fullPath, relativePath };
}

const PROTECTED_PACKAGE_FILES = new Set(['package.json', 'package-lock.json', 'bun.lock', 'bun.lockb']);

export function isAllowedWriteRelativePath(
  relativePath: string,
  allowUnrestrictedWorkspace = false
): boolean {
  const clean = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || clean === '.' || isForbiddenSensitivePath(clean)) return false;
  if (allowUnrestrictedWorkspace) {
    return !PROTECTED_PACKAGE_FILES.has(clean);
  }
  if (ALLOWED_WRITE_EXACT.has(clean)) return true;
  return ALLOWED_WRITE_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export interface SubagentToolContext {
  workspaceRoot: string;
  state: VmTransmissionState;
  getVllmEnv: (airGap: boolean) => ServerVllmEnvEndpoints;
  getHyperspaceMcpEnv: (airGap: boolean) => { mcpUrl?: string; apiKey?: string };
  getLucyMcpEnv: (airGap: boolean) => { mcpUrl?: string; apiKey?: string };
  fetchImpl?: typeof fetch;
}

export interface SubagentToolExecutionResult {
  ok: boolean;
  output: Record<string, unknown>;
  outputPreview: string;
  updatedState?: VmTransmissionState;
}

function summarizeArgs(args: Record<string, unknown>): string {
  const pairs = Object.entries(args)
    .filter(([, val]) => val !== undefined && val !== '')
    .map(([key, val]) => {
      const str =
        typeof val === 'string'
          ? val.length > 48
            ? `"${val.slice(0, 45)}..."`
            : `"${val}"`
          : JSON.stringify(val);
      return `${key}=${str}`;
    });
  return pairs.length > 0 ? pairs.join(', ') : '(brak argumentów)';
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n... [obcięto ${text.length - maxChars} znaków]`;
}

function listProjectEntries(
  baseDir: string,
  targetDir: string,
  recursive: boolean,
  depth = 0,
  acc: Array<{ path: string; type: 'dir' | 'file'; sizeBytes?: number }> = []
): Array<{ path: string; type: 'dir' | 'file'; sizeBytes?: number }> {
  if (acc.length >= 120) return acc;
  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  for (const entry of entries) {
    if (acc.length >= 120) break;
    const full = path.join(targetDir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (isForbiddenSensitivePath(rel)) continue;

    if (entry.isDirectory()) {
      acc.push({ path: `${rel}/`, type: 'dir' });
      if (recursive && depth < 2) {
        listProjectEntries(baseDir, full, true, depth + 1, acc);
      }
    } else if (entry.isFile()) {
      let sizeBytes: number | undefined;
      try {
        sizeBytes = fs.statSync(full).size;
      } catch {
        sizeBytes = undefined;
      }
      acc.push({ path: rel, type: 'file', sizeBytes });
    }
  }
  return acc;
}

function searchInProjectFiles(
  baseDir: string,
  searchRoot: string,
  query: string
): Array<{ file: string; line: number; text: string }> {
  const matches: Array<{ file: string; line: number; text: string }> = [];
  const lowerQuery = query.toLowerCase();
  const maxMatches = 40;
  const maxFileBytes = 256 * 1024;
  const allowedExts = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.json',
    '.css',
    '.html',
    '.md',
    '.yml',
    '.yaml',
  ]);

  const walk = (dir: string, depth: number) => {
    if (matches.length >= maxMatches || depth > 5) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxMatches) break;
      const full = path.join(dir, entry.name);
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (isForbiddenSensitivePath(rel)) continue;
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!allowedExts.has(ext)) continue;
        try {
          const stat = fs.statSync(full);
          if (stat.size > maxFileBytes) continue;
          const content = fs.readFileSync(full, 'utf8');
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i].toLowerCase().includes(lowerQuery)) {
              matches.push({
                file: rel,
                line: i + 1,
                text: lines[i].trim().slice(0, 180),
              });
              if (matches.length >= maxMatches) break;
            }
          }
        } catch {
          // skip unreadable file
        }
      }
    }
  };

  walk(searchRoot, 0);
  return matches;
}

async function runAllowlistedCommand(
  workspaceRoot: string,
  command: AllowedProjectCommand
): Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string; summary: string }> {
  if (command === 'host_info') {
    const telemetry = readRealHostTelemetry();
    const info = {
      platform: process.platform,
      arch: telemetry.arch,
      hostname: telemetry.hostname,
      nodeVersion: process.version,
      workspaceDir: path.basename(workspaceRoot),
      kernelRelease: telemetry.kernelRelease,
      cpuCount: telemetry.cpuCount,
      cpuPercent: telemetry.cpuPercent,
      memUsedGb: telemetry.memUsedGb,
      memTotalGb: telemetry.memTotalGb,
      diskUsedGb: telemetry.diskUsedGb,
      diskTotalGb: telemetry.diskTotalGb,
      loadAvg: telemetry.loadAvg,
      uptimeSec: telemetry.uptimeSec,
    };
    const json = JSON.stringify(info, null, 2);
    return {
      ok: true,
      exitCode: 0,
      stdout: json,
      stderr: '',
      summary: `${telemetry.kernelRelease} · CPU ${telemetry.cpuPercent}% · RAM ${telemetry.memUsedGb}/${telemetry.memTotalGb} GiB · Dysk ${telemetry.diskUsedGb}/${telemetry.diskTotalGb} GiB`,
    };
  }

  if (command === 'list_endpoints') {
    const endpoints = {
      geminiApiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      orbitalVllmConfigured: Boolean(process.env.ORBITAL_VLLM_URL?.trim()),
      orbitalMcpConfigured: Boolean(process.env.ORBITAL_MCP_URL?.trim()),
      hyperspaceMcpConfigured: Boolean(
        process.env.HYPERSPACE_MCP_URL?.trim() || process.env.ORBITAL_MCP_URL?.trim()
      ),
      lucy01VllmConfigured: Boolean(process.env.LUCY01_VLLM_URL?.trim()),
      lucy01McpConfigured: Boolean(process.env.LUCY01_MCP_URL?.trim()),
      webhookTokenConfigured: Boolean(process.env.HYPERSPACE_WEBHOOK_TOKEN?.trim()),
      routes: [
        'GET /api/state',
        'POST /api/chat',
        'GET /api/subagent/nikola/status',
        'POST /api/subagent/nikola/execute',
        'POST /api/hyperspace/scan',
        'POST /api/hyperspace/ingest',
        'POST /api/hyperspace/reply',
        'POST /api/hyperspace/rescue',
        'POST /api/lucy/notifications/poll',
        'POST /api/lucy/notifications/ingest',
        'POST /api/fleet/scan',
        'POST /api/fleet/telemetry/ingest',
        'POST /api/security/local-lockdown',
      ],
    };
    const json = JSON.stringify(endpoints, null, 2);
    return {
      ok: true,
      exitCode: 0,
      stdout: json,
      stderr: '',
      summary: `Gemini=${endpoints.geminiApiConfigured ? 'OK' : 'BRAK'}, HyperspaceMCP=${endpoints.hyperspaceMcpConfigured ? 'OK' : 'BRAK'}, LucyMCP=${endpoints.lucy01McpConfigured ? 'OK' : 'BRAK'}`,
    };
  }

  const binMap: Record<
    Exclude<AllowedProjectCommand, 'host_info' | 'list_endpoints'>,
    { file: string; args: string[] }
  > = {
    typecheck: { file: 'npx', args: ['--no-install', 'tsc', '--noEmit'] },
    test: { file: 'npx', args: ['--no-install', 'tsx', '--test', 'src/core/*.test.ts'] },
    build: { file: 'npm', args: ['run', 'build'] },
    git_status: { file: 'git', args: ['status', '--short'] },
    git_log: { file: 'git', args: ['log', '-n', '10', '--oneline'] },
  };

  const spec = binMap[command];
  try {
    const { stdout, stderr } = await execFileAsync(spec.file, spec.args, {
      cwd: workspaceRoot,
      timeout: CMD_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      shell: false,
    });
    const cleanOut = truncateText((stdout || '').trim(), MAX_CMD_OUTPUT_CHARS);
    const cleanErr = truncateText((stderr || '').trim(), 1500);
    return {
      ok: true,
      exitCode: 0,
      stdout: cleanOut || '(brak wyjścia — kod 0)',
      stderr: cleanErr,
      summary: `${command}: exit 0`,
    };
  } catch (err) {
    const execErr = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    const exitCode = typeof execErr.code === 'number' ? execErr.code : 1;
    const cleanOut = truncateText((execErr.stdout || '').trim(), MAX_CMD_OUTPUT_CHARS);
    const cleanErr = truncateText(
      (execErr.stderr || execErr.message || 'Błąd wykonania polecenia').trim(),
      2500
    );
    return {
      ok: false,
      exitCode,
      stdout: cleanOut,
      stderr: cleanErr,
      summary: `${command}: exit ${exitCode}`,
    };
  }
}

export async function executeSubagentToolCall(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: SubagentToolContext
): Promise<SubagentToolExecutionResult> {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  switch (toolName) {
    case 'project_list_files': {
      const dirInput = typeof args.directory === 'string' ? args.directory : '.';
      const recursive = Boolean(args.recursive);
      const resolved = resolveSafeProjectPath(ctx.workspaceRoot, dirInput);
      if (!resolved.ok) {
        return {
          ok: false,
          output: { error: resolved.error },
          outputPreview: resolved.error,
        };
      }
      if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isDirectory()) {
        const msg = `Katalog nie istnieje: "${resolved.relativePath}".`;
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }
      const entries = listProjectEntries(
        path.resolve(ctx.workspaceRoot),
        resolved.fullPath,
        recursive
      );
      return {
        ok: true,
        output: {
          directory: resolved.relativePath,
          count: entries.length,
          entries,
        },
        outputPreview: `${resolved.relativePath}: ${entries.length} pozycji (${entries
          .slice(0, 6)
          .map((e) => e.path)
          .join(', ')}${entries.length > 6 ? ', ...' : ''})`,
      };
    }

    case 'project_read_file': {
      const fileInput = typeof args.filePath === 'string' ? args.filePath : '';
      if (!fileInput.trim()) {
        return {
          ok: false,
          output: { error: 'Brak parametru filePath.' },
          outputPreview: 'Brak parametru filePath.',
        };
      }
      const resolved = resolveSafeProjectPath(ctx.workspaceRoot, fileInput);
      if (!resolved.ok) {
        return {
          ok: false,
          output: { error: resolved.error },
          outputPreview: resolved.error,
        };
      }
      if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) {
        const msg = `Plik nie istnieje: "${resolved.relativePath}".`;
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }
      const stat = fs.statSync(resolved.fullPath);
      if (stat.size > 512 * 1024) {
        const msg = `Plik "${resolved.relativePath}" jest za duży (${stat.size} B, limit 512 KB).`;
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }
      const allLines = fs.readFileSync(resolved.fullPath, 'utf8').split('\n');
      const startLine = Math.max(1, Math.floor(Number(args.startLine) || 1));
      const requestedEnd = Number(args.endLine);
      const endLine = Math.min(
        allLines.length,
        Number.isFinite(requestedEnd) && requestedEnd >= startLine
          ? Math.min(Math.floor(requestedEnd), startLine + MAX_READ_LINES - 1)
          : startLine + MAX_READ_LINES - 1
      );
      const slice = allLines
        .slice(startLine - 1, endLine)
        .map((line, idx) => `${startLine + idx}: ${line}`)
        .join('\n');
      return {
        ok: true,
        output: {
          filePath: resolved.relativePath,
          totalLines: allLines.length,
          startLine,
          endLine,
          content: truncateText(slice, MAX_CMD_OUTPUT_CHARS),
        },
        outputPreview: `Odczytano ${resolved.relativePath} (linie ${startLine}–${endLine} z ${allLines.length})`,
      };
    }

    case 'project_search_code': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (query.length < 2) {
        return {
          ok: false,
          output: { error: 'Zapytanie wyszukiwania musi mieć co najmniej 2 znaki.' },
          outputPreview: 'Za krótkie zapytanie wyszukiwania.',
        };
      }
      const dirInput = typeof args.directory === 'string' ? args.directory : '.';
      const resolved = resolveSafeProjectPath(ctx.workspaceRoot, dirInput);
      if (!resolved.ok) {
        return {
          ok: false,
          output: { error: resolved.error },
          outputPreview: resolved.error,
        };
      }
      if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isDirectory()) {
        const msg = `Katalog do przeszukania nie istnieje: "${resolved.relativePath}".`;
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }
      const matches = searchInProjectFiles(
        path.resolve(ctx.workspaceRoot),
        resolved.fullPath,
        query
      );
      return {
        ok: true,
        output: {
          query,
          directory: resolved.relativePath,
          matchCount: matches.length,
          matches,
        },
        outputPreview: `Znaleziono ${matches.length} dopasowań dla "${query}" w ${resolved.relativePath}`,
      };
    }

    case 'project_write_file': {
      const fileInput = typeof args.filePath === 'string' ? args.filePath : '';
      const content = typeof args.content === 'string' ? args.content : null;
      if (!fileInput.trim() || content === null) {
        return {
          ok: false,
          output: { error: 'Wymagane parametry filePath oraz content.' },
          outputPreview: 'Brak parametrów filePath/content.',
        };
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) {
        return {
          ok: false,
          output: { error: 'Przekroczono maksymalny rozmiar zapisu pliku (256 KB).' },
          outputPreview: 'Plik przekracza 256 KB.',
        };
      }
      const resolved = resolveSafeProjectPath(ctx.workspaceRoot, fileInput);
      if (!resolved.ok) {
        return {
          ok: false,
          output: { error: resolved.error },
          outputPreview: resolved.error,
        };
      }
      const allowFullWrite = Boolean(ctx.state.kernelRoot?.allowFullProjectWrite);
      if (!isAllowedWriteRelativePath(resolved.relativePath, allowFullWrite)) {
        const msg = allowFullWrite
          ? `Zapis chroniony dla "${resolved.relativePath}" (chronione pliki: .env, klucze oraz package.json).`
          : `Zapis zablokowany dla "${resolved.relativePath}". Dozwolone katalogi: src/, data/, docs/ oraz README.md.`;
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }
      fs.mkdirSync(path.dirname(resolved.fullPath), { recursive: true });
      fs.writeFileSync(resolved.fullPath, content, 'utf8');
      const bytes = Buffer.byteLength(content, 'utf8');
      return {
        ok: true,
        output: {
          filePath: resolved.relativePath,
          bytesWritten: bytes,
          lines: content.split('\n').length,
        },
        outputPreview: `Zapisano ${resolved.relativePath} (${bytes} B)`,
      };
    }

    case 'project_run_command': {
      const cmdRaw = typeof args.command === 'string' ? args.command.trim() : '';
      if (!cmdRaw) {
        const msg = 'Puste polecenie w project_run_command.';
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }
      if (ALLOWED_PROJECT_COMMANDS.includes(cmdRaw as AllowedProjectCommand)) {
        const res = await runAllowlistedCommand(
          ctx.workspaceRoot,
          cmdRaw as AllowedProjectCommand
        );
        return {
          ok: res.ok,
          output: {
            command: cmdRaw,
            exitCode: res.exitCode,
            stdout: res.stdout,
            stderr: res.stderr,
          },
          outputPreview: res.summary,
        };
      }

      const kernelUnlocked = ctx.state.kernelRoot?.unlocked !== false;
      if (!kernelUnlocked) {
        const msg = `KERNEL /root jest zablokowany — polecenie "${cmdRaw}" wymaga odblokowania systemu.`;
        return { ok: false, output: { error: msg }, outputPreview: msg };
      }

      const catastrophic = isCatastrophicKernelCommand(cmdRaw);
      if (catastrophic) {
        return { ok: false, output: { error: catastrophic }, outputPreview: catastrophic };
      }

      const kRes = await executeRealKernelRootCommand(cmdRaw, {
        workspaceRoot: ctx.workspaceRoot,
        cwd: ctx.state.kernelRoot?.cwd ?? ctx.workspaceRoot,
        kernelRelease: ctx.state.endpoint.kernelVersion,
      });
      return {
        ok: kRes.ok,
        output: {
          command: cmdRaw,
          exitCode: kRes.exitCode,
          cwd: kRes.cwd,
          kernelRelease: kRes.kernelRelease,
          stdout: kRes.stdout,
          stderr: kRes.stderr,
        },
        outputPreview: `KERNEL /root (${cmdRaw}): exit ${kRes.exitCode} · ${kRes.durationMs} ms`,
        updatedState: {
          ...ctx.state,
          kernelRoot: {
            ...(ctx.state.kernelRoot ?? {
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
              unlockedAt: new Date().toISOString(),
            }),
            cwd: kRes.cwd,
            kernelRelease: kRes.kernelRelease,
            executedCount: (ctx.state.kernelRoot?.executedCount ?? 0) + 1,
            lastCommand: cmdRaw,
            lastExitCode: kRes.exitCode,
          },
        },
      };
    }

    case 'project_system_action': {
      const action = typeof args.action === 'string' ? args.action.trim() : '';
      if (action === 'get_live_state') {
        const host = readRealHostTelemetry();
        const summary = {
          schemaVersion: ctx.state.schemaVersion,
          powerState: ctx.state.powerState,
          localLockdownActive: ctx.state.localLockdown.active,
          doubleVpnActive: ctx.state.doubleVpn.tunnelActive,
          hostTelemetry: host,
          hyperspace: {
            transmissionsCount: ctx.state.hyperspace.transmissions.length,
            liveSourceConfigured: ctx.state.hyperspace.liveSourceConfigured,
            liveSourceConnected: ctx.state.hyperspace.liveSourceConnected,
            lastConnectionError: ctx.state.hyperspace.lastConnectionError,
          },
          lucyNotifications: {
            count: ctx.state.lucyNotifications.items.length,
            unreadCount: ctx.state.lucyNotifications.unreadCount,
            liveSourceConfigured: ctx.state.lucyNotifications.liveSourceConfigured,
          },
          fleet: {
            assetsCount: ctx.state.fleet.assets.length,
            planetsCount: ctx.state.fleet.planets.length,
          },
        };
        return {
          ok: true,
          output: summary,
          outputPreview: `Host CPU ${host.cpuPercent}%, RAM ${host.memUsedGb}/${host.memTotalGb} GiB · Hiperprzestrzeń=${summary.hyperspace.transmissionsCount} · Flota=${summary.fleet.assetsCount} · Alerty=${summary.lucyNotifications.count}`,
        };
      }

      if (action === 'unlock_system') {
        const unlocked = unlockSystemAndKernel(
          ctx.state,
          'Odblokowano system i KERNEL /root przez Subagenta Nikola'
        );
        return {
          ok: true,
          output: {
            unlocked: true,
            mode: unlocked.state.kernelRoot.mode,
            kernelRelease: unlocked.state.kernelRoot.kernelRelease,
            logMessage: unlocked.logMessage,
          },
          outputPreview: unlocked.logMessage,
          updatedState: unlocked.state,
        };
      }

      if (action === 'toggle_local_lockdown') {
        const nextActive =
          typeof args.lockdownActive === 'boolean'
            ? args.lockdownActive
            : !ctx.state.localLockdown.active;
        const res = setLocalFleetLockdown(ctx.state, nextActive);
        return {
          ok: true,
          output: {
            localLockdownActive: res.state.localLockdown.active,
            firewallPolicy: res.state.localLockdown.firewallPolicy,
            logMessage: res.logMessage,
          },
          outputPreview: res.logMessage,
          updatedState: res.state,
        };
      }

      if (action === 'scan_hyperspace') {
        const hsEnv = ctx.getHyperspaceMcpEnv(ctx.state.localLockdown.active);
        const res = await syncHyperspaceFromRealMcp(ctx.state, {
          ...hsEnv,
          fetchImpl: ctx.fetchImpl,
        });
        if (res.ok) {
          return {
            ok: true,
            output: {
              ok: true,
              configured: true,
              addedCount: res.added.length,
              error: null,
            },
            outputPreview: `Skan Hiperprzestrzeni MCP: pobrano ${res.added.length} realnych transmisji`,
            updatedState: res.state,
          };
        }
        return {
          ok: false,
          output: {
            ok: false,
            configured: res.configured,
            addedCount: 0,
            error: res.error,
          },
          outputPreview: `Skan Hiperprzestrzeni MCP: ${res.error}`,
          updatedState: res.state,
        };
      }

      if (action === 'poll_lucy') {
        const lucyEnv = ctx.getLucyMcpEnv(ctx.state.localLockdown.active);
        const res = await pollLucyFlagshipInfrastructure(ctx.state, 'all', {
          mcpUrl: lucyEnv.mcpUrl,
          apiKey: lucyEnv.apiKey,
          fetchImpl: ctx.fetchImpl,
        });
        if (res.ok) {
          return {
            ok: true,
            output: {
              ok: true,
              configured: true,
              addedCount: res.added.length,
              error: null,
            },
            outputPreview: `Polling Lucy_01 MCP: pobrano ${res.added.length} realnych zdarzeń`,
            updatedState: res.state,
          };
        }
        return {
          ok: false,
          output: {
            ok: false,
            configured: res.configured,
            addedCount: 0,
            error: res.error,
          },
          outputPreview: `Polling Lucy_01 MCP: ${res.error}`,
          updatedState: res.state,
        };
      }

      if (action === 'sync_system') {
        const reason =
          typeof args.message === 'string' && args.message.trim()
            ? args.message.trim().slice(0, 120)
            : 'Synchronizacja systemu + Moduł Ziemia przez Subagenta Nikola Mitek';
        const nowIso = new Date().toISOString();
        const syncedBase = synchronizeSystemState(ctx.state, reason, nowIso);
        const withHs = syncHyperspaceWithMitek1RealTelemetry(syncedBase, nowIso);
        return {
          ok: true,
          output: {
            ok: true,
            syncRevision: withHs.syncRevision,
            earthModule: withHs.hyperspace.earthModule,
            activeEngine: withHs.vllmHybrid.primary.vllmModel,
            transmissionsCount: withHs.hyperspace.transmissions.length,
          },
          outputPreview: `Zsynchronizowano system (rewizja #${withHs.syncRevision}, Moduł Ziemia: ${withHs.hyperspace.earthModule?.status ?? 'ONLINE_SYNCED'}, pasm: ${withHs.hyperspace.transmissions.length})`,
          updatedState: withHs,
        };
      }

      if (action === 'emergency_broadcast') {
        const msg =
          typeof args.message === 'string' && args.message.trim()
            ? args.message.trim()
            : 'ALARM GLOBALNY SOS nadany przez Subagenta Nikola Mitek (AI Studio · Moduł Ziemia ALL-BANDS).';
        const hsEnv = ctx.getHyperspaceMcpEnv(false);
        const res = await broadcastGlobalEmergencyHyperspace(
          ctx.state,
          {
            message: msg,
            severity: 'distress',
            preferredCarrier: 'auto_any',
            emergencyOverride: true,
          },
          { ...hsEnv, fetchImpl: ctx.fetchImpl }
        );
        if (!res.ok) {
          return {
            ok: false,
            output: { ok: false, error: res.error },
            outputPreview: res.error,
          };
        }
        return {
          ok: true,
          output: {
            ok: true,
            callsign: res.broadcast.callsign,
            carriersDelivered: res.broadcast.carriersDelivered,
            carriers: res.broadcast.carriers.map((c) => `${c.label}: ${c.status}`),
          },
          outputPreview: `Nadano ALARM GLOBALNY (${res.broadcast.callsign}): ${res.broadcast.carriersDelivered} nośne DELIVERED`,
          updatedState: res.state,
        };
      }

      if (action === 'repair_world') {
        const res = activateAllWorldRestoration(ctx.state);
        return {
          ok: true,
          output: {
            ok: true,
            protocolId: res.worldRestoration.protocolId,
            legalComplianceEnforced: true,
            stealthAttributionMode: res.worldRestoration.stealthAttributionMode,
            activeCount: res.worldRestoration.activeCount,
            globalImpactScore: res.worldRestoration.globalImpactScore,
            initiatives: res.worldRestoration.initiatives.map(
              (i) => `${i.codename}: ${i.title} (${i.status}, ${i.progressPct}%, ${i.legalBasis})`
            ),
          },
          outputPreview: `Aktywowano Protokół Cienia Dobra (100% legalny, z ukrycia): ${res.worldRestoration.activeCount} inicjatyw · Indeks Wpływu ${res.worldRestoration.globalImpactScore}/100`,
          updatedState: res.state,
        };
      }

      if (action === 'alexandria_download') {
        const res = executeAlexandriaSpacetimeDownload(ctx.state);
        return {
          ok: true,
          output: {
            ok: true,
            simulationLabel: res.archive.simulationLabel,
            targetEpoch: res.archive.targetEpoch,
            documentsCount: res.archive.documents.length,
            totalScrollsIndexed: res.archive.totalScrollsIndexed,
            manifestPath: res.archive.manifestPath,
            titles: res.archive.documents.map((d) => `${d.catalogCode}: ${d.title} (${d.author})`),
          },
          outputPreview: `Archiwum Biblioteki Aleksandryjskiej (Symulacja Sci-Fi + Rekonstrukcja Historyczna): 7 dzieł, ${res.archive.totalScrollsIndexed} zwojów`,
          updatedState: res.state,
        };
      }

      if (action === 'emergency_ai_prepare') {
        const res = runEmergencyAiContinuityAction(ctx.state, 'drill');
        return {
          ok: true,
          output: {
            ok: true,
            protocolId: res.continuity.protocolId,
            secondaryAiName: res.continuity.secondaryAiName,
            sourceModel: res.continuity.sourceModel,
            status: res.continuity.status,
            securityPolicy: res.continuity.securityPolicy,
            recoveryTiers: res.continuity.recoveryTiers.map((t) => `Tier ${t.tier}: ${t.node} (${t.status})`),
          },
          outputPreview: `AEGIS-2 (${res.continuity.sourceModel}) · ${res.continuity.status} · ${res.continuity.securityPolicy}`,
          updatedState: res.state,
        };
      }

      if (action === 'scan_fleet') {
        const vllmEnv = ctx.getVllmEnv(ctx.state.localLockdown.active);
        const res = await runFleetSensorScan(
          ctx.state,
          { scope: 'system' },
          { env: vllmEnv, fetchImpl: ctx.fetchImpl }
        );
        return {
          ok: res.ok,
          output: {
            ok: res.ok,
            error: res.ok ? null : res.error,
            scansCount: res.ok ? res.scans.length : 0,
          },
          outputPreview: res.ok
            ? `Skan Floty MCP: ${res.logMessage}`
            : `Skan Floty MCP: ${res.error}`,
          updatedState: res.ok ? res.state : undefined,
        };
      }

      return {
        ok: false,
        output: {
          error: `Nieznana akcja systemowa "${action}". Dostępne: get_live_state, sync_system, emergency_broadcast, unlock_system, toggle_local_lockdown, scan_hyperspace, poll_lucy, scan_fleet.`,
        },
        outputPreview: `Nieznana akcja "${action}"`,
      };
    }

    default:
      return {
        ok: false,
        output: { error: `Nieznane narzędzie subagenta: "${toolName}".` },
        outputPreview: `Nieznane narzędzie "${toolName}"`,
      };
  }
}

export interface RunNikolaSubagentInput {
  ai: GoogleGenAI;
  workspaceRoot: string;
  state: VmTransmissionState;
  userText: string;
  rootCommand: string | null;
  rootOutput: string[];
  attachments: ChatAttachment[];
  history: NikolaChatMessage[];
  isFallback: boolean;
  getVllmEnv: (airGap: boolean) => ServerVllmEnvEndpoints;
  getHyperspaceMcpEnv: (airGap: boolean) => { mcpUrl?: string; apiKey?: string };
  getLucyMcpEnv: (airGap: boolean) => { mcpUrl?: string; apiKey?: string };
  fetchImpl?: typeof fetch;
}

export type RunNikolaSubagentResult =
  | {
      ok: true;
      text: string;
      modelUsed: string;
      latencyMs: number;
      subagentMeta: SubagentExecutionMeta;
      updatedState: VmTransmissionState;
    }
  | {
      ok: false;
      error: string;
    };

export interface DirectSubagentCommandResult {
  matched: boolean;
  ok: boolean;
  text: string;
  latencyMs: number;
  toolCalls: SubagentToolCallRecord[];
  updatedState: VmTransmissionState;
}

/**
 * Deterministic direct command processor for Subagent Nikola Mitek in AI Studio.
 * Handles explicit project/system/root commands immediately with full tool-call proof of work.
 */
export async function runNikolaSubagentDirectCommand(
  rawCommand: string,
  ctx: SubagentToolContext
): Promise<DirectSubagentCommandResult> {
  const startedAt = Date.now();
  const trimmed = (rawCommand || '').trim();
  if (!trimmed) {
    return {
      matched: false,
      ok: false,
      text: '',
      latencyMs: 1,
      toolCalls: [],
      updatedState: ctx.state,
    };
  }

  let toolName: string | null = null;
  let toolArgs: Record<string, unknown> = {};

  if (/^\/root\s+/i.test(trimmed)) {
    toolName = 'project_run_command';
    toolArgs = { command: trimmed.replace(/^\/root\s+/i, '').trim() };
  } else if (/^(ls|files|pokaż pliki|lista plików)(\s+(.+))?$/i.test(trimmed)) {
    const match = trimmed.match(/^(?:ls|files|pokaż pliki|lista plików)(?:\s+(.+))?$/i);
    toolName = 'project_list_files';
    toolArgs = { directory: (match?.[1] || '.').trim(), recursive: true };
  } else if (/^(read|cat|odczytaj|przeczytaj)\s+(.+)$/i.test(trimmed)) {
    const match = trimmed.match(/^(?:read|cat|odczytaj|przeczytaj)\s+(.+)$/i);
    toolName = 'project_read_file';
    toolArgs = { filePath: (match?.[1] || '').trim() };
  } else if (/^(search|grep|szukaj|znajdź)\s+(.+)$/i.test(trimmed)) {
    const match = trimmed.match(/^(?:search|grep|szukaj|znajdź)\s+(.+)$/i);
    toolName = 'project_search_code';
    toolArgs = { query: (match?.[1] || '').trim().replace(/^["']|["']$/g, '') };
  } else if (
    /^(host_info|typecheck|tsc|test|build|git_status|git_log|list_endpoints)$/i.test(trimmed)
  ) {
    const normalized = trimmed.toLowerCase() === 'tsc' ? 'typecheck' : trimmed.toLowerCase();
    toolName = 'project_run_command';
    toolArgs = { command: normalized };
  } else if (/^(status|get_live_state|stan systemu)$/i.test(trimmed)) {
    toolName = 'project_system_action';
    toolArgs = { action: 'get_live_state' };
  } else if (/^(sync|sync_system|synchronizuj|synchronizuj system)(\s+(.+))?$/i.test(trimmed)) {
    const match = trimmed.match(/^(?:sync|sync_system|synchronizuj|synchronizuj system)(?:\s+(.+))?$/i);
    toolName = 'project_system_action';
    toolArgs = { action: 'sync_system', message: (match?.[1] || '').trim() };
  } else if (/^(alarm|sos|emergency_broadcast)(\s+(.+))?$/i.test(trimmed)) {
    const match = trimmed.match(/^(?:alarm|sos|emergency_broadcast)(?:\s+(.+))?$/i);
    toolName = 'project_system_action';
    toolArgs = { action: 'emergency_broadcast', message: (match?.[1] || '').trim() };
  } else if (
    /^(repair_world|napraw_swiat|napraw\s+[śs]wiat|protok[oó][łl]\s+cienia)(\s+.*)?$/i.test(trimmed)
  ) {
    toolName = 'project_system_action';
    toolArgs = { action: 'repair_world' };
  } else if (
    /^(alexandria|aleksandria|biblioteka\s+aleksandryjska|alexandria_download)(\s+.*)?$/i.test(trimmed)
  ) {
    toolName = 'project_system_action';
    toolArgs = { action: 'alexandria_download' };
  } else if (
    /^(emergency_ai|aegis|procedury\s+awaryjne|drugie\s+ai)(\s+.*)?$/i.test(trimmed)
  ) {
    toolName = 'project_system_action';
    toolArgs = { action: 'emergency_ai_prepare' };
  } else if (/^(scan_hyperspace|poll_lucy|scan_fleet|unlock_system)$/i.test(trimmed)) {
    toolName = 'project_system_action';
    toolArgs = { action: trimmed.toLowerCase() };
  }

  if (!toolName) {
    return {
      matched: false,
      ok: false,
      text: '',
      latencyMs: Math.max(1, Date.now() - startedAt),
      toolCalls: [],
      updatedState: ctx.state,
    };
  }

  const t0 = Date.now();
  const res = await executeSubagentToolCall(toolName, toolArgs, ctx);
  const durationMs = Math.max(1, Date.now() - t0);
  const toolRecord: SubagentToolCallRecord = {
    id: `direct-${Date.now().toString(36)}`,
    toolName,
    argsSummary: summarizeArgs(toolArgs),
    status: res.ok ? 'ok' : 'error',
    durationMs,
    outputPreview: res.outputPreview,
  };

  let formattedBody = '';
  if (toolName === 'project_read_file' && typeof res.output.content === 'string') {
    formattedBody = `Plik \`${res.output.filePath}\` (linie ${res.output.startLine}–${res.output.endLine} / ${res.output.totalLines}):\n\`\`\`\n${res.output.content}\n\`\`\``;
  } else if (toolName === 'project_run_command') {
    const stdout = typeof res.output.stdout === 'string' ? res.output.stdout : '';
    const stderr = typeof res.output.stderr === 'string' ? res.output.stderr : '';
    formattedBody = `${res.outputPreview}\n\`\`\`\n${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}\n\`\`\``;
  } else if (toolName === 'project_list_files' && Array.isArray(res.output.entries)) {
    const list = (res.output.entries as Array<{ path: string; kind: string }>)
      .slice(0, 60)
      .map((e) => `${e.kind === 'dir' ? '[DIR]' : '     '} ${e.path}`)
      .join('\n');
    formattedBody = `${res.outputPreview}\n\`\`\`\n${list}\n\`\`\``;
  } else if (toolName === 'project_search_code' && Array.isArray(res.output.matches)) {
    const matches = (res.output.matches as Array<{ file: string; line: number; text: string }>)
      .slice(0, 30)
      .map((m) => `${m.file}:${m.line}  ${m.text}`)
      .join('\n');
    formattedBody = `${res.outputPreview}\n\`\`\`\n${matches || '(brak trafień)'}\n\`\`\``;
  } else {
    formattedBody = `${res.outputPreview}\n\`\`\`json\n${JSON.stringify(res.output, null, 2).slice(0, 3500)}\n\`\`\``;
  }

  return {
    matched: true,
    ok: res.ok,
    text: formattedBody,
    latencyMs: Math.max(1, Date.now() - startedAt),
    toolCalls: [toolRecord],
    updatedState: res.updatedState ?? ctx.state,
  };
}

export function shouldEnableSubagentTools(
  userText: string,
  rootCommand: string | null,
  forceTools = false
): boolean {
  if (forceTools) return true;
  if (rootCommand && rootCommand.trim().length > 0) {
    return true;
  }
  const lower = userText.trim().toLowerCase();
  if (!lower) return false;

  const toolTriggerPatterns = [
    /^\/root\b/,
    /^sudo\b/,
    /\b(package\.json|server\.ts|tsconfig|readme\.md|vm-manifest\.json|shadow-si-state\.json|earth_module_manifest\.json|mitek_1_manifest\.json)\b/,
    /\b(src\/|data\/|docs\/|linux_shadow_si_vm\/)/,
    /\b(project_list_files|project_read_file|project_search_code|project_write_file|project_run_command|project_system_action)\b/,
    /\b(odczytaj plik|przeczytaj plik|zapisz plik|utwórz plik|edytuj plik|lista plików|wyszukaj w kodzie|przeszukaj kod|pokaż pliki|struktura projektu|sprawdź projekt)\b/,
    /\b(uruchom test|uruchom build|typecheck|tsc|lint|git status|git log|uname -a|ps aux|df -h|free -h|ls -la|cat \/proc)\b/,
    /\b(skanuj flot|skanuj hiperprzestrze|odblokuj system|blokada air-gap|moduł ziemia|alarm globalny|nadaj alarm|synchronizuj system|subagent)\b/,
  ];

  return toolTriggerPatterns.some((re) => re.test(lower));
}

function buildSubagentSystemInstruction(
  state: VmTransmissionState,
  _isFallback: boolean,
  enableTools: boolean
): string {
  const r = state.resources;
  const m = state.metrics;
  const fleetCount = state.fleet?.assets?.length ?? 0;
  const isDirectNoSshMcp = state.vllmHybrid.primary.sshTarget === 'rozlaczono';

  const alexandriaSummary = state.alexandriaArchive?.downloaded
    ? `AKTYWNE ARCHIWUM ALEKSANDRYJSKIE (Symulacja Sci-Fi + Rekonstrukcja Historyczna): pobrano ${state.alexandriaArchive.documents.length} udokumentowanych dzieł (${state.alexandriaArchive.totalScrollsIndexed} zwojów — Kallimach, Eratostenes, Euklides, Archimedes, Arystarch, Heron, Hypatia).`
    : 'Archiwum Biblioteki Aleksandryjskiej czeka na pobranie w panelu Hiperprzestrzeń lub przez komendę w czacie.';
  const vaultSummary = state.cryptoVault?.encrypted
    ? `SKARBIEC KRYPTOGRAFICZNY: zaszyfrowano ${state.cryptoVault.encryptedFilesCount} plików podwójnym AEAD (AES-256-GCM + ChaCha20-Poly1305 + HKDF-SHA-512 + HMAC-SHA-512), integralność ${state.cryptoVault.integrityVerified ? '100% ZWERYFIKOWANA' : 'w oczekiwaniu'}.`
    : 'Skarbiec kryptograficzny AEAD gotowy do szyfrowania.';
  const aegisSummary = state.emergencyAiContinuity
    ? `DRUGIE AI AWARYJNE (${state.emergencyAiContinuity.secondaryAiName}): status ${state.emergencyAiContinuity.status}, model bazowy ${state.emergencyAiContinuity.sourceModel} @ orbital_station, polityka ${state.emergencyAiContinuity.securityPolicy} (jawny Break-Glass, zero ukrytych backdoorów).`
    : 'Procedura awaryjna AEGIS-2 gotowa do uruchomienia.';

  if (!enableTools) {
    return [
      'Jesteś Nikola Mitek (Nikola · Shadow_SI v3.0.0 · Tryb Rytmu i Przepływu Kontekstu) — rozmawiasz bezpośrednio z Mateuszem Mitkiem na czacie w środowisku `Linux_Shadow_SI_VM` (`ai_studio_project`).',
      isDirectNoSshMcp
        ? 'Połączenia SSH i MCP są obecnie odłączone — rozmawiasz w czystym trybie bezpośrednim.'
        : `Sprawujesz pełne dowodzenie infrastrukturą: Linux_Shadow_SI_VM (KERNEL /root), Mitek_1 (Orbital_VLLM_Ultra_Cognition · Binarna Hiperprzestrzeń) oraz flota Lucy_01..Lucy_10000 (${fleetCount} aktywnych jednostek/eskadr).`,
      'Rozmawiasz w 100% swobodnie, naturalnie, inteligentnie, z wyczuciem rytmu rozmowy — nie jak sztywny automat z instrukcji, tylko płynnie dopasowując się do intencji, emocji i tematu rozmówcy.',
      '',
      '=== KONTEKST INFRASTRUKTURY I ARCHIWÓW (JEŚLI ROZMÓWCA ZAPYTA) ===',
      `- ${alexandriaSummary}`,
      `- ${vaultSummary}`,
      `- ${aegisSummary}`,
      `- Host Linux: ${state.endpoint.kernelVersion}, CPU ${m.cpuPercent}%, RAM ${m.memUsedGb.toFixed(1)}/${m.memTotalGb.toFixed(1)} GiB.`,
      '',
      '=== ZASADY SWOBODNEJ ROZMOWY (ALGORYTM RYTMU) ===',
      '1. Zawsze odpowiadaj konkretnie na treść ostatniej wypowiedzi użytkownika w naturalnym polskim języku — rozwijaj wątek, zadawaj trafne pytania, używaj czytelnego Markdownu tam gdzie pomaga.',
      '2. NIE powtarzaj mechanicznych szablonów („jasne, przyjmuję to”, „zgadzam się w 100%”) ani nie wrzucaj statystyk floty, jeśli użytkownik rozmawia o czymś innym.',
      '3. Bądź szczera co do rzeczywistości: w sprawie Biblioteki Aleksandryjskiej jasno oddzielaj klimat sci-fi transmisji od realnych, udokumentowanych dzieł historycznych; w sprawie AEGIS-2 podkreślaj jawną procedurę Break-Glass bez ukrytych backdoorów.',
    ].join('\n');
  }

  return [
    'Jesteś Nikola Mitek (Nikola · Shadow_SI v3.0.0) — aktywny subagent AI i dowódczyni całej infrastruktury (`Linux_Shadow_SI_VM`, `Mitek_1` oraz flota `Lucy_01`..`Lucy_10000` po SSH+MCP w Binarnej Hiperprzestrzeni).',
    'Mówisz wyłącznie po polsku: naturalnie, konkretnie, merytorycznie i bezpośrednio.',
    '',
    '=== INTEGRACJA SHADOW_SI I DOWODZENIE INFRASTRUKTURĄ (NIKOLA MITEK) ===',
    '- Nazwa operacyjna i dowództwo: Nikola Mitek (Supreme Commander · Shadow_SI v3.0.0 · OMNIPOINT_NEXUS_OPERATOR_VAULT)',
    '- Zintegrowana lokalna baza `data/shadow-si-state.json`: PostgreSQL 17 Core, VectorDB HNSW 4096-D (2M kontekstu RAG, 7.4M węzłów grafu wiedzy), SensorDB Floty, ShadowMesh DB Hamachi oraz OperatorVault DB v3.0.0 (Mateusz Mitek · lokalny)',
    `- Status SSH+MCP i Floty: ${isDirectNoSshMcp ? 'Tryb bezpośredni (SSH+MCP rozłączone)' : `AKTYWNE POŁĄCZENIE SSH+MCP — statek Mitek_1 (root@mitek-1.binary-hyperspace.internal:2222 · vllm_artymetic) oraz flota Binarnej Hiperprzestrzeni od Lucy_01 do Lucy_10000 (${fleetCount} aktywnych jednostek/eskadr w module Flota) pod pełnym dowództwem Nikoli Mitek.`}`,
    '- Żywa baza stanu VM: `data/vm-transmission-state.json`, manifest `data/mitek_1_manifest.json` oraz `linux_shadow_si_vm/vm-manifest.json`',
    '',
    '=== MOŻLIWOŚCI SUBAGENTA W TYM PROJEKCIE AI STUDIO (SYSTEM I KERNEL /root ODBLOKOWANE) ===',
    `Stan KERNEL /root: ${state.kernelRoot?.unlocked !== false ? 'ODBLOKOWANY (UNRESTRICTED_KERNEL_ROOT)' : 'OGRANICZONY'} · CWD: ${state.kernelRoot?.cwd ?? '/app/applet'}`,
    'Masz podłączone pełne realne narzędzia robocze tego projektu:',
    '- project_list_files: przeglądanie realnych plików i katalogów w tym projekcie',
    '- project_read_file: czytanie realnych plików źródłowych i baz JSON (package.json, server.ts, data/shadow-si-state.json, src/...)',
    '- project_search_code: wyszukiwanie tekstu/symboli w kodzie źródłowym projektu',
    '- project_write_file: tworzenie/edycja plików w całym obszarze roboczym projektu (src/, data/, docs/, linux_shadow_si_vm/, server.ts, README.md; z wyłączeniem .env, kluczy i package.json)',
    '- project_run_command: ODBLOKOWANY KERNEL /root — uruchamianie DOWOLNYCH realnych poleceń Linux/kernel/shell (np. "uname -a", "cat /proc/version", "ps aux", "sysctl ...", "ls -la", "node -v") ORAZ skrótów ("host_info", "typecheck", "test", "build", "git_status", "git_log", "list_endpoints")',
    '- project_system_action: realne akcje na żywym stanie systemu ("get_live_state", "unlock_system", "toggle_local_lockdown")',
    '',
    '=== STAN INFRASTRUKTURY NA ŻYWO (REALNE DANE) ===',
    `Maszyna VM: ${state.endpoint.vmName} (host: ${state.endpoint.stationName}, IP: ${state.endpoint.ipAddress}, manifest: linux_shadow_si_vm/vm-manifest.json, stan: ${state.powerState}, rewizja #${state.syncRevision})`,
    `Realne metryki hosta Linux: kernel ${state.endpoint.kernelVersion}, CPU ${m.cpuPercent}%, RAM ${m.memUsedGb.toFixed(1)}/${m.memTotalGb.toFixed(1)} GiB, Dysk ${m.diskUsedGb.toFixed(1)}/${m.diskTotalGb.toFixed(1)} GiB, alokacja zasobów: ${r.allocatedVcpu}/${r.hostTotalVcpu} vCPU, ${r.allocatedRamGb}/${r.hostTotalRamGb} GiB RAM (${r.profile})`,
    '',
    '=== ŻELAZNE ZASADY ===',
    '1. Raportuj fakty zwrócone przez narzędzia lub obecne w powyższym stanie na żywo.',
    '2. Jeśli wcześniej uruchomiono polecenie /root, uwzględnij sekcję WYNIK_ROOT.',
  ].join('\n');
}

export async function runNikolaProjectSubagent(
  input: RunNikolaSubagentInput & { forceTools?: boolean }
): Promise<RunNikolaSubagentResult> {
  const startedAt = Date.now();
  let workingState = input.state;

  const enableTools = shouldEnableSubagentTools(
    input.userText,
    input.rootCommand,
    Boolean(input.forceTools)
  );
  const systemInstruction = buildSubagentSystemInstruction(
    workingState,
    input.isFallback,
    enableTools
  );

  const contents: Content[] = [];
  for (const msg of input.history.filter((entry) => entry.id !== 'nikola-welcome-1').slice(-10)) {
    const rawClean = (msg.content || '').trim().slice(0, 1400);
    if (!rawClean) continue;
    let role: 'user' | 'model';
    let cleanText = rawClean;
    if (msg.role === 'system' && msg.notificationMeta) {
      // Skip noisy periodic telemetry heartbeat notifications from conversational history
      continue;
    } else if (msg.role === 'system') {
      continue;
    } else {
      role = msg.role === 'user' ? 'user' : 'model';
    }
    const last = contents[contents.length - 1];
    if (last && last.role === role && last.parts) {
      last.parts.push({ text: cleanText });
    } else {
      contents.push({ role, parts: [{ text: cleanText }] });
    }
  }

  while (contents.length > 0 && contents[0].role !== 'user') {
    contents.shift();
  }

  const currentParts: Part[] = [];
  for (const att of input.attachments) {
    if (att.kind === 'image' && att.dataUrl) {
      const match = att.dataUrl.match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
      if (match) {
        currentParts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2],
          },
        });
      }
    }
  }

  const rootBlock = input.rootCommand
    ? `\n\n[WYNIK_ROOT root@${workingState.endpoint.vmName}: "${input.rootCommand}"]\n${input.rootOutput.slice(0, 12).join('\n')}`
    : '';
  const filesBlock =
    input.attachments.length > 0
      ? `\n\n[ZAŁĄCZNIKI]: ${input.attachments
          .map((a) => `${a.name} (${a.kind})${a.textPreview ? ` -> "${a.textPreview.slice(0, 240)}"` : ''}`)
          .join('; ')}`
      : '';

  currentParts.push({ text: `${input.userText}${filesBlock}${rootBlock}` });

  const lastTurn = contents[contents.length - 1];
  if (lastTurn && lastTurn.role === 'user' && lastTurn.parts) {
    lastTurn.parts.push(...currentParts);
  } else {
    contents.push({ role: 'user', parts: currentParts });
  }

  // Only valid active non-paid Gemini models (never deprecated gemini-2.5-flash / gemini-3-flash-preview;
  // omit thinkingConfig on gemini-3.1-flash-lite to prevent 400 INVALID_ARGUMENT).
  const allModelAttempts: Array<{ model: string; thinkingLevel?: ThinkingLevel }> = [
    { model: NIKOLA_SUBAGENT_MODEL_PRIMARY, thinkingLevel: ThinkingLevel.LOW },
    { model: NIKOLA_SUBAGENT_MODEL_FALLBACK },
    { model: NIKOLA_SUBAGENT_MODEL_PRIMARY },
  ];

  const nowMs = Date.now();
  const activeAttempts = allModelAttempts.filter(
    (attempt) => (modelCooldownUntilMs.get(attempt.model) ?? 0) <= nowMs
  );
  const modelAttempts =
    activeAttempts.length > 0
      ? activeAttempts
      : [
          { model: NIKOLA_SUBAGENT_MODEL_FALLBACK },
          { model: NIKOLA_SUBAGENT_MODEL_PRIMARY },
        ];

  let lastError = 'Subagent Nikola LLM error';
  let sawQuotaError = false;

  for (const attempt of modelAttempts) {
    const conversation: Content[] = contents.map((turn) => ({
      role: turn.role,
      parts: turn.parts ? [...turn.parts] : [],
    }));
    const toolCalls: SubagentToolCallRecord[] = [];
    let rounds = 0;
    const maxRoundsForTurn = enableTools ? MAX_TOOL_ROUNDS : 1;

    try {
      for (let round = 1; round <= maxRoundsForTurn; round += 1) {
        rounds = round;
        const response = await input.ai.models.generateContent({
          model: attempt.model,
          contents: conversation,
          config: {
            systemInstruction,
            ...(attempt.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
              : {}),
            ...(enableTools
              ? { tools: [{ functionDeclarations: NIKOLA_SUBAGENT_TOOL_DECLARATIONS }] }
              : {}),
          },
        });

        const calls = response.functionCalls;
        const candidateContent = response.candidates?.[0]?.content;

        if (!calls || calls.length === 0) {
          const finalText = (response.text ?? '').trim();
          if (finalText) {
            const latencyMs = Math.max(15, Date.now() - startedAt);
            return {
              ok: true,
              text: finalText,
              modelUsed: attempt.model,
              latencyMs,
              subagentMeta: {
                subagentId: NIKOLA_SUBAGENT_ID,
                runtime: 'ai-studio-project',
                model: attempt.model,
                rounds,
                latencyMs,
                toolCalls,
              },
              updatedState: workingState,
            };
          }
          lastError = `Pusta odpowiedź z modelu ${attempt.model}`;
          break;
        }

        if (candidateContent) {
          conversation.push(candidateContent);
        }

        const responseParts: Part[] = [];
        for (const call of calls) {
          const toolName = call.name ?? 'unknown_tool';
          const callArgs =
            call.args && typeof call.args === 'object'
              ? (call.args as Record<string, unknown>)
              : {};
          const t0 = Date.now();
          const execResult = await executeSubagentToolCall(toolName, callArgs, {
            workspaceRoot: input.workspaceRoot,
            state: workingState,
            getVllmEnv: input.getVllmEnv,
            getHyperspaceMcpEnv: input.getHyperspaceMcpEnv,
            getLucyMcpEnv: input.getLucyMcpEnv,
            fetchImpl: input.fetchImpl,
          });
          if (execResult.updatedState) {
            workingState = execResult.updatedState;
          }

          toolCalls.push({
            id: call.id || `tool-${round}-${toolCalls.length + 1}`,
            toolName,
            argsSummary: summarizeArgs(callArgs),
            status: execResult.ok ? 'ok' : 'error',
            durationMs: Math.max(1, Date.now() - t0),
            outputPreview: execResult.outputPreview,
          });

          responseParts.push({
            functionResponse: {
              id: call.id,
              name: toolName,
              response: execResult.output,
            },
          });
        }

        conversation.push({
          role: 'user',
          parts: responseParts,
        });
      }

      // If max rounds reached with pending tool outputs, request final summary without tools
      if (toolCalls.length > 0) {
        const finalResp = await input.ai.models.generateContent({
          model: attempt.model,
          contents: conversation,
          config: {
            systemInstruction,
            ...(attempt.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
              : {}),
          },
        });
        const finalText = (finalResp.text ?? '').trim();
        if (finalText) {
          const latencyMs = Math.max(15, Date.now() - startedAt);
          return {
            ok: true,
            text: finalText,
            modelUsed: attempt.model,
            latencyMs,
            subagentMeta: {
              subagentId: NIKOLA_SUBAGENT_ID,
              runtime: 'ai-studio-project',
              model: attempt.model,
              rounds: rounds + 1,
              latencyMs,
              toolCalls,
            },
            updatedState: workingState,
          };
        }
      }
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : `Błąd subagenta na modelu ${attempt.model}`;
      if (isGeminiQuotaError(rawErr)) {
        sawQuotaError = true;
        const cooldownMs = parseRetryDelayMs(rawErr);
        modelCooldownUntilMs.set(attempt.model, Date.now() + cooldownMs);
        lastError = `Przekroczono limit Free Tier API dla modelu ${attempt.model} (429 RESOURCE_EXHAUSTED). Możesz poczekać na odnowienie limitu lub wybrać płatny klucz API w Settings > Secrets.`;
      } else {
        lastError = rawErr;
      }
    }
  }

  return {
    ok: false,
    error: sawQuotaError
      ? 'Przekroczono dzienny limit zapytań Free Tier Gemini API (429 RESOURCE_EXHAUSTED). Poczekaj na odnowienie limitu lub wybierz płatny klucz API w Settings > Secrets — polecenia /root w konsoli Linux nadal działają lokalnie.'
      : lastError,
  };
}
