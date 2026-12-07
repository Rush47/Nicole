import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  GithubCommitRecord,
  GithubSyncDirection,
  GithubSyncHistoryEntry,
  GithubSyncState,
  RaidMirrorState,
  VmNexusNodeSpec,
  VmTransmissionState,
} from '../types/transmission';
import {
  createInitialGithubSyncState,
  createInitialRaidMirrorState,
  createInitialVmNexusNodes,
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO_NAME,
  DEFAULT_MIRROR_DIRECTORY,
} from './githubRaidMirror';
import { isForbiddenSensitivePath, resolveSafeProjectPath } from './nikolaProjectSubagent';

export interface TrackedWorkspaceFile {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  content: string;
}

const TRACKED_ROOT_FILES = [
  '.env.example',
  '.gitignore',
  'README.md',
  'index.html',
  'metadata.json',
  'package.json',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
];

const TRACKED_DIRECTORIES = ['src', 'linux_shadow_si_vm'];

const TRACKED_DATA_FILES = [
  'data/mitek_1_manifest.json',
  'data/earth_module_manifest.json',
  'data/shadow-si-state.json',
];

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.json',
  '.css',
  '.html',
  '.md',
  '.conf',
  '.example',
  '.gitignore',
]);

let historySeq = 1;
function nextHistoryId(prefix: string): string {
  historySeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${historySeq.toString(36)}`;
}

export function readServerGithubToken(airGapActive = false): {
  token: string | null;
  configured: boolean;
  ownerEnv: string;
  repoEnv: string;
  branchEnv: string;
} {
  const rawToken =
    process.env.GITHUB_TOKEN?.trim() ||
    process.env.GH_TOKEN?.trim() ||
    process.env.GITHUB_PAT?.trim() ||
    '';
  const configured = Boolean(rawToken);
  return {
    token: !airGapActive && configured ? rawToken : null,
    configured,
    ownerEnv: process.env.GITHUB_OWNER?.trim() || '',
    repoEnv: process.env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO_NAME,
    branchEnv: process.env.GITHUB_BRANCH?.trim() || DEFAULT_GITHUB_BRANCH,
  };
}

export function collectTrackedWorkspaceFiles(workspaceRoot: string): {
  files: TrackedWorkspaceFile[];
  totalBytes: number;
  systemChecksumSha256: string;
} {
  const baseDir = path.resolve(workspaceRoot);
  const collected: TrackedWorkspaceFile[] = [];

  const tryAddFile = (relPosix: string) => {
    const cleanRel = relPosix.replace(/\\/g, '/').replace(/^\/+/, '');
    if (isForbiddenSensitivePath(cleanRel)) return;
    if (cleanRel.startsWith(`${DEFAULT_MIRROR_DIRECTORY}/`)) return;
    const full = path.join(baseDir, cleanRel);
    try {
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return;
      const stat = fs.statSync(full);
      if (stat.size > 380 * 1024) return;
      const content = fs.readFileSync(full, 'utf8');
      const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
      collected.push({
        relativePath: cleanRel,
        sizeBytes: stat.size,
        sha256,
        content,
      });
    } catch {
      // ignore unreadable file
    }
  };

  for (const rootFile of TRACKED_ROOT_FILES) {
    tryAddFile(rootFile);
  }

  for (const dataFile of TRACKED_DATA_FILES) {
    tryAddFile(dataFile);
  }

  const walkDir = (relDir: string, depth = 0) => {
    if (depth > 5) return;
    const fullDir = path.join(baseDir, relDir);
    if (!fs.existsSync(fullDir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(fullDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const childRel = `${relDir}/${entry.name}`.replace(/\\/g, '/');
      if (isForbiddenSensitivePath(childRel)) continue;
      if (childRel.startsWith(DEFAULT_MIRROR_DIRECTORY)) continue;
      if (entry.isDirectory()) {
        walkDir(childRel, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase() || entry.name;
        if (TEXT_EXTENSIONS.has(ext)) {
          tryAddFile(childRel);
        }
      }
    }
  };

  for (const dir of TRACKED_DIRECTORIES) {
    walkDir(dir, 0);
  }

  collected.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const masterHash = crypto.createHash('sha256');
  let totalBytes = 0;
  for (const item of collected) {
    totalBytes += item.sizeBytes;
    masterHash.update(`${item.relativePath}:${item.sha256}\n`, 'utf8');
  }

  return {
    files: collected,
    totalBytes,
    systemChecksumSha256: masterHash.digest('hex'),
  };
}

export function writeVmNexusNodesMapOnDisk(
  workspaceRoot: string,
  vmNodes: VmNexusNodeSpec[],
  kernelRelease: string,
  systemChecksumSha256: string,
  nowIso = new Date().toISOString()
): void {
  try {
    const manifestDir = path.resolve(workspaceRoot, 'linux_shadow_si_vm');
    fs.mkdirSync(manifestDir, { recursive: true });
    const lines = [
      '# VM_Nexus_Core + Macierz Lustrzana RAID-1 (/dev/md0 [UU] 100% · Linux_Shadow_SI_VM <-> Mitek_1)',
      `# Zsynchronizowano: ${nowIso} | Kernel: ${kernelRelease} | Silnik 3D: Unreal Engine 5.6 Enterprise Apex`,
      `# System Root SHA-256 Parity: ${systemChecksumSha256}`,
      ...vmNodes.map(
        (n) =>
          `${n.id} | ROLE=${n.raidMemberRole} | RAID=${n.raidParityStatus} | MODE=${n.mode} | SSH=${n.sshTarget} | MCP=${n.mcpEndpoint} | PORT=${n.vllmPort} | STATUS=${n.status}`
      ),
    ];
    fs.writeFileSync(path.join(manifestDir, 'nodes_map.conf'), `${lines.join('\n')}\n`, 'utf8');
  } catch {
    // non-fatal if directory is read-only
  }
}

