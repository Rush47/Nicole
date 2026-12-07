import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  executeSubagentToolCall,
  isAllowedWriteRelativePath,
  resolveSafeProjectPath,
} from './nikolaProjectSubagent.ts';
import { createInitialVmState } from './vmEngine.ts';

function makeTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nikola-subagent-test-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"test-proj"}\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET_KEY=topsecret\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'src', 'hello.ts'),
    'export const greeting = "Witaj w AI Studio";\n',
    'utf8'
  );
  return dir;
}

describe('Nikola AI Studio Project Subagent Tools & Security Boundaries', () => {
  it('blocks path traversal and sensitive files (.env, keys, .git, node_modules)', () => {
    const ws = makeTempWorkspace();
    try {
      assert.equal(resolveSafeProjectPath(ws, '../etc/passwd').ok, false);
      assert.equal(resolveSafeProjectPath(ws, '.env').ok, false);
      assert.equal(resolveSafeProjectPath(ws, '.env.local').ok, false);
      assert.equal(resolveSafeProjectPath(ws, 'certs/server.key').ok, false);
      assert.equal(resolveSafeProjectPath(ws, 'node_modules/pkg/index.js').ok, false);
      assert.equal(resolveSafeProjectPath(ws, 'src/hello.ts').ok, true);

      assert.equal(isAllowedWriteRelativePath('src/newFile.ts'), true);
      assert.equal(isAllowedWriteRelativePath('docs/notes.md'), true);
      assert.equal(isAllowedWriteRelativePath('README.md'), true);
      assert.equal(isAllowedWriteRelativePath('server.ts'), false);
      assert.equal(isAllowedWriteRelativePath('package.json'), false);
      assert.equal(isAllowedWriteRelativePath('.env'), false);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });

  it('lists, reads, searches, and writes real workspace files safely while hiding .env', async () => {
    const ws = makeTempWorkspace();
    const state = createInitialVmState('2026-12-07T00:00:00.000Z');
    const ctx = {
      workspaceRoot: ws,
      state,
      getVllmEnv: () => ({}),
      getHyperspaceMcpEnv: () => ({}),
      getLucyMcpEnv: () => ({}),
    };

    try {
      const listRes = await executeSubagentToolCall('project_list_files', { recursive: true }, ctx);
      assert.equal(listRes.ok, true);
      const entries = listRes.output.entries as Array<{ path: string }>;
      assert.ok(entries.some((e) => e.path === 'src/hello.ts'));
      assert.ok(!entries.some((e) => e.path.includes('.env')));

      const readRes = await executeSubagentToolCall(
        'project_read_file',
        { filePath: 'src/hello.ts' },
        ctx
      );
      assert.equal(readRes.ok, true);
      assert.ok(String(readRes.output.content).includes('Witaj w AI Studio'));

      const envRead = await executeSubagentToolCall(
        'project_read_file',
        { filePath: '.env' },
        ctx
      );
      assert.equal(envRead.ok, false);

      const searchRes = await executeSubagentToolCall(
        'project_search_code',
        { query: 'AI Studio' },
        ctx
      );
      assert.equal(searchRes.ok, true);
      assert.equal(searchRes.output.matchCount, 1);

      const writeOk = await executeSubagentToolCall(
        'project_write_file',
        { filePath: 'docs/subagent-report.md', content: '# Raport\nOK\n' },
        ctx
      );
      assert.equal(writeOk.ok, true);
      assert.equal(
        fs.readFileSync(path.join(ws, 'docs', 'subagent-report.md'), 'utf8'),
        '# Raport\nOK\n'
      );

      const writeDenied = await executeSubagentToolCall(
        'project_write_file',
        { filePath: 'package.json', content: '{}' },
        ctx
      );
      assert.equal(writeDenied.ok, false);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });

  it('enforces command allowlist and executes real host_info & live system actions', async () => {
    const ws = makeTempWorkspace();
    const state = createInitialVmState('2026-12-07T00:00:00.000Z');
    const ctx = {
      workspaceRoot: ws,
      state,
      getVllmEnv: () => ({}),
      getHyperspaceMcpEnv: () => ({}),
      getLucyMcpEnv: () => ({}),
    };

    try {
      const blockedCmd = await executeSubagentToolCall(
        'project_run_command',
        { command: 'rm -rf /' },
        ctx
      );
      assert.equal(blockedCmd.ok, false);

      const hostCmd = await executeSubagentToolCall(
        'project_run_command',
        { command: 'host_info' },
        ctx
      );
      assert.equal(hostCmd.ok, true);
      assert.ok(String(hostCmd.output.stdout).includes('nodeVersion'));

      const liveStateRes = await executeSubagentToolCall(
        'project_system_action',
        { action: 'get_live_state' },
        ctx
      );
      assert.equal(liveStateRes.ok, true);
      assert.equal(
        (liveStateRes.output.hyperspace as { transmissionsCount: number }).transmissionsCount,
        0
      );

      const lockdownRes = await executeSubagentToolCall(
        'project_system_action',
        { action: 'toggle_local_lockdown', lockdownActive: true },
        ctx
      );
      assert.equal(lockdownRes.ok, true);
      assert.equal(lockdownRes.updatedState?.localLockdown.active, true);

      // Direct command processor for Subagent Nikola Mitek
      const { runNikolaSubagentDirectCommand } = await import('./nikolaProjectSubagent.ts');
      const lsRes = await runNikolaSubagentDirectCommand('ls src', ctx);
      assert.equal(lsRes.matched, true);
      assert.equal(lsRes.ok, true);
      assert.ok(lsRes.text.includes('src/hello.ts'));
      assert.equal(lsRes.toolCalls[0].toolName, 'project_list_files');

      const readRes = await runNikolaSubagentDirectCommand('read src/hello.ts', ctx);
      assert.equal(readRes.matched, true);
      assert.equal(readRes.ok, true);
      assert.ok(readRes.text.includes('Witaj w AI Studio'));

      const envBlocked = await runNikolaSubagentDirectCommand('read .env', ctx);
      assert.equal(envBlocked.matched, true);
      assert.equal(envBlocked.ok, false);

      const searchRes = await runNikolaSubagentDirectCommand('search AI Studio', ctx);
      assert.equal(searchRes.matched, true);
      assert.equal(searchRes.ok, true);
      assert.ok(searchRes.text.includes('src/hello.ts'));

      const syncRes = await runNikolaSubagentDirectCommand('sync_system', ctx);
      assert.equal(syncRes.matched, true);
      assert.equal(syncRes.ok, true);
      assert.equal(syncRes.updatedState.hyperspace.earthModule?.relayCallsign, 'EARTH-MOD-01');

      const alarmRes = await runNikolaSubagentDirectCommand('alarm Test SOS z subagenta', {
        ...ctx,
        state: syncRes.updatedState,
      });
      assert.equal(alarmRes.matched, true);
      assert.equal(alarmRes.ok, true);
      assert.ok(alarmRes.text.includes('ALARM GLOBALNY'));
      assert.equal(alarmRes.updatedState.hyperspace.earthModule?.emergencyBroadcastsSent, 1);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });
});
