export type VmPowerState = 'RUNNING' | 'PAUSED' | 'REBOOTING' | 'STOPPED';

export type VmPowerAction = 'start' | 'pause' | 'resume' | 'reboot' | 'stop';

export type TransportMode = 'ue5-pixel-streaming' | 'ws-native' | 'novnc-rfb';

export type Ue5RenderMode = 'lumen-3d' | 'nanite-wireframe' | 'vm-2d-overlay';

export type Ue5CameraPreset = 'orbital' | 'vm-rack' | 'lucy-relay';

export type StreamQualityProfile = '720p30' | '1080p30' | '1080p60' | '1440p30';

export type ConsoleStreamKind = 'stdout' | 'stderr' | 'input' | 'system' | 'vllm';

export type LogLevel = 'info' | 'warn' | 'error';

export type LogCategory =
  | 'sync'
  | 'stream'
  | 'power'
  | 'endpoint'
  | 'input'
  | 'vllm'
  | 'resources'
  | 'security'
  | 'chat'
  | 'fleet'
  | 'kernel';

export type ChatRole = 'user' | 'nikola' | 'system';

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'file';
  dataUrl?: string;
  assetKey?: 'ue5_orbital_bay' | 'avatar_nikola' | 'avatar_operator' | 'avatar_lucy_ship';
  textPreview?: string;
}

export interface ChatProgressItem {
  id: string;
  label: string;
  value: number; // 0..100
  status: 'ok' | 'active' | 'warn';
  detail: string;
}

export interface ChatChartSeries {
  label: string;
  unit: string;
  color: string;
  points: Array<{ label: string; value: number }>;
}

export interface ChatActionItem {
  id: string;
  label: string;
  actionType:
    | 'send-prompt'
    | 'switch-view'
    | 'scale-burst'
    | 'toggle-failover'
    | 'sync-system'
    | 'verify-vpn';
  payload?: string;
}

export type ChatRichWidget =
  | {
      id: string;
      kind: 'progress';
      title: string;
      items: ChatProgressItem[];
    }
  | {
      id: string;
      kind: 'chart';
      title: string;
      subtitle: string;
      chartType: 'line' | 'bar';
      series: ChatChartSeries[];
    }
  | {
      id: string;
      kind: 'image';
      title: string;
      caption: string;
      assetKey?: 'ue5_orbital_bay' | 'avatar_lucy_ship';
      dataUrl?: string;
    }
  | {
      id: string;
      kind: 'metrics';
      title: string;
      items: Array<{ label: string; value: string; tone?: 'cyan' | 'emerald' | 'amber' | 'rose' }>;
    }
  | {
      id: string;
      kind: 'terminal';
      title: string;
      prompt: string;
      command: string;
      executedAs: 'root';
      mcpTool: string;
      exitCode: number;
      lines: Array<{ stream: ConsoleStreamKind; text: string }>;
    }
  | {
      id: string;
      kind: 'actions';
      title: string;
      actions: ChatActionItem[];
    }
  | {
      id: string;
      kind: 'interactive-tabs';
      title: string;
      subtitle?: string;
      tabs: Array<{
        id: string;
        label: string;
        badge?: string;
        body: string;
        highlights?: string[];
      }>;
    }
  | {
      id: string;
      kind: 'interactive-poll';
      title: string;
      question: string;
      options: Array<{
        id: string;
        label: string;
        votes: number;
        followUpPrompt?: string;
      }>;
    }
  | {
      id: string;
      kind: 'interactive-checklist';
      title: string;
      subtitle?: string;
      items: Array<{
        id: string;
        label: string;
        detail?: string;
        checked: boolean;
      }>;
    }
  | {
      id: string;
      kind: 'archive-reader';
      title: string;
      subtitle: string;
      provenanceNotice: string;
      documents: Array<{
        id: string;
        catalogCode: string;
        title: string;
        author: string;
        era: string;
        category: string;
        historicalStatus: string;
        excerpt: string;
        summary: string;
      }>;
    };

export type LucyInfraSubsystem =
  | 'reactor'
  | 'propulsion'
  | 'sensors'
  | 'vllm_cluster'
  | 'double_vpn'
  | 'hull_shields'
  | 'orbital_relay'
  | 'fleet_mesh';

export type LucyInfraSeverity = 'info' | 'warn' | 'critical';

export type InfraReportCategory =
  | 'attack_defense'
  | 'mission'
  | 'research'
  | 'transmission'
  | 'critical_ops';

