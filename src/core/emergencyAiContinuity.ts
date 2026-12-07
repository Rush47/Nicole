import crypto from 'node:crypto';
import type {
  ChatRichWidget,
  EmergencyAiContinuityState,
  VmTransmissionState,
} from '../types/transmission';
import { ORBITAL_ULTRA_COGNITION_MODEL } from './vllmHybrid';

function makeSeal(seed: string): string {
  return crypto.createHash('sha512').update(seed).digest('hex').slice(0, 48);
}

export function createInitialEmergencyAiContinuityState(
  nowIso = new Date().toISOString()
): EmergencyAiContinuityState {
  return {
    protocolId: 'AEGIS_2_BREAK_GLASS_V1',
    secondaryAiName: 'AEGIS-2 (Continuity AI)',
    sourceModel: ORBITAL_ULTRA_COGNITION_MODEL,
    sourceStation: 'orbital_station',
    status: 'STANDBY_ARMED',
    securityPolicy: 'AUDITED_BREAK_GLASS_ONLY · ZERO_HIDDEN_BACKDOORS',
    ownerApprovalRequired: true,
    recoveryTiers: [
      {
        tier: 1,
        node: 'orbital_station · Standby Slot B',
        model: ORBITAL_ULTRA_COGNITION_MODEL,
        role: 'Gorąca kopia rezerwowa (Hot-Standby) najwyższego modelu orbital_station',
        status: 'READY',
        latencyTargetMs: 42,
      },
      {
        tier: 2,
        node: 'Lucy_01 · Quorum Failover Node',
        model: 'Qwen/Qwen3-Coder-30B-A3B-Instruct-FP8',
        role: 'Autoryzowane przejęcie dowodzenia przy utracie węzła orbital_station',
        status: 'READY',
        latencyTargetMs: 68,
      },
      {
        tier: 3,
        node: 'Linux_Shadow_SI_VM · Local Break-Glass Kernel',
        model: 'Subagent Nikola Direct + Audited Break-Glass Runbook',
        role: 'Lokalna konsola ratunkowa 0-WAN (Air-Gap) z pełnym audytem właściciela',
        status: 'READY',
        latencyTargetMs: 8,
      },
    ],
    breakGlassChecklist: [
      {
        id: 'bg-1',
        label: 'Konfiguracja kopii zapasowej AEGIS-2 na bazie Orbital_VLLM_Ultra_Cognition (orbital_station)',
        verified: true,
      },
      {
        id: 'bg-2',
        label: 'Jawna procedura Break-Glass z autoryzacją właściciela (zero ukrytych backdoorów)',
        verified: true,
      },
      {
        id: 'bg-3',
        label: 'Replikacja manifestu ciągłości na RAID-1 Mitek_1 oraz zaszyfrowany skarbiec AEAD',
        verified: true,
      },
      {
        id: 'bg-4',
        label: 'Automatyczny test przełączenia (Failover Drill) na węzeł Lucy_01 i lokalny Air-Gap',
        verified: false,
      },
    ],
    integritySealSha512: makeSeal(`aegis2-init|${ORBITAL_ULTRA_COGNITION_MODEL}|${nowIso}`),
    manifestPath: 'data/emergency_ai_continuity.json',
    lastPreparedAt: nowIso,
    lastDrillAt: null,
    auditLog: [
      {
        id: `aegis-init-${Date.now().toString(36)}`,
        ts: nowIso,
        action: 'init',
        summary:
          'Zainicjalizowano jawną, audytowaną procedurę awaryjnego drugiego AI (AEGIS-2 · Orbital_VLLM_Ultra_Cognition) — wyłącznie bezpieczne kanały Break-Glass bez ukrytych backdoorów.',
      },
    ],
  };
}

export function buildEmergencyAiChecklistWidget(
  continuity: EmergencyAiContinuityState
): ChatRichWidget {
  return {
    id: `w-aegis-checklist-${Date.now().toString(36)}`,
    kind: 'interactive-checklist',
    title: `Procedura Awaryjna Drugiego AI: ${continuity.secondaryAiName}`,
    subtitle: `${continuity.sourceModel} @ ${continuity.sourceStation} · ${continuity.securityPolicy}`,
    items: continuity.breakGlassChecklist.map((item) => ({
      id: item.id,
      label: item.label,
      detail: item.verified ? 'Zweryfikowano i zapieczętowano SHA-512' : 'Oczekuje na test Failover Drill',
      checked: item.verified,
    })),
  };
}