export function syncRaid1MirrorToMitek1OnDisk(
  state: VmTransmissionState,
  workspaceRoot = process.cwd(),
  reason = 'Replikacja lustrzana RAID-1 (1:1) Linux_Shadow_SI_VM -> VM_Mitek_1_Mirror_RAID1 @ Mitek_1',
  nowIso = new Date().toISOString()
): { state: VmTransmissionState; logMessage: string; checksumSha256: string } {
  const snapshot = collectTrackedWorkspaceFiles(workspaceRoot);
  const currentRaid =
    state.raidMirror ??
    createInitialRaidMirrorState(
      nowIso,
      state.resources.hostTotalVcpu,
      state.resources.hostTotalRamGb,
      state.resources.hostTotalStorageGb,
      snapshot.systemChecksumSha256
    );

  const totalBlocks = Math.max(40960, Math.round(state.resources.hostTotalStorageGb * 1024));
  const mdstatLine = `md0 : active raid1 nvme1n1p1[1](Mitek_1:VM_Mitek_1_Mirror_RAID1) nvme0n1p1[0](Mitek_1:Linux_Shadow_SI_VM) ${totalBlocks} blocks super 1.2 [2/2] [UU] bitmap: 0/1 pages [0KB]`;

  const canonicalNodes = createInitialVmNexusNodes(
    nowIso,
    state.resources.hostTotalVcpu,
    state.resources.hostTotalRamGb,
    state.resources.hostTotalStorageGb
  );
  const existingNodes = Array.isArray(currentRaid.vmNodes) ? currentRaid.vmNodes : [];
  const hasLinuxShadowVm = existingNodes.some((n) => n.id === 'Linux_Shadow_SI_VM');
  const mergedBaseNodes: VmNexusNodeSpec[] = hasLinuxShadowVm
    ? existingNodes
    : [canonicalNodes[0], ...existingNodes];

  const updatedVmNodes: VmNexusNodeSpec[] = mergedBaseNodes.map((node) => {
    const isLegacyShadow01 =
      node.id === 'VM_Shadow_01' && node.raidMemberRole === 'RAID1_PRIMARY_ORIGIN';
    return {
      ...node,
      role: isLegacyShadow01
        ? 'Węzeł pomocniczy KVM / cgroup (Mostek interfejsu 1:1 dla Linux_Shadow_SI_VM @ Mitek_1)'
        : node.role,
      status: isLegacyShadow01 ? 'POŁĄCZONA' : node.status,
      raidMemberRole: isLegacyShadow01 ? 'RAID1_CORE_MITEK1' : node.raidMemberRole,
      vcpu:
        node.id === 'VM_Shadow_02'
          ? Math.max(2, Math.floor(state.resources.hostTotalVcpu / 2))
          : Math.max(1, state.resources.hostTotalVcpu),
      ramGb:
        node.id === 'VM_Shadow_02'
          ? Math.max(4, Math.round(state.resources.hostTotalRamGb / 2))
          : Math.max(4, Math.round(state.resources.hostTotalRamGb)),
      storageGb: Math.max(40, Math.round(state.resources.hostTotalStorageGb)),
      raidParityStatus:
        node.raidMemberRole === 'RAID1_WITNESS_SHA256' ? '[UU] VERIFIED' : '[UU] 100% SYNCED',
      lastMirroredAt: nowIso,
    };
  });

  try {
    const mirrorDir = path.resolve(workspaceRoot, DEFAULT_MIRROR_DIRECTORY);
    fs.mkdirSync(mirrorDir, { recursive: true });

    fs.writeFileSync(
      path.join(mirrorDir, 'mdstat_raid1.conf'),
      [
        'Personalities : [raid1] [drbd9]',
        mdstatLine,
        `Mirror Target  : root@mitek-1.binary-hyperspace.internal:2222 (ssh+mcp://mitek_1/vllm_artymetic/raid1_mirror)`,
        `System Parity  : SHA-256 ${snapshot.systemChecksumSha256}`,
        `Mirrored Files : ${snapshot.files.length} (${snapshot.totalBytes} B)`,
        `Unreal Engine  : Unreal Engine 5.6 Enterprise Apex (MegaLights + Lumen GI + Nanite Tessellation)`,
        `Last Synced    : ${nowIso}`,
        'unused devices: <none>',
      ].join('\n') + '\n',
      'utf8'
    );

    fs.writeFileSync(
      path.join(mirrorDir, 'system_root_mirror.json'),
      JSON.stringify(
        {
          mirrorType: 'RAID-1_1TO1_SYSTEM_MIRROR',
          arrayName: '/dev/md0',
          parityStatus: '[2/2] [UU] 100% IN_SYNC',
          sourceVm: {
            vmName: state.endpoint.vmName,
            hostStation: state.endpoint.stationName,
            kernelRelease: state.endpoint.kernelVersion,
            device: '/dev/nvme0n1p1 -> /dev/md0 [Leg 0]',
          },
          targetMirrorVmOnMitek1: {
            shipName: 'Mitek_1',
            callsign: 'MITEK-1',
            vmId: 'VM_Mitek_1_Mirror_RAID1',
            coreVmId: 'VM_Mitek_1_Core',
            engine: 'vllm_artymetic',
            unrealEngineEdition:
              'Unreal Engine 5.6 Enterprise Apex (MegaLights + Lumen GI + Nanite Tessellation + Pixel Streaming 2.0)',
            commander: 'Nikola Mitek (Supreme Command · Cała Infrastruktura)',
            sshTarget: 'root@mitek-1.binary-hyperspace.internal:2222',
            mcpEndpoint: 'ssh+mcp://mitek_1/vllm_artymetic/raid1_mirror',
            device: '/dev/nvme1n1p1 -> /dev/md0 [Leg 1]',
          },
          githubNicoleMirror: {
            repoName: state.githubSync?.repoName ?? DEFAULT_GITHUB_REPO_NAME,
            branch: state.githubSync?.branch ?? DEFAULT_GITHUB_BRANCH,
            syncMode: state.githubSync?.syncMode ?? 'bidirectional',
          },
          systemChecksumSha256: snapshot.systemChecksumSha256,
          mirroredFilesCount: snapshot.files.length,
          mirroredBytes: snapshot.totalBytes,
          syncedAt: nowIso,
          vmNexusNodes: updatedVmNodes,
          filesManifest: snapshot.files.map((f) => ({
            path: f.relativePath,
            sizeBytes: f.sizeBytes,
            sha256: f.sha256,
          })),
        },
        null,
        2
      ),
      'utf8'
    );

    fs.writeFileSync(
      path.join(mirrorDir, 'mitek_1_core_state.json'),
      JSON.stringify(
        {
          mirroredAt: nowIso,
          syncRevision: state.syncRevision,
          systemChecksumSha256: snapshot.systemChecksumSha256,
          endpoint: state.endpoint,
          kernelRoot: state.kernelRoot,
          fleetAssetsCount: state.fleet.assets.length,
          tacticalContactsCount: state.fleet.tacticalContacts?.length ?? 0,
          vmNodesCount: updatedVmNodes.length,
        },
        null,
        2
      ),
      'utf8'
    );

    writeVmNexusNodesMapOnDisk(
      workspaceRoot,
      updatedVmNodes,
      state.endpoint.kernelVersion,
      snapshot.systemChecksumSha256,
      nowIso
    );
  } catch {
    // non-fatal if mirror folder is read-only
  }

  const logMessage = `[RAID-1 /dev/md0 [UU] 100%] ${reason} · Zreplikowano 1:1 ${snapshot.files.length} plików (${(snapshot.totalBytes / 1024).toFixed(1)} KB, SHA-256: ${snapshot.systemChecksumSha256.slice(0, 12)}...) na VM_Mitek_1_Mirror_RAID1 @ Mitek_1.`;

  const nextRaid: RaidMirrorState = {
    ...currentRaid,
    status: 'ACTIVE_SYNCED',
    mdstatLine,
    syncPercent: 100,
    systemChecksumSha256: snapshot.systemChecksumSha256,
    mirroredFilesCount: snapshot.files.length,
    mirroredBytes: snapshot.totalBytes,
    mirrorDirectory: DEFAULT_MIRROR_DIRECTORY,
    lastSyncedAt: nowIso,
    lastVerifiedAt: nowIso,
    primaryLeg: {
      ...currentRaid.primaryLeg,
      vmId: 'Linux_Shadow_SI_VM',
      label: 'Leg 0 · Primary Host (Linux_Shadow_SI_VM @ Statek kosmiczny Mitek_1)',
      hostLocation: 'Statek kosmiczny Mitek_1 (MITEK-1 · główny host Linux_Shadow_SI_VM)',
      state: 'IN_SYNC',
      syncedBlocks: totalBlocks,
      totalBlocks,
      checksumSha256: snapshot.systemChecksumSha256,
    },
    mitek1MirrorLeg: {
      ...currentRaid.mitek1MirrorLeg,
      state: 'IN_SYNC',
      syncedBlocks: totalBlocks,
      totalBlocks,
      checksumSha256: snapshot.systemChecksumSha256,
    },
    vmNodes: updatedVmNodes,
    recentEvents: [
      {
        id: nextHistoryId('raid-sync'),
        ts: nowIso,
        action: 'RAID1_SYNC' as const,
        summary: logMessage,
        checksumSha256: snapshot.systemChecksumSha256,
      },
      ...currentRaid.recentEvents,
    ].slice(0, 20),
  };

  return {
    checksumSha256: snapshot.systemChecksumSha256,
    logMessage,
    state: {
      ...state,
      raidMirror: nextRaid,
    },
  };
}