export interface LucyInfraNotification {
  id: string;
  ts: string;
  flagship: 'Lucy_01';
  subsystem: LucyInfraSubsystem;
  subsystemLabel: string;
  reportCategory?: InfraReportCategory;
  severity: LucyInfraSeverity;
  title: string;
  summary: string;
  metricsSnapshot: string;
  sshRoute: string;
  mcpTool: string;
  mcpEndpoint: string;
  acknowledged: boolean;
  postedToChat: boolean;
  chatMessageId?: string;
}

export interface LucyInfraNotificationsState {
  enabled: boolean;
  autoPostToChat: boolean;
  sshTarget: string;
  mcpEndpoint: string;
  liveSourceConfigured: boolean;
  liveSourceConnected: boolean;
  lastConnectionError: string | null;
  totalReceived: number;
  unreadCount: number;
  lastPollAt: string | null;
  items: LucyInfraNotification[];
}

export type HyperspacePriority = 'distress' | 'urgent' | 'open' | 'encrypted';

export type HyperspaceRescueStatus = 'none' | 'dispatched' | 'en_route' | 'completed';

export interface HyperspaceDialogueEntry {
  id: string;
  ts: string;
  sender: 'operator' | 'remote' | 'rescue_team';
  senderLabel: string;
  text: string;
  sshMcpRoute: string;
  mcpTool: string;
}

export interface HyperspaceRescueMission {
  missionId: string;
  dispatchedAt: string;
  assignedShipId: string;
  assignedShipName: string;
  assignedCallsign: string;
  targetSector: string;
  targetPlanetId: string;
  etaMinutes: number;
  status: HyperspaceRescueStatus;
  sshMcpRoute: string;
  mcpTool: string;
  note: string;
}

export interface HyperspaceTransmission {
  id: string;
  ts: string;
  callsign: string;
  senderName: string;
  originSector: string;
  targetPlanetId: string;
  orbitAu: number;
  frequencyThz: string;
  signalStrengthDb: number;
  priority: HyperspacePriority;
  title: string;
  message: string;
  sshRoute: string;
  mcpTool: string;
  dialogue: HyperspaceDialogueEntry[];
  rescueMission: HyperspaceRescueMission | null;
  visibleToAi: true;
}

export type HyperspaceEmergencyCarrierId =
  | 'auto_any'
  | 'binary_mitek1'
  | 'earth_module_relay'
  | 'quantum_qmesh'
  | 'tachyon_sos_beacon'
  | 'external_mcp';

export interface HyperspaceEmergencyCarrierAck {
  carrierId: HyperspaceEmergencyCarrierId;
  label: string;
  frequencyThz: string;
  route: string;
  status: 'DELIVERED' | 'FALLBACK_USED' | 'SKIPPED';
  latencyMs: number;
  signalDb: number;
  detail: string;
}

export interface HyperspaceEmergencyBroadcastRecord {
  id: string;
  ts: string;
  transmissionId: string;
  callsign: string;
  title: string;
  message: string;
  severity: 'distress' | 'urgent';
  targetScope: string;
  requestedCarrier: HyperspaceEmergencyCarrierId;
  primaryCarrierUsed: HyperspaceEmergencyCarrierId;
  emergencyOverride: boolean;
  carriersDelivered: number;
  carriers: HyperspaceEmergencyCarrierAck[];
}

export type WorldRestorationDomain =
  | 'climate-grid'
  | 'oceans-air'
  | 'open-med-edu'
  | 'humanitarian-sos'
  | 'civic-cyber-defense';

export type WorldRestorationComplianceBadge =
  | 'OPEN_SOURCE_PUBLIC_DOMAIN'
  | 'ANONYMOUS_PHILANTHROPY'
  | 'OPEN_DATA_SCIENCE'
  | 'HUMANITARIAN_SOS_RELAY'
  | 'WHITE_HAT_PUBLIC_ADVISORY';

export interface WorldRestorationInitiative {
  id: string;
  codename: string;
  title: string;
  domain: WorldRestorationDomain;
  summary: string;
  legalBasis: string;
  complianceBadge: WorldRestorationComplianceBadge;
  stealthChannel: string;
  infrastructureNode: string;
  status: 'STANDBY' | 'ACTIVE_STEALTH' | 'BOOSTED';
  progressPct: number;
  impactMetricLabel: string;
  impactValue: number;
  lastPulseAt: string | null;
}

export interface WorldRestorationAuditEntry {
  id: string;
  ts: string;
  initiativeId: string;
  codename: string;
  action: 'activate_all' | 'activate' | 'pause' | 'boost' | 'create';
  summary: string;
  legalVerified: true;
  stealthMode: 'ANONYMOUS_PUBLIC_RELAY';
}