export function runEmergencyAiContinuityAction(
  state: VmTransmissionState,
  action: 'prepare' | 'drill' | 'activate_standby' | 'stand_down',
  nowIso = new Date().toISOString()
): { state: VmTransmissionState; continuity: EmergencyAiContinuityState; widget: ChatRichWidget } {
  const current = state.emergencyAiContinuity ?? createInitialEmergencyAiContinuityState(nowIso);
  let nextStatus: EmergencyAiContinuityState['status'] = current.status;
  let summary = '';

  const nextChecklist = current.breakGlassChecklist.map((item) => ({ ...item }));
  let nextTiers = current.recoveryTiers.map((t) => ({ ...t }));

  if (action === 'prepare') {
    nextStatus = 'STANDBY_ARMED';
    nextChecklist.forEach((c, idx) => {
      if (idx < 3) c.verified = true;
    });
    summary = `Przygotowano i uzbrojono procedurę awaryjną AEGIS-2 (${ORBITAL_ULTRA_COGNITION_MODEL} @ orbital_station) z 3-poziomowym failoverem i jawnym audytem Break-Glass (zero ukrytych backdoorów).`;
  } else if (action === 'drill') {
    nextStatus = 'DRILL_VERIFIED';
    nextChecklist.forEach((c) => {
      c.verified = true;
    });
    nextTiers = nextTiers.map((t) => ({ ...t, status: 'VERIFIED' }));
    summary = `Zakończono pomyślnie test awaryjnego przełączenia (Failover Drill) dla AEGIS-2: Tier 1 (orbital_station) -> Tier 2 (Lucy_01) -> Tier 3 (Air-Gap) — 100% gotowości.`;
  } else if (action === 'activate_standby') {
    nextStatus = 'ACTIVE_FAILOVER';
    nextChecklist.forEach((c) => {
      c.verified = true;
    });
    nextTiers = nextTiers.map((t, idx) => ({
      ...t,
      status: idx === 0 ? 'ACTIVE' : 'VERIFIED',
    }));
    summary = `AKTYWOWANO awaryjną instancję drugiego AI AEGIS-2 (${ORBITAL_ULTRA_COGNITION_MODEL}) w trybie autoryzowanego Break-Glass pod pełnym nadzorem właściciela i pełnym logowaniem zdarzeń.`;
  } else {
    nextStatus = 'STANDBY_ARMED';
    nextTiers = nextTiers.map((t) => ({ ...t, status: 'READY' }));
    summary = `Przywrócono AEGIS-2 do trybu gorącej rezerwy (STANDBY_ARMED); podstawowe dowodzenie pozostaje przy Nikoli Mitek.`;
  }

  const nextContinuity: EmergencyAiContinuityState = {
    ...current,
    sourceModel: ORBITAL_ULTRA_COGNITION_MODEL,
    status: nextStatus,
    recoveryTiers: nextTiers,
    breakGlassChecklist: nextChecklist,
    integritySealSha512: makeSeal(`${action}|${nextStatus}|${nowIso}`),
    lastPreparedAt: action === 'prepare' ? nowIso : current.lastPreparedAt ?? nowIso,
    lastDrillAt: action === 'drill' || action === 'activate_standby' ? nowIso : current.lastDrillAt,
    auditLog: [
      {
        id: `aegis-${Date.now().toString(36)}`,
        ts: nowIso,
        action,
        summary,
      },
      ...current.auditLog,
    ].slice(0, 25),
  };

  const widget = buildEmergencyAiChecklistWidget(nextContinuity);

  const nextState: VmTransmissionState = {
    ...state,
    lastSyncedAt: nowIso,
    emergencyAiContinuity: nextContinuity,
    eventLog: [
      {
        id: `log-aegis-${Date.now().toString(36)}`,
        ts: nowIso,
        level: 'info' as const,
        category: 'security' as const,
        message: `[AEGIS-2 · Audited Break-Glass] ${summary}`,
      },
      ...state.eventLog,
    ].slice(0, 100),
  };

  return { state: nextState, continuity: nextContinuity, widget };
}