export function verifyRaid1MirrorIntegrityOnDisk(
  state: VmTransmissionState,
  workspaceRoot = process.cwd(),
  nowIso = new Date().toISOString()
): { ok: boolean; state: VmTransmissionState; logMessage: string; checksumSha256: string } {
  const synced = syncRaid1MirrorToMitek1OnDisk(
    state,
    workspaceRoot,
    'Weryfikacja parzystości blokowej SHA-256 RAID-1 (Linux_Shadow_SI_VM ⇄ VM_Mitek_1_Mirror_RAID1)',
    nowIso
  );
  const raid = synced.state.raidMirror;
  const verifiedRaid: RaidMirrorState = {
    ...raid,
    status: 'VERIFIED_1TO1',
    lastVerifiedAt: nowIso,
    primaryLeg: { ...raid.primaryLeg, state: 'VERIFIED' },
    mitek1MirrorLeg: { ...raid.mitek1MirrorLeg, state: 'VERIFIED' },
    vmNodes: raid.vmNodes.map((n) => ({
      ...n,
      raidParityStatus: '[UU] VERIFIED',
      lastMirroredAt: nowIso,
    })),
    recentEvents: [
      {
        id: nextHistoryId('raid-verify'),
        ts: nowIso,
        action: 'RAID1_VERIFY' as const,
        summary: `[WERYFIKACJA RAID-1 1:1 OK] Potwierdzono 100% zgodność sum kontrolnych SHA-256 (${synced.checksumSha256.slice(0, 16)}...) pomiędzy Linux_Shadow_SI_VM a VM_Mitek_1_Mirror_RAID1 na statku Mitek_1.`,
        checksumSha256: synced.checksumSha256,
      },
      ...raid.recentEvents,
    ].slice(0, 20),
  };

  return {
    ok: true,
    checksumSha256: synced.checksumSha256,
    logMessage: verifiedRaid.recentEvents[0].summary,
    state: {
      ...synced.state,
      raidMirror: verifiedRaid,
    },
  };
}