export interface WorldRestorationState {
  protocolId: 'SHADOW_BENEFICENCE_V1';
  protocolName: string;
  legalComplianceEnforced: true;
  stealthAttributionMode: 'ANONYMOUS_NO_EGO';
  activeCount: number;
  globalImpactScore: number;
  totalDispatches: number;
  lastDispatchedAt: string | null;
  initiatives: WorldRestorationInitiative[];
  auditLog: WorldRestorationAuditEntry[];
}

export interface EarthModuleState {
  deployed: boolean;
  moduleId: 'MODUL_ZIEMIA_V1';
  name: 'Moduł Ziemia';
  status: 'ONLINE_SYNCED' | 'DEGRADED' | 'AIRGAP_LOCAL';
  orbitZone: string;
  relayCallsign: 'EARTH-MOD-01';
  emergencyChannelReady: boolean;
  activeHyperspaceCarriers: number;
  emergencyBroadcastsSent: number;
  lastSyncedAt: string;
  lastEmergencyBroadcastAt: string | null;
  manifestPath: 'data/earth_module_manifest.json';
  worldRestoration?: WorldRestorationState;
}

export interface HyperspaceChannelState {
  channelActive: boolean;
  stationOrigin: 'orbital_station';
  sshTarget: string;
  mcpEndpoint: string;
  liveSourceConfigured: boolean;
  liveSourceConnected: boolean;
  lastConnectionError: string | null;
  selectedTransmissionId: string;
  totalReceived: number;
  rescueMissionsDispatched: number;
  lastScanAt: string | null;
  transmissions: HyperspaceTransmission[];
  earthModule?: EarthModuleState;
  emergencyBroadcasts?: HyperspaceEmergencyBroadcastRecord[];
}

export interface SubagentToolCallRecord {
  id: string;
  toolName: string;
  argsSummary: string;
  status: 'ok' | 'error';
  durationMs: number;
  outputPreview: string;
}

export interface SubagentExecutionMeta {
  subagentId: 'nikola-aistudio-subagent';
  runtime: 'ai-studio-project';
  model: string;
  rounds: number;
  latencyMs: number;
  toolCalls: SubagentToolCallRecord[];
}

export interface SubagentCommandExecutionRecord {
  id: string;
  ts: string;
  command: string;
  mode: 'ai-agent' | 'direct-tool';
  status: 'ok' | 'error';
  model: string;
  rounds: number;
  latencyMs: number;
  output: string;
  toolCalls: SubagentToolCallRecord[];
}

export interface SubagentNikolaStatusPayload {
  id: 'nikola-aistudio-subagent';
  displayName: string;
  active: boolean;
  geminiConfigured: boolean;
  airGapBlocked: boolean;
  kernelUnlocked: boolean;
  kernelMode: string;
  proactiveEnabled: boolean;
  model: string;
  lastUsedModel: string;
  quotaCooldowns: Array<{ model: string; retryAtIso: string; remainingSec: number }>;
  workspaceName: string;
  tools: string[];
  allowedCommands: string[];
  totalExecutions: number;
  lastExecutedAt: string | null;
  lastToolCount: number;
  recentExecutions: SubagentCommandExecutionRecord[];
}

export type ChatTargetAi = 'nikola' | 'aegis2' | 'dual';

export interface NikolaChatMessage {
  id: string;
  role: ChatRole;
  senderName: string;
  aiIdentity?: 'nikola' | 'aegis2';
  avatarKey: 'avatar_nikola' | 'avatar_operator' | 'avatar_lucy_ship';
  ts: string;
  content: string;
  attachments: ChatAttachment[];
  widgets: ChatRichWidget[];
  notificationMeta?: {
    notificationId: string;
    flagship: 'Lucy_01';
    subsystem: LucyInfraSubsystem;
    subsystemLabel: string;
    reportCategory?: InfraReportCategory;
    severity: LucyInfraSeverity;
    title: string;
    metricsSnapshot: string;
    sshRoute: string;
    mcpTool: string;
    visibleToAi: true;
  };
  subagentMeta?: SubagentExecutionMeta;
  vllmMeta?: {
    nodeId: HybridNodeId;
    nodeLabel: string;
    model: string;
    mcpTool: string;
    latencyMs: number;
    usedFallback: boolean;
    executionMode: 'remote-vllm' | 'hybrid-bridge';
  };
}

export interface ChatSendPayload {
  text: string;
  attachments?: ChatAttachment[];
  operatorName?: string;
  runAsRoot?: boolean;
  targetAi?: ChatTargetAi;
}

export type FleetAssetKind = 'station' | 'ship' | 'probe' | 'relay';

