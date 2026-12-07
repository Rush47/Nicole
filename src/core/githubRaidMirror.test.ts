import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  applyGithubConfigPatch,
  createInitialGithubSyncState,
  createInitialRaidMirrorState,
  createInitialVmNexusNodes,
  spawnVmNexusNodeInState,
  updateVmNexusNodeModeInState,
} from './githubRaidMirror.ts';
import {
  syncRaid1MirrorToMitek1OnDisk,
  verifyRaid1MirrorIntegrityOnDisk,
} from './githubRaidMirrorServer.ts';
import { createInitialVmState } from './vmEngine.ts';

test('Linux_Shadow_SI_VM host is migrated to spaceship Mitek_1 with identical interface bridge', () => {
  const state = createInitialVmState('2026-12-07T03:00:00.000Z');
  assert.equal(state.endpoint.stationName, 'Mitek_1');
  assert.equal(state.endpoint.vmName, 'Linux_Shadow_SI_VM');
  assert.equal(state.endpoint.ipAddress, '127.0.0.1');
  assert.equal(state.endpoint.remoteWsUrl, 'ws://localhost:3000/ws/live-transmission');
  assert.ok(state.endpoint.engineName.includes('Unreal Engine 5.6 Enterprise Apex'));
  assert.ok(state.endpoint.engineName.includes('Mitek_1'));
});

test('createInitialRaidMirrorState populates 6 VM_Nexus_Core nodes including Linux_Shadow_SI_VM and 1:1 RAID-1 legs on Mitek_1', () => {
  const nodes = createInitialVmNexusNodes('2026-12-07T03:00:00.000Z', 8, 32, 512);
  assert.equal(nodes.length, 6);
  assert.equal(nodes[0]?.id, 'Linux_Shadow_SI_VM');
  assert.ok(nodes.some((n) => n.id === 'VM_Mitek_1_Mirror_RAID1'));
  assert.ok(nodes.some((n) => n.id === 'VM_Mitek_1_Core'));
  assert.ok(nodes.some((n) => n.id === 'VM_Shadow_01'));
  assert.ok(nodes.some((n) => n.id === 'VM_Shadow_02'));
  assert.ok(nodes.some((n) => n.id === 'VM_Lucy_Mesh_01_10000'));

  const raid = createInitialRaidMirrorState('2026-12-07T03:00:00.000Z', 8, 32, 512);
  assert.equal(raid.arrayName, '/dev/md0');
  assert.ok(raid.raidLevel.includes('RAID-1'));
  assert.equal(raid.syncPercent, 100);
  assert.equal(raid.primaryLeg.vmId, 'Linux_Shadow_SI_VM');
  assert.ok(raid.primaryLeg.hostLocation.includes('Mitek_1'));
  assert.equal(raid.mitek1MirrorLeg.vmId, 'VM_Mitek_1_Mirror_RAID1');
});

test('updateVmNexusNodeModeInState and spawnVmNexusNodeInState update VM_Nexus_Core nodes', () => {
  const base = createInitialVmState('2026-12-07T03:00:00.000Z');
  const updatedModeRes = updateVmNexusNodeModeInState(
    base,
    'Linux_Shadow_SI_VM',
    'SSH',
    '2026-12-07T03:01:00.000Z'
  );
  assert.equal(updatedModeRes.ok, true);
  if (!updatedModeRes.ok) return;
  const primaryVmNode = updatedModeRes.state.raidMirror.vmNodes.find(
    (n) => n.id === 'Linux_Shadow_SI_VM'
  );
  assert.equal(primaryVmNode?.mode, 'SSH');

  const spawnedRes = spawnVmNexusNodeInState(
    updatedModeRes.state,
    { mode: 'HYBRYDA SSH+MCP' },
    '2026-12-07T03:02:00.000Z'
  );
  assert.equal(spawnedRes.ok, true);
  assert.equal(spawnedRes.state.raidMirror.vmNodes.length, 7);
  assert.equal(spawnedRes.node.id, 'VM_Mitek_1_Mirror_07');
});

test('createInitialGithubSyncState and applyGithubConfigPatch configure repo Nicole', () => {
  const gh = createInitialGithubSyncState('2026-12-07T03:00:00.000Z', false, '');
  assert.equal(gh.repoName, 'Nicole');
  assert.equal(gh.secretEnvVarName, 'GITHUB_TOKEN');
  assert.equal(gh.syncMode, 'bidirectional');

  const base = createInitialVmState('2026-12-07T03:00:00.000Z');
  const patchedRes = applyGithubConfigPatch(
    base,
    {
      repoName: 'Nicole',
      owner: 'nikola-mitek',
      branch: 'main',
      syncMode: 'bidirectional',
      autoSyncOnSystemSync: true,
    },
    false,
    '2026-12-07T03:05:00.000Z'
  );
  assert.equal(patchedRes.ok, true);
  if (!patchedRes.ok) return;
  assert.equal(patchedRes.state.githubSync.owner, 'nikola-mitek');
  assert.equal(
    patchedRes.state.githubSync.remoteUrl,
    'https://github.com/nikola-mitek/Nicole.git'
  );
});

test('syncRaid1MirrorToMitek1OnDisk and verifyRaid1MirrorIntegrityOnDisk write and verify 1:1 mirror artifacts and inject Linux_Shadow_SI_VM when missing', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'raid1-mitek1-test-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'package.json'),
      JSON.stringify({ name: 'mitek-1-test' }),
      'utf8'
    );
    const base = createInitialVmState('2026-12-07T03:00:00.000Z');
    const legacyState = {
      ...base,
      raidMirror: {
        ...base.raidMirror,
        vmNodes: base.raidMirror.vmNodes.filter((n) => n.id !== 'Linux_Shadow_SI_VM'),
      },
    };
    const synced = syncRaid1MirrorToMitek1OnDisk(
      legacyState,
      tmpRoot,
      'Odświeżenie maszyn wirtualnych i dodanie Linux_Shadow_SI_VM',
      '2026-12-07T03:10:00.000Z'
    );
    assert.equal(synced.state.raidMirror.status, 'ACTIVE_SYNCED');
    assert.equal(synced.state.raidMirror.syncPercent, 100);
    assert.equal(synced.state.raidMirror.vmNodes[0]?.id, 'Linux_Shadow_SI_VM');
    assert.equal(synced.state.raidMirror.primaryLeg.vmId, 'Linux_Shadow_SI_VM');
    assert.ok(
      fs.existsSync(
        path.join(tmpRoot, 'linux_shadow_si_vm/mitek_1_raid1_mirror/mdstat_raid1.conf')
      )
    );

    const verified = verifyRaid1MirrorIntegrityOnDisk(
      synced.state,
      tmpRoot,
      '2026-12-07T03:11:00.000Z'
    );
    assert.equal(verified.ok, true);
    assert.equal(verified.state.raidMirror.status, 'VERIFIED_1TO1');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