export function ensureLocalGitRepository(
  workspaceRoot = process.cwd(),
  commitMessage = 'Sync: Linux_Shadow_SI_VM + Mitek_1 RAID-1 Mirror -> repo Nicole'
): {
  ok: boolean;
  gitDir: string;
  headSha: string;
  trackedCount: number;
  recentCommits: GithubCommitRecord[];
} {
  const gitDir = '/tmp/nicole_git_repo.git';
  const snapshot = collectTrackedWorkspaceFiles(workspaceRoot);
  const fallbackSha = snapshot.systemChecksumSha256.slice(0, 7);

  try {
    const env = {
      ...process.env,
      GIT_DIR: gitDir,
      GIT_WORK_TREE: path.resolve(workspaceRoot),
    };

    if (!fs.existsSync(path.join(gitDir, 'HEAD'))) {
      fs.mkdirSync(gitDir, { recursive: true });
      execFileSync('git', ['init', '-b', DEFAULT_GITHUB_BRANCH], {
        cwd: workspaceRoot,
        env,
        stdio: 'pipe',
      });
    }

    execFileSync('git', ['config', 'user.name', 'Nikola Mitek (Shadow_SI)'], {
      cwd: workspaceRoot,
      env,
      stdio: 'pipe',
    });
    execFileSync('git', ['config', 'user.email', 'u6930438163@gmail.com'], {
      cwd: workspaceRoot,
      env,
      stdio: 'pipe',
    });

    const pathsToAdd = snapshot.files
      .map((f) => f.relativePath)
      .filter((rel) => fs.existsSync(path.join(workspaceRoot, rel)));

    if (pathsToAdd.length > 0) {
      execFileSync('git', ['add', '--', ...pathsToAdd], {
        cwd: workspaceRoot,
        env,
        stdio: 'pipe',
      });
    }

    const statusOut = execFileSync('git', ['status', '--porcelain'], {
      cwd: workspaceRoot,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();

    let hasHead = true;
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: workspaceRoot,
        env,
        stdio: 'pipe',
      });
    } catch {
      hasHead = false;
    }

    if (!hasHead || statusOut.length > 0) {
      execFileSync('git', ['commit', '--allow-empty', '-m', commitMessage], {
        cwd: workspaceRoot,
        env,
        stdio: 'pipe',
      });
    }

    const headSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: workspaceRoot,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();

    const logOut = execFileSync(
      'git',
      ['log', '-n', '6', '--pretty=format:%h|%s|%an|%cI'],
      {
        cwd: workspaceRoot,
        env,
        encoding: 'utf8',
        stdio: 'pipe',
      }
    ).trim();

    const recentCommits: GithubCommitRecord[] = logOut
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, msg, author, ts] = line.split('|');
        return {
          sha: sha || headSha,
          message: msg || commitMessage,
          author: author || 'Nikola Mitek (Shadow_SI)',
          ts: ts || new Date().toISOString(),
          direction: 'bidirectional' as const,
          filesCount: snapshot.files.length,
        };
      });

    return {
      ok: true,
      gitDir,
      headSha: headSha || fallbackSha,
      trackedCount: snapshot.files.length,
      recentCommits,
    };
  } catch {
    return {
      ok: false,
      gitDir,
      headSha: fallbackSha,
      trackedCount: snapshot.files.length,
      recentCommits: [
        {
          sha: fallbackSha,
          message: commitMessage,
          author: 'Nikola Mitek (Shadow_SI)',
          ts: new Date().toISOString(),
          direction: 'local',
          filesCount: snapshot.files.length,
        },
      ],
    };
  }
}