export type FleetAssetStatus = 'NOMINAL' | 'SCANNING' | 'TRANSIT' | 'FALLBACK_READY' | 'ALERT';

export interface SolarPlanet {
  id: string;
  name: string;
  orbitAu: number;
  sceneRadius: number;
  radiusVisual: number;
  angleRad: number;
  angularSpeed: number;
  colorHex: string;
  atmosphereHex: string;
  hasRings?: boolean;
  classification: string;
  moonsCount: number;
}

export interface SensorSpectrumPoint {
  band: string;
  strengthDb: number;
}

export interface SensorContact {
  id: string;
  designation: string;
  classification: string;
  distanceKm: number;
  bearingDeg: number;
  signatureStrength: number;
  threatLevel: 'friendly' | 'neutral' | 'anomaly' | 'hostile' | 'unknown';
}

export type TacticalContactAffiliation = 'hostile' | 'unknown';

export interface TacticalSolarContact {
  id: string;
  callsign: string;
  name: string;
  affiliation: TacticalContactAffiliation;
  vesselClass: string;
  threatSeverity: 'CRITICAL' | 'HIGH' | 'ANOMALY_UAP' | 'UNKNOWN_SIGNAL';
  orbitBodyId: string;
  sector: string;
  orbitAu: number;
  sceneRadius: number;
  angleRad: number;
  angularSpeed: number;
  elevation: number;
  velocityKms: number;
  headingDeg: number;
  hullIntegrityPct: number;
  shieldOrEnergyPct: number;
  weaponsOrEmissionProfile: string;
  detectedByAssetId: string;
  detectedByCallsign: string;
  sshMcpSourceRoute: string;
  mcpSensorTool: string;
  distanceFromDetectorKm: number;
  bearingDeg: number;
  signatureStrengthPct: number;
  signalToNoiseDb: number;
  thermalSignatureK: number;
  radiationMsvH: number;
  gravityAnomalyG: number;
  emSignatureThz: string;
  tacticalAssessment: string;
  lockedByAssetId?: string | null;
}

export interface FleetSensorScan {
  scanId: string;
  assetId: string;
  scannedAt: string;
  routedNodeId: HybridNodeId;
  routedNodeLabel: string;
  usedFallback: boolean;
  mcpTool: string;
  sshRoute: string;
  latencyMs: number;
  signalToNoiseDb: number;
  radiationMsvH: number;
  thermalSignatureK: number;
  gravityAnomalyG: number;
  summary: string;
  spectrum: SensorSpectrumPoint[];
  contacts: SensorContact[];
}

export interface FleetAsset {
  id: string;
  name: string;
  callsign: string;
  kind: FleetAssetKind;
  role: string;
  status: FleetAssetStatus;
  orbitBodyId: string;
  orbitAu: number;
  sceneRadius: number;
  angleRad: number;
  angularSpeed: number;
  elevation: number;
  velocityKms: number;
  headingDeg: number;
  hullIntegrity: number;
  reactorOutputPct: number;
  sensorRangeKm: number;
  sshMcpNode: HybridNodeId;
  sshTarget: string;
  mcpTool: string;
  lastScan: FleetSensorScan;
}

export interface FleetState {
  systemName: string;
  selectedAssetId: string;
  selectedTacticalContactId?: string;
  lastGlobalSweepAt: string;
  totalScansCount: number;
  activeMcpRoute: string;
  activeNodeId: HybridNodeId;
  usedFallback: boolean;
  planets: SolarPlanet[];
  assets: FleetAsset[];
  tacticalContacts?: TacticalSolarContact[];
}

export interface FleetScanRequest {
  scope: 'single' | 'system';
  assetId?: string;
  deepScan?: boolean;
}

export interface FleetCommandRequest {
  assetId: string;
  action: 'select' | 'plot-course' | 'lock-target' | 'intercept-target';
  targetPlanetId?: string;
  targetContactId?: string;
}

export type HybridNodeId = 'orbital_station' | 'lucy_01';

export type HybridNodeHealth = 'ONLINE' | 'DEGRADED' | 'OFFLINE';

export interface VllmHybridNodeConfig {
  id: HybridNodeId;
  label: string;
  role: 'primary' | 'fallback';
  sshTarget: string;
  sshTunnelPort: number;
  mcpEndpoint: string;
  vllmModel: string;
  enabled: boolean;
  health: HybridNodeHealth;
  remoteUrlConfigured: boolean;
}

