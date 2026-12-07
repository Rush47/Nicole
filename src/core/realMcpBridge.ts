import { isSafeServerEndpointUrl } from './vllmHybrid';

export interface McpToolCallOptions {
  endpointUrl?: string;
  apiKey?: string;
  toolName: string;
  args?: Record<string, unknown>;
  timeoutMs?: number;
  airGapActive?: boolean;
  fetchImpl?: typeof fetch;
}

export interface McpToolCallResult<T = unknown> {
  ok: boolean;
  configured: boolean;
  data?: T;
  latencyMs?: number;
  error?: string;
}

/**
 * Calls a real MCP (Model Context Protocol) JSON-RPC 2.0 server over HTTPS/HTTP.
 * Never fabricates or mocks data when the endpoint is missing or unreachable.
 */
export async function callRealMcpTool<T = unknown>(
  opts: McpToolCallOptions
): Promise<McpToolCallResult<T>> {
  if (opts.airGapActive) {
    return {
      ok: false,
      configured: Boolean(opts.endpointUrl?.trim()),
      error:
        'Tryb Flota lokalnie (Air-Gap) jest aktywny — zewnętrzne zapytania MCP są zablokowane przez firewall.',
    };
  }

  const rawUrl = opts.endpointUrl?.trim() ?? '';
  if (!rawUrl) {
    return {
      ok: false,
      configured: false,
      error: `Brak skonfigurowanego realnego endpointu MCP dla narzędzia ${opts.toolName}.`,
    };
  }

  if (!isSafeServerEndpointUrl(rawUrl)) {
    return {
      ok: false,
      configured: false,
      error: `Zablokowano niebezpieczny lub nieprawidłowy adres MCP: ${rawUrl}`,
    };
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      configured: true,
      error: 'Brak obsługi fetch w środowisku uruchomieniowym.',
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 6000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (opts.apiKey?.trim()) {
      headers.Authorization = `Bearer ${opts.apiKey.trim()}`;
    }

    const rpcBody = {
      jsonrpc: '2.0',
      id: `mcp-${Date.now().toString(36)}`,
      method: 'tools/call',
      params: {
        name: opts.toolName,
        arguments: opts.args ?? {},
      },
    };

    const res = await fetchFn(rawUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(rpcBody),
      signal: controller.signal,
    });

    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        latencyMs,
        error: `Serwer MCP (${rawUrl}) zwrócił HTTP ${res.status}.`,
      };
    }

    const payload = (await res.json()) as {
      result?: unknown;
      error?: { message?: string; code?: number };
    };

    if (payload?.error) {
      return {
        ok: false,
        configured: true,
        latencyMs,
        error: `Błąd MCP (${opts.toolName}): ${payload.error.message || 'nieznany błąd'}`,
      };
    }

    // Standard MCP tools/call returns result.structuredContent or result.content[0].text (JSON)
    const rawResult = payload?.result as
      | {
          structuredContent?: unknown;
          content?: Array<{ type?: string; text?: string }>;
        }
      | undefined;

    if (rawResult && typeof rawResult === 'object') {
      if (rawResult.structuredContent !== undefined) {
        return { ok: true, configured: true, latencyMs, data: rawResult.structuredContent as T };
      }
      if (Array.isArray(rawResult.content)) {
        const textChunk = rawResult.content.find(
          (c) => c && typeof c.text === 'string' && c.text.trim()
        )?.text;
        if (textChunk) {
          try {
            return { ok: true, configured: true, latencyMs, data: JSON.parse(textChunk) as T };
          } catch {
            return { ok: true, configured: true, latencyMs, data: { text: textChunk } as T };
          }
        }
      }
    }

    return { ok: true, configured: true, latencyMs, data: (payload?.result ?? payload) as T };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Przekroczono limit czasu połączenia z MCP (${rawUrl}).`
          : err.message
        : 'Błąd sieci przy połączeniu z MCP.';
    return {
      ok: false,
      configured: true,
      latencyMs,
      error: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}