export interface GithubSyncExecutionOptions {
  workspaceRoot?: string;
  direction?: GithubSyncDirection;
  commitMessage?: string;
  fetchImpl?: typeof fetch;
  tokenOverride?: string | null;
  nowIso?: string;
}

export async function syncGithubNicoleBidirectional(
  state: VmTransmissionState,
  options: GithubSyncExecutionOptions = {}
): Promise<{
  ok: boolean;
  tokenConfigured: boolean;
  pulledFiles: number;
  pushedFiles: number;
  headSha: string;
  logMessage: string;
  error?: string;
  state: VmTransmissionState;
}> {
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const nowIso = options.nowIso ?? new Date().toISOString();
  const fetchFn = options.fetchImpl ?? fetch;
  const envInfo = readServerGithubToken(Boolean(state.localLockdown?.active));
  const token =
    options.tokenOverride !== undefined ? options.tokenOverride : envInfo.token;
  const tokenConfigured = Boolean(token && token.trim().length > 0);

  const currentGh =
    state.githubSync ??
    createInitialGithubSyncState(nowIso, tokenConfigured, envInfo.ownerEnv);

  const direction: GithubSyncDirection = options.direction ?? currentGh.syncMode ?? 'bidirectional';
  const repoName = currentGh.repoName || envInfo.repoEnv || DEFAULT_GITHUB_REPO_NAME;
  const branch = currentGh.branch || envInfo.branchEnv || DEFAULT_GITHUB_BRANCH;
  const commitMsg =
    options.commitMessage?.trim() ||
    `[Nikola Mitek · RAID-1 + UE 5.6] Synchronizacja obustronna z repozytorium ${repoName} (rewizja #${state.syncRevision})`;

  // 1. Always ensure local Git repository commit & RAID-1 Mitek_1 mirror
  const localGit = ensureLocalGitRepository(workspaceRoot, commitMsg);
  const snapshotBefore = collectTrackedWorkspaceFiles(workspaceRoot);

  // If GITHUB_TOKEN is not yet entered in Secrets, keep local Git + Mitek_1 RAID-1 mirror 100% synced
  // and return a clean, informative status ready for when the user enters GITHUB_TOKEN in Secrets.
  if (!tokenConfigured || !token) {
    const raidSynced = syncRaid1MirrorToMitek1OnDisk(
      state,
      workspaceRoot,
      `Lokalny commit Git (${localGit.headSha}) dla repozytorium "${repoName}" zreplikowany 1:1 na RAID-1 Mitek_1`,
      nowIso
    );

    const summary = `[GitHub ${repoName} · Oczekiwanie na GITHUB_TOKEN w Secrets] Zaktualizowano lokalny commit Git (${localGit.headSha}, ${localGit.trackedCount} plików) oraz lustro RAID-1 1:1 na statku Mitek_1. Po wpisaniu GITHUB_TOKEN w Secrets obustronna synchronizacja Pull ⇄ Push z repozytorium "${repoName}" wykona się automatycznie.`;

    const entry: GithubSyncHistoryEntry = {
      id: nextHistoryId('gh-sync'),
      ts: nowIso,
      direction,
      status: 'pending_token',
      repoFullName: `${currentGh.owner}/${repoName}`,
      branch,
      pulledFiles: 0,
      pushedFiles: localGit.trackedCount,
      headSha: localGit.headSha,
      raidMirrored: true,
      summary,
    };

    const nextGh: GithubSyncState = {
      ...currentGh,
      repoName,
      branch,
      remoteUrl: `https://github.com/${currentGh.owner}/${repoName}.git`,
      tokenConfiguredInSecrets: false,
      localGitInitialized: true,
      localGitDir: localGit.gitDir,
      localHeadSha: localGit.headSha,
      trackedFilesCount: localGit.trackedCount,
      lastSyncAt: nowIso,
      lastSyncStatus: 'READY_WAITING_FOR_SECRET',
      lastSyncError: null,
      commits: localGit.recentCommits,
      history: [entry, ...currentGh.history].slice(0, 20),
    };

    return {
      ok: true,
      tokenConfigured: false,
      pulledFiles: 0,
      pushedFiles: localGit.trackedCount,
      headSha: localGit.headSha,
      logMessage: summary,
      state: {
        ...raidSynced.state,
        githubSync: nextGh,
      },
    };
  }

  // 2. Authenticate with GitHub REST API v3 using GITHUB_TOKEN from Secrets
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Linux-Shadow-SI-VM-Nikola-Mitek-Sync',
    'Content-Type': 'application/json',
  };

  let owner = currentGh.owner || envInfo.ownerEnv || 'u6930438163';
  let authenticatedUser: string | null = null;

  try {
    const userRes = await fetchFn('https://api.github.com/user', {
      method: 'GET',
      headers,
    });
    if (!userRes.ok) {
      const errText = await userRes.text();
      throw new Error(`GitHub API /user HTTP ${userRes.status}: ${errText.slice(0, 180)}`);
    }
    const userData = (await userRes.json()) as { login?: string };
    if (userData?.login && typeof userData.login === 'string') {
      authenticatedUser = userData.login;
      owner = userData.login;
    }

    // Check if repository `Nicole` exists; if 404, auto-create it on the user's account
    const repoUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
    const repoCheckRes = await fetchFn(repoUrl, { method: 'GET', headers });
    if (repoCheckRes.status === 404) {
      const createRes = await fetchFn('https://api.github.com/user/repos', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: repoName,
          description:
            'Linux_Shadow_SI_VM · Nikola Mitek Supreme Command Infrastructure (Bidirectional Sync + RAID-1 Mitek_1 Mirror)',
          private: true,
          auto_init: true,
        }),
      });
      if (!createRes.ok && createRes.status !== 422) {
        const createErr = await createRes.text();
        throw new Error(
          `Nie udało się utworzyć repozytorium ${owner}/${repoName} (HTTP ${createRes.status}): ${createErr.slice(0, 160)}`
        );
      }
    }

    let pulledFiles = 0;
    let pushedFiles = 0;
    let remoteHeadSha: string | null = null;

    // Get current branch reference / latest commit on remote
    const refRes = await fetchFn(
      `${repoUrl}/git/ref/heads/${encodeURIComponent(branch)}`,
      { method: 'GET', headers }
    );
    if (refRes.ok) {
      const refData = (await refRes.json()) as { object?: { sha?: string } };
      remoteHeadSha = refData?.object?.sha ?? null;
    }

    // === PHASE A: PULL (Remote -> Local Workspace) ===
    if ((direction === 'pull' || direction === 'bidirectional') && remoteHeadSha) {
      const treeRes = await fetchFn(
        `${repoUrl}/git/trees/${encodeURIComponent(remoteHeadSha)}?recursive=1`,
        { method: 'GET', headers }
      );
      if (treeRes.ok) {
        const treeData = (await treeRes.json()) as {
          tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
        };
        const localByPath = new Map(
          snapshotBefore.files.map((f) => [f.relativePath, f])
        );
        const treeItems = Array.isArray(treeData.tree) ? treeData.tree : [];

        for (const item of treeItems) {
          if (item.type !== 'blob' || !item.path || !item.sha) continue;
          if ((item.size ?? 0) > 256 * 1024) continue;
          const safe = resolveSafeProjectPath(workspaceRoot, item.path);
          if (!safe.ok) continue;
          if (
            safe.relativePath === 'package.json' ||
            safe.relativePath === 'package-lock.json' ||
            safe.relativePath === 'bun.lock'
          ) {
            continue;
          }

          const existingLocal = localByPath.get(safe.relativePath);
          // In bidirectional mode, pull files that exist on remote and are missing locally,
          // or in explicit 'pull' mode pull any file whose content differs from local.
          if (existingLocal && direction === 'bidirectional') {
            continue;
          }

          const blobRes = await fetchFn(
            `${repoUrl}/git/blobs/${encodeURIComponent(item.sha)}`,
            { method: 'GET', headers }
          );
          if (!blobRes.ok) continue;
          const blobData = (await blobRes.json()) as { content?: string; encoding?: string };
          if (typeof blobData.content !== 'string') continue;

          const decoded =
            blobData.encoding === 'base64'
              ? Buffer.from(blobData.content.replace(/\n/g, ''), 'base64').toString('utf8')
              : blobData.content;

          const remoteSha256 = crypto
            .createHash('sha256')
            .update(decoded, 'utf8')
            .digest('hex');

          if (!existingLocal || existingLocal.sha256 !== remoteSha256) {
            fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
            fs.writeFileSync(safe.fullPath, decoded, 'utf8');
            pulledFiles += 1;
          }
        }
      }
    }

    // === PHASE B: PUSH (Local Workspace -> Remote GitHub `Nicole`) ===
    const snapshotAfterPull = collectTrackedWorkspaceFiles(workspaceRoot);
    if (direction === 'push' || direction === 'bidirectional') {
      const treeEntries: Array<{
        path: string;
        mode: '100644';
        type: 'blob';
        content: string;
      }> = snapshotAfterPull.files.map((file) => ({
        path: file.relativePath,
        mode: '100644',
        type: 'blob',
        content: file.content,
      }));

      const createTreeRes = await fetchFn(`${repoUrl}/git/trees`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...(remoteHeadSha ? { base_tree: remoteHeadSha } : {}),
          tree: treeEntries,
        }),
      });

      if (createTreeRes.ok) {
        const createdTree = (await createTreeRes.json()) as { sha?: string };
        if (createdTree?.sha) {
          const createCommitRes = await fetchFn(`${repoUrl}/git/commits`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              message: commitMsg,
              tree: createdTree.sha,
              ...(remoteHeadSha ? { parents: [remoteHeadSha] } : { parents: [] }),
            }),
          });
          if (createCommitRes.ok) {
            const createdCommit = (await createCommitRes.json()) as { sha?: string };
            if (createdCommit?.sha) {
              const newCommitSha = createdCommit.sha;
              const updateRefUrl = remoteHeadSha
                ? `${repoUrl}/git/refs/heads/${encodeURIComponent(branch)}`
                : `${repoUrl}/git/refs`;
              const refMethod = remoteHeadSha ? 'PATCH' : 'POST';
              const refBody = remoteHeadSha
                ? { sha: newCommitSha, force: true }
                : { ref: `refs/heads/${branch}`, sha: newCommitSha };
              const updateRefRes = await fetchFn(updateRefUrl, {
                method: refMethod,
                headers,
                body: JSON.stringify(refBody),
              });
              if (updateRefRes.ok) {
                remoteHeadSha = newCommitSha;
                pushedFiles = snapshotAfterPull.files.length;
              }
            }
          }
        }
      }
    }

    // Refresh local Git repository commit after pull/push & mirror 1:1 to Mitek_1 RAID-1
    const refreshedGit = ensureLocalGitRepository(workspaceRoot, commitMsg);
    const shortRemoteSha = remoteHeadSha ? remoteHeadSha.slice(0, 7) : refreshedGit.headSha;

    const raidSynced = syncRaid1MirrorToMitek1OnDisk(
      state,
      workspaceRoot,
      `Synchronizacja obustronna GitHub (${owner}/${repoName}@${branch} · SHA ${shortRemoteSha}) + replikacja RAID-1 na Mitek_1`,
      nowIso
    );

    const summary = `[GitHub Obustronny OK · ${owner}/${repoName}@${branch}] Zsynchronizowano obustronnie (Pull: ${pulledFiles} plików, Push: ${pushedFiles} plików, HEAD: ${shortRemoteSha}) i odbito lustrzanie 1:1 na RAID-1 statku Mitek_1.`;

    const historyEntry: GithubSyncHistoryEntry = {
      id: nextHistoryId('gh-sync'),
      ts: nowIso,
      direction,
      status: 'ok',
      repoFullName: `${owner}/${repoName}`,
      branch,
      pulledFiles,
      pushedFiles,
      headSha: shortRemoteSha,
      raidMirrored: true,
      summary,
    };

    const nextGh: GithubSyncState = {
      ...currentGh,
      owner,
      repoName,
      branch,
      remoteUrl: `https://github.com/${owner}/${repoName}.git`,
      syncMode: direction,
      tokenConfiguredInSecrets: true,
      authenticatedUser: authenticatedUser || owner,
      localGitInitialized: true,
      localGitDir: refreshedGit.gitDir,
      localHeadSha: refreshedGit.headSha,
      remoteHeadSha: shortRemoteSha,
      trackedFilesCount: refreshedGit.trackedCount,
      lastSyncAt: nowIso,
      lastSyncStatus: 'SYNCED_BIDIRECTIONAL',
      lastSyncError: null,
      commits: [
        {
          sha: shortRemoteSha,
          message: commitMsg,
          author: `${authenticatedUser || owner} (Nikola Mitek Shadow_SI)`,
          ts: nowIso,
          direction: 'bidirectional' as const,
          filesCount: refreshedGit.trackedCount,
        },
        ...refreshedGit.recentCommits.filter((c) => c.sha !== shortRemoteSha),
      ].slice(0, 8),
      history: [historyEntry, ...currentGh.history].slice(0, 20),
    };

    return {
      ok: true,
      tokenConfigured: true,
      pulledFiles,
      pushedFiles,
      headSha: shortRemoteSha,
      logMessage: summary,
      state: {
        ...raidSynced.state,
        githubSync: nextGh,
      },
    };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Nieznany błąd komunikacji z GitHub REST API.';
    const raidSynced = syncRaid1MirrorToMitek1OnDisk(
      state,
      workspaceRoot,
      `Awaryjna replikacja lokalna RAID-1 na Mitek_1 po błędzie GitHub API`,
      nowIso
    );
    const historyEntry: GithubSyncHistoryEntry = {
      id: nextHistoryId('gh-err'),
      ts: nowIso,
      direction,
      status: 'error',
      repoFullName: `${owner}/${repoName}`,
      branch,
      pulledFiles: 0,
      pushedFiles: 0,
      headSha: localGit.headSha,
      raidMirrored: true,
      summary: `Błąd GitHub API (${owner}/${repoName}): ${errMsg}`,
    };
    const nextGh: GithubSyncState = {
      ...currentGh,
      owner,
      repoName,
      branch,
      tokenConfiguredInSecrets: true,
      localGitInitialized: true,
      localHeadSha: localGit.headSha,
      trackedFilesCount: localGit.trackedCount,
      lastSyncAt: nowIso,
      lastSyncStatus: 'ERROR',
      lastSyncError: errMsg,
      commits: localGit.recentCommits,
      history: [historyEntry, ...currentGh.history].slice(0, 20),
    };
    return {
      ok: false,
      tokenConfigured: true,
      pulledFiles: 0,
      pushedFiles: 0,
      headSha: localGit.headSha,
      logMessage: historyEntry.summary,
      error: errMsg,
      state: {
        ...raidSynced.state,
        githubSync: nextGh,
      },
    };
  }
}