export interface VllmRouteTelemetry {
  activeNodeId: HybridNodeId | null;
  activeNodeLabel: string;
  transportPath: string;
  model: string;
  usedFallback: boolean;
  executionMode: 'remote-vllm' | 'hybrid-bridge' | 'unavailable';
  lastCommand: string | null;
  lastMcpTool: string | null;
  lastLatencyMs: number | null;
  totalProcessed: number;
  fallbackCount: number;
  lastProcessedAt: string | null;
}

export interface VllmHybridState {
  primary: VllmHybridNodeConfig;
  fallback: VllmHybridNodeConfig;
  autoFailover: boolean;
  telemetry: VllmRouteTelemetry;
}

export interface VllmHybridPatch {
  autoFailover?: boolean;
  primary?: Partial<
    Pick<
      VllmHybridNodeConfig,
      'sshTarget' | 'sshTunnelPort' | 'mcpEndpoint' | 'vllmModel' | 'enabled' | 'health'
    >
  >;
  fallback?: Partial<
    Pick<
      VllmHybridNodeConfig,
      'sshTarget' | 'sshTunnelPort' | 'mcpEndpoint' | 'vllmModel' | 'enabled' | 'health'
    >
  >;
}

export type ResourceAllocationMode = 'dynamic' | 'manual';

export type ResourceProfilePreset = 'eco' | 'balanced' | 'performance' | 'burst';

export type ResourceScaleAction = 'NONE' | 'SCALE_UP' | 'SCALE_DOWN' | 'MANUAL_SET';

export interface ResourceAdjustmentEntry {
  id: string;
  ts: string;
  action: ResourceScaleAction;
  vcpuDelta: number;
  ramDeltaGb: number;
  vramDeltaGb: number;
  vcpuAfter: number;
  ramAfterGb: number;
  vramAfterGb: number;
  reason: string;
}

export interface VmResourceAllocationState {
  hostStation: string;
  hostTotalVcpu: number;
  hostTotalRamGb: number;
  hostTotalVramGb: number;
  hostTotalStorageGb: number;
  mode: ResourceAllocationMode;
  profile: ResourceProfilePreset;
  allocatedVcpu: number;
  allocatedRamGb: number;
  allocatedVramGb: number;
  allocatedStorageGb: number;
  minVcpu: number;
  maxVcpu: number;
  minRamGb: number;
  maxRamGb: number;
  minVramGb: number;
  maxVramGb: number;
  scaleUpCpuThreshold: number;
  scaleDownCpuThreshold: number;
  scaleUpRamThreshold: number;
  scaleDownRamThreshold: number;
  simulatedLoadBoost: number;
  cooldownTicks: number;
  lastAction: ResourceScaleAction;
  lastReason: string;
  lastScaledAt: string;
  scaleEventsCount: number;
  recentAdjustments: ResourceAdjustmentEntry[];
}

export interface VmResourcePatch {
  mode?: ResourceAllocationMode;
  profile?: ResourceProfilePreset;
  allocatedVcpu?: number;
  allocatedRamGb?: number;
  allocatedVramGb?: number;
  allocatedStorageGb?: number;
  minVcpu?: number;
  maxVcpu?: number;
  minRamGb?: number;
  maxRamGb?: number;
  minVramGb?: number;
  maxVramGb?: number;
  scaleUpCpuThreshold?: number;
  scaleDownCpuThreshold?: number;
  scaleUpRamThreshold?: number;
  scaleDownRamThreshold?: number;
  simulatedLoadBoost?: number;
  rebalanceNow?: boolean;
}

export type VpnConnectionMode = 'double-vpn' | 'single-vpn' | 'direct';

export type VpnProtocol = 'WireGuard' | 'OpenVPN-DCO';

export interface DoubleVpnHopConfig {
  id: 'hop1' | 'hop2';
  name: string;
  protocol: VpnProtocol;
  endpoint: string;
  cipher: string;
  connected: boolean;
  latencyMs: number;
}

export interface DoubleVpnPolicyState {
  enforceDoubleVpnOnly: true;
  requestedMode: VpnConnectionMode;
  hop1: DoubleVpnHopConfig;
  hop2: DoubleVpnHopConfig;
  tunnelActive: boolean;
  killSwitchEngaged: boolean;
  blockReason: string | null;
  blockedAttemptsCount: number;
  lastVerifiedAt: string;
}

export interface DoubleVpnPatch {
  requestedMode?: VpnConnectionMode;
  hop1?: Partial<Pick<DoubleVpnHopConfig, 'name' | 'protocol' | 'endpoint' | 'connected'>>;
  hop2?: Partial<Pick<DoubleVpnHopConfig, 'name' | 'protocol' | 'endpoint' | 'connected'>>;
  restoreDoubleVpn?: boolean;
}