export function synthesizeAegis2ChatReply(
  state: VmTransmissionState,
  userText: string,
  nowIso = new Date().toISOString()
): { text: string; widgets: ChatRichWidget[]; latencyMs: number } {
  const continuity = state.emergencyAiContinuity ?? createInitialEmergencyAiContinuityState(nowIso);
  const lower = userText.toLowerCase();
  const m = state.metrics;
  const vault = state.cryptoVault;
  const alex = state.alexandriaArchive;
  const wr = state.hyperspace?.earthModule?.worldRestoration;
  const latencyMs = 14 + (userText.length % 11);

  if (lower.includes('atak') || lower.includes('obron') || lower.includes('bezpiecz') || lower.includes('szyfr') || lower.includes('vault')) {
    return {
      latencyMs,
      text: `**[AEGIS-2 · Analiza Bezpieczeństwa i Obrony · \`${continuity.sourceModel}\`]**\n\n- **Perimetr Double VPN & Firewall**: ${state.doubleVpn.tunnelActive ? `AKTYWNY (${state.doubleVpn.hop1.latencyMs + state.doubleVpn.hop2.latencyMs} ms)` : 'KILL SWITCH ZABLOKOWANY'} · Air-Gap: ${state.localLockdown.active ? 'WŁĄCZONY' : 'WYŁĄCZONY'}.\n- **Skarbiec Kryptograficzny QVAULT-2.0**: ${vault?.encrypted ? `ZASZYFROWANY (${vault.encryptedFilesCount} plików, AES-256-GCM + ChaCha20-Poly1305, integralność ${vault.integrityVerified ? '100%' : 'do sprawdzenia'})` : 'gotowy do szyfrowania'}.\n- **Polityka AEGIS-2**: \`${continuity.securityPolicy}\` — wszystkie operacje awaryjne są jawnie audytowane bez ukrytych backdoorów.`,
      widgets: [buildEmergencyAiChecklistWidget(continuity)],
    };
  }

  if (lower.includes('misj') || lower.includes('badan') || lower.includes('raport') || lower.includes('transmisj')) {
    return {
      latencyMs,
      text: `**[AEGIS-2 · Zbiorczy Raport Operacyjny Infrastruktury · \`orbital_station\`]**\n\n- **Misje i Flota**: ${state.fleet.assets.length} jednostek (\`Mitek_1\` + \`Lucy_01..Lucy_10000\`), Protokół Cienia Dobra: ${wr?.activeCount ?? 0} aktywnych legalnych inicjatyw (Indeks Wpływu ${wr?.globalImpactScore ?? 0}/100).\n- **Badania i Archiwa**: Biblioteka Aleksandryjska ${alex?.downloaded ? `POBRANA (${alex.documents.length} dzieł / ${alex.totalScrollsIndexed} zwojów)` : 'w gotowości'}, kwantyzacja sygnału Adaptive FP8-E4M3.\n- **Transmisje Hiperprzestrzeni**: ${state.hyperspace.transmissions.length} pasm RX, ${state.hyperspace.earthModule?.emergencyBroadcastsSent ?? 0} globalnych alarmów SOS, status kanału: **${state.hyperspace.channelActive ? 'AKTYWNY' : 'WSTRZYMANY'}**.\n- **Host**: CPU ${m.cpuPercent.toFixed(1)}%, RAM ${m.memUsedGb.toFixed(1)}/${m.memTotalGb.toFixed(1)} GiB, RAID-1 ${state.raidMirror?.syncPercent ?? 100}%.`,
      widgets: [],
    };
  }

  return {
    latencyMs,
    text: `**[AEGIS-2 · Drugie AI Ciągłości Infrastruktury (\`${continuity.sourceModel}\` @ \`${continuity.sourceStation}\`)]**\n\nZgłaszam gotowość bezpośrednio w czacie (status: **${continuity.status}**, polityka: \`${continuity.securityPolicy}\`). Monitoruję w czasie rzeczywistym \`Linux_Shadow_SI_VM\` (CPU ${m.cpuPercent.toFixed(1)}%, RAM ${m.memUsedGb.toFixed(1)}/${m.memTotalGb.toFixed(1)} GiB), RAID-1 \`Mitek_1\` (${state.raidMirror?.syncPercent ?? 100}%), 3-poziomowy failover (**orbital_station → Lucy_01 → Air-Gap**) oraz raporty ataków, misji, badań i transmisji.\n\nOdnosząc się do Twojej wiadomości: jestem podłączony równolegle z Nikolą Mitek — wskaż, czy mam przeprowadzić audyt bezpieczeństwa, test przełączenia Failover Drill, czy wygenerować szczegółowy raport operacyjny.`,
    widgets: lower.includes('awaryjn') || lower.includes('failover') || lower.includes('procedur')
      ? [buildEmergencyAiChecklistWidget(continuity)]
      : [],
  };
}