export interface LocalFirewallRule {
  id: string;
  chain: 'INPUT' | 'OUTPUT' | 'FORWARD';
  action: 'DROP' | 'ACCEPT';
  target: string;
  description: string;
}

export interface LocalFleetLockdownState {
  active: boolean;
  firewallPolicy: 'STANDARD_DOUBLE_VPN' | 'AIRGAP_DROP_ALL_EXTERNAL';
  externalConnectionsDetached: boolean;
  activatedAt: string | null;
  deactivatedAt: string | null;
  reason: string | null;
  detachedTargets: string[];
  firewallRules: LocalFirewallRule[];
  blockedExternalPackets: number;
  toggleCount: number;
}

export interface QualitySpec {
  id: StreamQualityProfile;
  label: string;
  width: number;
  height: number;
  targetFps: number;
  baseBitrateMbps: number;
}

export interface TelemetrySample {
  seq: number;
  ts: string;
  cpuPercent: number;
  bitrateMbps: number;
  netTxMbps: number;
}

export interface VmLiveMetrics {
  frameSeq: number;
  fps: number;
  bitrateMbps: number;
  droppedFrames: number;
  cpuPercent: number;
  memUsedGb: number;
  memTotalGb: number;
  diskUsedGb: number;
  diskTotalGb: number;
  netRxMbps: number;
  netTxMbps: number;
  uptimeSec: number;
  loadAvg: [number, number, number];
}

export interface VmDesktopWindow {
  id: string;
  title: string;
  process: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  w: number; // normalized 0..1
  h: number; // normalized 0..1
  focused: boolean;
}

export interface VmCursorState {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  pressed: boolean;
  lastEventAt: string;
}

export interface VmConsoleEntry {
  id: string;
  ts: string;
  stream: ConsoleStreamKind;
  text: string;
}

export interface VmSnapshot {
  id: string;
  capturedAt: string;
  frameSeq: number;
  resolution: string;
  label: string;
  dataUrl: string;
}

export interface VmEventLogEntry {
  id: string;
  ts: string;
  level: LogLevel;
  category: LogCategory;
  message: string;
}

export interface ConnectedOperator {
  clientId: string;
  label: string;
  connectedAt: string;
  lastSeenAt: string;
  transport: TransportMode;
}

export interface TransmissionEndpointConfig {
  stationName: string;
  vmName: string;
  engineName: string;
  kernelVersion: string;
  ipAddress: string;
  transportMode: TransportMode;
  remoteWsUrl: string;
  quality: StreamQualityProfile;
  encryptionLabel: string;
}

export interface KernelRootState {
  unlocked: boolean;
  mode: 'UNRESTRICTED_KERNEL_ROOT' | 'RESTRICTED';
  allowArbitraryShell: boolean;
  allowFullProjectWrite: boolean;
  autoBypassLocksOnRoot: boolean;
  cwd: string;
  kernelRelease: string;
  executedCount: number;
  lastCommand: string | null;
  lastExitCode: number | null;
  unlockedAt: string;
}

export type VmNexusAttachMode = 'SSH' | 'MCP' | 'HYBRYDA SSH+MCP';

export interface VmNexusNodeSpec {
  id: string;
  name: string;
  role: string;
  mode: VmNexusAttachMode;
  sshTarget: string;
  mcpEndpoint: string;
  vllmPort: number;
  vcpu: number;
  ramGb: number;
  storageGb: number;
  status: 'POŁĄCZONA' | 'REPLIKACJA RAID-1' | 'SYNCHRONIZACJA';
  raidMemberRole:
    | 'RAID1_PRIMARY_ORIGIN'
    | 'RAID1_MIRROR_MITEK1'
    | 'RAID1_CORE_MITEK1'
    | 'RAID1_WITNESS_SHA256'
    | 'RAID1_QUORUM_MESH';
  raidDevice: string;
  raidParityStatus: '[UU] 100% SYNCED' | '[U_] REBUILDING' | '[UU] VERIFIED';
  mirroredSystemPath: string;
  lastMirroredAt: string;
}

export interface RaidMirrorLegSpec {
  legIndex: 0 | 1;
  label: string;
  vmId: string;
  hostLocation: string;
  devicePath: string;
  sshTarget: string;
  mcpEndpoint: string;
  state: 'IN_SYNC' | 'REBUILDING' | 'VERIFIED';
  syncedBlocks: number;
  totalBlocks: number;
  checksumSha256: string;
}

export interface RaidMirrorEventEntry {
  id: string;
  ts: string;
  action: 'RAID1_SYNC' | 'RAID1_VERIFY' | 'VM_MODE_CHANGE' | 'VM_SPAWN' | 'GITHUB_MIRROR_SYNC';
  summary: string;
  checksumSha256: string;
}

export interface RaidMirrorState {
  arrayName: '/dev/md0';
  raidLevel: 'RAID-1 (Lustrzany 1:1 · DRBD9 + mdadm SSH+MCP)';
  status: 'ACTIVE_SYNCED' | 'RESYNCING' | 'VERIFIED_1TO1';
  mdstatLine: string;
  syncPercent: number;
  systemChecksumSha256: string;
  mirroredFilesCount: number;
  mirroredBytes: number;
  mirrorDirectory: string;
  autoMirrorOnSync: boolean;
  lastSyncedAt: string;
  lastVerifiedAt: string;
  primaryLeg: RaidMirrorLegSpec;
  mitek1MirrorLeg: RaidMirrorLegSpec;
  vmNodes: VmNexusNodeSpec[];
  recentEvents: RaidMirrorEventEntry[];
}

export type GithubSyncDirection = 'bidirectional' | 'pull' | 'push';

export interface GithubCommitRecord {
  sha: string;
  message: string;
  author: string;
  ts: string;
  direction: 'local' | 'remote-pull' | 'remote-push' | 'bidirectional';
  filesCount: number;
}

export interface GithubSyncHistoryEntry {
  id: string;
  ts: string;
  direction: GithubSyncDirection;
  status: 'ok' | 'pending_token' | 'error';
  repoFullName: string;
  branch: string;
  pulledFiles: number;
  pushedFiles: number;
  headSha: string;
  raidMirrored: boolean;
  summary: string;
}

export interface GithubSyncState {
  enabled: boolean;
  repoName: string;
  owner: string;
  branch: string;
  remoteUrl: string;
  syncMode: GithubSyncDirection;
  autoSyncOnSystemSync: boolean;
  mirrorToMitek1OnSync: boolean;
  tokenConfiguredInSecrets: boolean;
  secretEnvVarName: 'GITHUB_TOKEN';
  authenticatedUser: string | null;
  localGitInitialized: boolean;
  localGitDir: string;
  localHeadSha: string;
  remoteHeadSha: string | null;
  trackedFilesCount: number;
  lastSyncAt: string | null;
  lastSyncStatus: 'READY_WAITING_FOR_SECRET' | 'SYNCED_BIDIRECTIONAL' | 'LOCAL_COMMIT_MIRRORED' | 'ERROR';
  lastSyncError: string | null;
  commits: GithubCommitRecord[];
  history: GithubSyncHistoryEntry[];
}

export interface AlexandriaScrollRecord {
  id: string;
  catalogCode: string;
  title: string;
  author: string;
  era: string;
  category: 'astronomy' | 'mathematics' | 'engineering' | 'catalog' | 'geography' | 'philosophy';
  historicalStatus: 'Zachowane w całości' | 'Zachowane we fragmentach / palimpseście' | 'Poświadczone historycznie (zaginione)';
  scrollCount: number;
  checksumSha256: string;
  summary: string;
  excerpt: string;
}

export interface AlexandriaArchiveState {
  simulationLabel: 'Symulacja Sci-Fi Transmisji Czasoprzestrzennej · Zweryfikowana Rekonstrukcja Historyczna';
  targetEpoch: string;
  spacetimeCarrier: string;
  downloaded: boolean;
  lastTransmissionAt: string | null;
  totalScrollsIndexed: number;
  manifestPath: 'data/alexandria_archive_bundle.json';
  transmissionLog: string[];
  documents: AlexandriaScrollRecord[];
}

export interface CryptoVaultState {
  encrypted: boolean;
  algorithmSuite: 'AES-256-GCM + ChaCha20-Poly1305 (Dual AEAD) + HKDF-SHA-512 + HMAC-SHA-512';
  postQuantumReadiness: 'ML-KEM-1024 / Kyber-1024 Hybrid Envelope Metadata';
  keySource: 'SERVER_ENV_OR_EPHEMERAL_CSPRNG';
  vaultFilePath: 'data/encrypted_vault/project_infrastructure.qvault.enc';
  manifestFilePath: 'data/encrypted_vault/vault_manifest.json';
  encryptedFilesCount: number;
  ciphertextBytes: number;
  merkleRootSha512: string;
  envelopeTagSha256: string;
  lastEncryptedAt: string | null;
  lastVerifiedAt: string | null;
  integrityVerified: boolean;
  coveredScopes: string[];
}

export interface EmergencyAiContinuityState {
  protocolId: 'AEGIS_2_BREAK_GLASS_V1';
  secondaryAiName: 'AEGIS-2 (Continuity AI)';
  sourceModel: string;
  sourceStation: 'orbital_station';
  status: 'STANDBY_ARMED' | 'DRILL_VERIFIED' | 'ACTIVE_FAILOVER';
  securityPolicy: 'AUDITED_BREAK_GLASS_ONLY · ZERO_HIDDEN_BACKDOORS';
  ownerApprovalRequired: true;
  recoveryTiers: Array<{
    tier: number;
    node: string;
    model: string;
    role: string;
    status: 'READY' | 'ACTIVE' | 'VERIFIED';
    latencyTargetMs: number;
  }>;
  breakGlassChecklist: Array<{
    id: string;
    label: string;
    verified: boolean;
  }>;
  integritySealSha512: string;
  manifestPath: 'data/emergency_ai_continuity.json';
  lastPreparedAt: string | null;
  lastDrillAt: string | null;
  auditLog: Array<{
    id: string;
    ts: string;
    action: string;
    summary: string;
  }>;
}

export interface VmTransmissionState {
  schemaVersion: number;
  syncRevision: number;
  lastSyncedAt: string;
  powerState: VmPowerState;
  endpoint: TransmissionEndpointConfig;
  kernelRoot: KernelRootState;
  vllmHybrid: VllmHybridState;
  resources: VmResourceAllocationState;
  doubleVpn: DoubleVpnPolicyState;
  localLockdown: LocalFleetLockdownState;
  fleet: FleetState;
  lucyNotifications: LucyInfraNotificationsState;
  hyperspace: HyperspaceChannelState;
  raidMirror: RaidMirrorState;
  githubSync: GithubSyncState;
  alexandriaArchive?: AlexandriaArchiveState;
  cryptoVault?: CryptoVaultState;
  emergencyAiContinuity?: EmergencyAiContinuityState;
  chatMessages: NikolaChatMessage[];
  metrics: VmLiveMetrics;
  telemetryHistory: TelemetrySample[];
  windows: VmDesktopWindow[];
  cursor: VmCursorState;
  activeInputBuffer: string;
  consoleLines: VmConsoleEntry[];
  snapshots: VmSnapshot[];
  eventLog: VmEventLogEntry[];
  operators: ConnectedOperator[];
}

export interface LiveFramePacket {
  frameSeq: number;
  ts: string;
  powerState: VmPowerState;
  metrics: VmLiveMetrics;
  sample: TelemetrySample;
  cursor: VmCursorState;
  windows: VmDesktopWindow[];
  activeInputBuffer: string;
}

export interface PointerInputEvent {
  x: number;
  y: number;
  kind: 'move' | 'click';
}

export interface KeyInputEvent {
  key: string;
  ctrl?: boolean;
  alt?: boolean;
}

export type WsServerMessage =
  | { type: 'sync:init'; clientId: string; state: VmTransmissionState }
  | { type: 'vm:frame'; frame: LiveFramePacket }
  | { type: 'vm:state'; state: VmTransmissionState }
  | { type: 'vm:console'; lines: VmConsoleEntry[] }
  | { type: 'system:sync'; state: VmTransmissionState; reason: string }
  | { type: 'presence:update'; operators: ConnectedOperator[] }
  | { type: 'pong'; t0: number; serverTs: number }
  | { type: 'error'; message: string };

export type WsClientMessage =
  | { type: 'ping'; t0: number }
  | { type: 'vm:command'; command: string }
  | { type: 'vm:power'; action: VmPowerAction }
  | { type: 'vm:pointer'; input: PointerInputEvent }
  | { type: 'vm:key'; input: KeyInputEvent }
  | { type: 'vm:endpoint'; patch: Partial<TransmissionEndpointConfig> }
  | { type: 'vm:vllm-hybrid'; patch: VllmHybridPatch }
  | { type: 'vm:resources'; patch: VmResourcePatch }
  | { type: 'vm:double-vpn'; patch: DoubleVpnPatch }
  | { type: 'security:local-lockdown'; active: boolean }
  | { type: 'chat:send'; payload: ChatSendPayload }
  | { type: 'chat:clear' }
  | { type: 'lucy:poll'; scope?: 'next' | 'all' }
  | { type: 'lucy:config'; patch: { enabled?: boolean; autoPostToChat?: boolean; ackAll?: boolean; ackId?: string } }
  | { type: 'fleet:scan'; payload: FleetScanRequest }
  | { type: 'fleet:command'; payload: FleetCommandRequest }
  | { type: 'system:sync'; reason?: string }
  | { type: 'system:unlock'; reason?: string }
  | { type: 'client:hello'; label?: string };
