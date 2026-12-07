import type {
  ResourceAdjustmentEntry,
  ResourceProfilePreset,
  VmResourceAllocationState,
  VmResourcePatch,
  VmTransmissionState,
} from '../types/transmission';

export interface ResourcePresetDefinition {
  id: ResourceProfilePreset;
  label: string;
  description: string;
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
}

export const RESOURCE_PRESETS: Record<ResourceProfilePreset, ResourcePresetDefinition> = {
  eco: {
    id: 'eco',
    label: 'Oszczędny (Eco)',
    description: 'Minimalny przydział zasobów dla lekkich sesji konsoli.',
    minVcpu: 2,
    maxVcpu: 12,
    minRamGb: 4,
    maxRamGb: 32,
    minVramGb: 4,
    maxVramGb: 16,
    scaleUpCpuThreshold: 80,
    scaleDownCpuThreshold: 30,
    scaleUpRamThreshold: 82,
    scaleDownRamThreshold: 38,
  },
  balanced: {
    id: 'balanced',
    label: 'Zrównoważony',
    description: 'Płynne skalowanie KVM hotplug dla transmisji i potoku vLLM.',
    minVcpu: 4,
    maxVcpu: 24,
    minRamGb: 8,
    maxRamGb: 96,
    minVramGb: 8,
    maxVramGb: 32,
    scaleUpCpuThreshold: 72,
    scaleDownCpuThreshold: 25,
    scaleUpRamThreshold: 78,
    scaleDownRamThreshold: 32,
  },
  performance: {
    id: 'performance',
    label: 'Wydajność',
    description: 'Wyższa rezerwa bazowa i szybka reakcja na wzrost obciążenia.',
    minVcpu: 8,
    maxVcpu: 28,
    minRamGb: 16,
    maxRamGb: 112,
    minVramGb: 12,
    maxVramGb: 40,
    scaleUpCpuThreshold: 60,
    scaleDownCpuThreshold: 20,
    scaleUpRamThreshold: 68,
    scaleDownRamThreshold: 28,
  },
  burst: {
    id: 'burst',
    label: 'Burst (Maksymalny)',
    description: 'Agresywna alokacja z puli orbital_station pod zadania obliczeniowe.',
    minVcpu: 12,
    maxVcpu: 32,
    minRamGb: 32,
    maxRamGb: 128,
    minVramGb: 16,
    maxVramGb: 48,
    scaleUpCpuThreshold: 50,
    scaleDownCpuThreshold: 15,
    scaleUpRamThreshold: 60,
    scaleDownRamThreshold: 22,
  },
};

let adjCounter = 1;
function nextAdjId(): string {
  adjCounter += 1;
  return `alloc-${Date.now().toString(36)}-${adjCounter.toString(36)}`;
}

function clampInt(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(val)));
}

export function createInitialResourceAllocation(
  nowIso = new Date().toISOString()
): VmResourceAllocationState {
  const preset = RESOURCE_PRESETS.balanced;
  return {
    hostStation: 'orbital_station',
    hostTotalVcpu: 32,
    hostTotalRamGb: 128,
    hostTotalVramGb: 48,
    hostTotalStorageGb: 2000,
    mode: 'dynamic',
    profile: 'balanced',
    allocatedVcpu: 8,
    allocatedRamGb: 16,
    allocatedVramGb: 12,
    allocatedStorageGb: 120,
    minVcpu: preset.minVcpu,
    maxVcpu: preset.maxVcpu,
    minRamGb: preset.minRamGb,
    maxRamGb: preset.maxRamGb,
    minVramGb: preset.minVramGb,
    maxVramGb: preset.maxVramGb,
    scaleUpCpuThreshold: preset.scaleUpCpuThreshold,
    scaleDownCpuThreshold: preset.scaleDownCpuThreshold,
    scaleUpRamThreshold: preset.scaleUpRamThreshold,
    scaleDownRamThreshold: preset.scaleDownRamThreshold,
    simulatedLoadBoost: 0,
    cooldownTicks: 0,
    lastAction: 'NONE',
    lastReason: 'Aktywny autoskaler KVM hotplug / virtio-balloon na orbital_station.',
    lastScaledAt: nowIso,
    scaleEventsCount: 0,
    recentAdjustments: [],
  };
}

export function evaluateDynamicAllocation(
  state: VmTransmissionState,
  nowIso = new Date().toISOString(),
  forceImmediate = false
): { state: VmTransmissionState; scaled: boolean; logMessage?: string } {
  const res = state.resources;
  if (state.powerState !== 'RUNNING' || res.mode !== 'dynamic') {
    return { state, scaled: false };
  }

  if (!forceImmediate && res.cooldownTicks > 0) {
    return {
      scaled: false,
      state: {
        ...state,
        resources: {
          ...res,
          cooldownTicks: res.cooldownTicks - 1,
        },
      },
    };
  }

  const cpuPct = state.metrics.cpuPercent;
  const ramPct =
    res.allocatedRamGb > 0
      ? (state.metrics.memUsedGb / res.allocatedRamGb) * 100
      : 0;

  const needCpuUp = cpuPct >= res.scaleUpCpuThreshold && res.allocatedVcpu < res.maxVcpu;
  const needRamUp = ramPct >= res.scaleUpRamThreshold && res.allocatedRamGb < res.maxRamGb;
  const needVramUp =
    (needCpuUp || state.endpoint.quality === '1440p30' || state.endpoint.quality === '1080p60') &&
    cpuPct >= res.scaleUpCpuThreshold &&
    res.allocatedVramGb < res.maxVramGb;

  if (needCpuUp || needRamUp || needVramUp) {
    const nextVcpu = needCpuUp
      ? Math.min(res.maxVcpu, res.hostTotalVcpu, res.allocatedVcpu + 2)
      : res.allocatedVcpu;
    const nextRam = needRamUp || needCpuUp
      ? Math.min(res.maxRamGb, res.hostTotalRamGb, res.allocatedRamGb + 4)
      : res.allocatedRamGb;
    const nextVram = needVramUp
      ? Math.min(res.maxVramGb, res.hostTotalVramGb, res.allocatedVramGb + 4)
      : res.allocatedVramGb;

    const vcpuDelta = nextVcpu - res.allocatedVcpu;
    const ramDeltaGb = nextRam - res.allocatedRamGb;
    const vramDeltaGb = nextVram - res.allocatedVramGb;

    if (vcpuDelta > 0 || ramDeltaGb > 0 || vramDeltaGb > 0) {
      const reason = `KVM hotplug (+${vcpuDelta} vCPU, +${ramDeltaGb} GiB RAM${vramDeltaGb > 0 ? `, +${vramDeltaGb} GiB VRAM` : ''}) — CPU ${cpuPct.toFixed(1)}% / RAM ${ramPct.toFixed(0)}%`;
      const adjustment: ResourceAdjustmentEntry = {
        id: nextAdjId(),
        ts: nowIso,
        action: 'SCALE_UP',
        vcpuDelta,
        ramDeltaGb,
        vramDeltaGb,
        vcpuAfter: nextVcpu,
        ramAfterGb: nextRam,
        vramAfterGb: nextVram,
        reason,
      };
      const nextRes: VmResourceAllocationState = {
        ...res,
        allocatedVcpu: nextVcpu,
        allocatedRamGb: nextRam,
        allocatedVramGb: nextVram,
        cooldownTicks: 3,
        lastAction: 'SCALE_UP',
        lastReason: reason,
        lastScaledAt: nowIso,
        scaleEventsCount: res.scaleEventsCount + 1,
        recentAdjustments: [adjustment, ...res.recentAdjustments].slice(0, 12),
      };

      return {
        scaled: true,
        logMessage: `Dynamiczna alokacja (${state.endpoint.stationName}): ${reason}`,
        state: {
          ...state,
          resources: nextRes,
          metrics: {
            ...state.metrics,
            memTotalGb: nextRam,
            diskTotalGb: nextRes.allocatedStorageGb,
          },
        },
      };
    }
  }

  // Scale down gently via virtio-balloon when both CPU and RAM utilization are comfortably low
  const canCpuDown =
    cpuPct <= res.scaleDownCpuThreshold && res.allocatedVcpu > res.minVcpu;
  const canRamDown =
    ramPct <= res.scaleDownRamThreshold &&
    res.allocatedRamGb > res.minRamGb &&
    res.allocatedRamGb - 4 > state.metrics.memUsedGb + 1.5;

  if (canCpuDown && canRamDown) {
    const nextVcpu = Math.max(res.minVcpu, res.allocatedVcpu - 2);
    const nextRam = Math.max(res.minRamGb, res.allocatedRamGb - 4);
    const nextVram =
      res.allocatedVramGb > res.minVramGb
        ? Math.max(res.minVramGb, res.allocatedVramGb - 4)
        : res.allocatedVramGb;

    const vcpuDelta = nextVcpu - res.allocatedVcpu;
    const ramDeltaGb = nextRam - res.allocatedRamGb;
    const vramDeltaGb = nextVram - res.allocatedVramGb;

    if (vcpuDelta < 0 || ramDeltaGb < 0 || vramDeltaGb < 0) {
      const reason = `virtio-balloon (${vcpuDelta} vCPU, ${ramDeltaGb} GiB RAM${vramDeltaGb < 0 ? `, ${vramDeltaGb} GiB VRAM` : ''}) — niskie obciążenie CPU ${cpuPct.toFixed(1)}% / RAM ${ramPct.toFixed(0)}%`;
      const adjustment: ResourceAdjustmentEntry = {
        id: nextAdjId(),
        ts: nowIso,
        action: 'SCALE_DOWN',
        vcpuDelta,
        ramDeltaGb,
        vramDeltaGb,
        vcpuAfter: nextVcpu,
        ramAfterGb: nextRam,
        vramAfterGb: nextVram,
        reason,
      };

      const nextRes: VmResourceAllocationState = {
        ...res,
        allocatedVcpu: nextVcpu,
        allocatedRamGb: nextRam,
        allocatedVramGb: nextVram,
        cooldownTicks: 4,
        lastAction: 'SCALE_DOWN',
        lastReason: reason,
        lastScaledAt: nowIso,
        scaleEventsCount: res.scaleEventsCount + 1,
        recentAdjustments: [adjustment, ...res.recentAdjustments].slice(0, 12),
      };

      return {
        scaled: true,
        logMessage: `Dynamiczna alokacja (${state.endpoint.stationName}): ${reason}`,
        state: {
          ...state,
          resources: nextRes,
          metrics: {
            ...state.metrics,
            memTotalGb: nextRam,
            diskTotalGb: nextRes.allocatedStorageGb,
          },
        },
      };
    }
  }

  return { state, scaled: false };
}

export function applyResourcePatch(
  state: VmTransmissionState,
  patch: VmResourcePatch,
  nowIso = new Date().toISOString()
): { ok: true; state: VmTransmissionState; logMessage: string } | { ok: false; error: string } {
  const cur = state.resources;
  let next: VmResourceAllocationState = { ...cur };

  if (patch.mode !== undefined) {
    if (patch.mode !== 'dynamic' && patch.mode !== 'manual') {
      return { ok: false, error: 'Tryb alokacji musi mieć wartość "dynamic" lub "manual".' };
    }
    next.mode = patch.mode;
  }

  if (patch.profile !== undefined) {
    const preset = RESOURCE_PRESETS[patch.profile];
    if (!preset) {
      return { ok: false, error: 'Nieobsługiwany profil alokacji zasobów.' };
    }
    next = {
      ...next,
      profile: preset.id,
      minVcpu: preset.minVcpu,
      maxVcpu: preset.maxVcpu,
      minRamGb: preset.minRamGb,
      maxRamGb: preset.maxRamGb,
      minVramGb: preset.minVramGb,
      maxVramGb: preset.maxVramGb,
      scaleUpCpuThreshold: preset.scaleUpCpuThreshold,
      scaleDownCpuThreshold: preset.scaleDownCpuThreshold,
      scaleUpRamThreshold: preset.scaleUpRamThreshold,
      scaleDownRamThreshold: preset.scaleDownRamThreshold,
    };
  }

  if (patch.minVcpu !== undefined) {
    const v = Number(patch.minVcpu);
    if (!Number.isFinite(v) || v < 1 || v > cur.hostTotalVcpu) {
      return { ok: false, error: `minVcpu musi być w zakresie 1–${cur.hostTotalVcpu}.` };
    }
    next.minVcpu = clampInt(v, 1, cur.hostTotalVcpu);
  }
  if (patch.maxVcpu !== undefined) {
    const v = Number(patch.maxVcpu);
    if (!Number.isFinite(v) || v < 1 || v > cur.hostTotalVcpu) {
      return { ok: false, error: `maxVcpu musi być w zakresie 1–${cur.hostTotalVcpu}.` };
    }
    next.maxVcpu = clampInt(v, 1, cur.hostTotalVcpu);
  }
  if (next.minVcpu > next.maxVcpu) {
    return { ok: false, error: 'Minimum vCPU nie może przekraczać maksimum vCPU.' };
  }

  if (patch.minRamGb !== undefined) {
    const v = Number(patch.minRamGb);
    if (!Number.isFinite(v) || v < 2 || v > cur.hostTotalRamGb) {
      return { ok: false, error: `minRamGb musi być w zakresie 2–${cur.hostTotalRamGb}.` };
    }
    next.minRamGb = clampInt(v, 2, cur.hostTotalRamGb);
  }
  if (patch.maxRamGb !== undefined) {
    const v = Number(patch.maxRamGb);
    if (!Number.isFinite(v) || v < 2 || v > cur.hostTotalRamGb) {
      return { ok: false, error: `maxRamGb musi być w zakresie 2–${cur.hostTotalRamGb}.` };
    }
    next.maxRamGb = clampInt(v, 2, cur.hostTotalRamGb);
  }
  if (next.minRamGb > next.maxRamGb) {
    return { ok: false, error: 'Minimum RAM nie może przekraczać maksimum RAM.' };
  }

  if (patch.minVramGb !== undefined) {
    const v = Number(patch.minVramGb);
    if (!Number.isFinite(v) || v < 2 || v > cur.hostTotalVramGb) {
      return { ok: false, error: `minVramGb musi być w zakresie 2–${cur.hostTotalVramGb}.` };
    }
    next.minVramGb = clampInt(v, 2, cur.hostTotalVramGb);
  }
  if (patch.maxVramGb !== undefined) {
    const v = Number(patch.maxVramGb);
    if (!Number.isFinite(v) || v < 2 || v > cur.hostTotalVramGb) {
      return { ok: false, error: `maxVramGb musi być w zakresie 2–${cur.hostTotalVramGb}.` };
    }
    next.maxVramGb = clampInt(v, 2, cur.hostTotalVramGb);
  }
  if (next.minVramGb > next.maxVramGb) {
    return { ok: false, error: 'Minimum VRAM nie może przekraczać maksimum VRAM.' };
  }

  if (patch.scaleUpCpuThreshold !== undefined) {
    const v = Number(patch.scaleUpCpuThreshold);
    if (!Number.isFinite(v) || v < 30 || v > 95) {
      return { ok: false, error: 'Próg skalowania w górę CPU musi wynosić 30–95%.' };
    }
    next.scaleUpCpuThreshold = clampInt(v, 30, 95);
  }
  if (patch.scaleDownCpuThreshold !== undefined) {
    const v = Number(patch.scaleDownCpuThreshold);
    if (!Number.isFinite(v) || v < 5 || v > 70) {
      return { ok: false, error: 'Próg skalowania w dół CPU musi wynosić 5–70%.' };
    }
    next.scaleDownCpuThreshold = clampInt(v, 5, 70);
  }
  if (next.scaleDownCpuThreshold >= next.scaleUpCpuThreshold) {
    return { ok: false, error: 'Próg skalowania w dół CPU musi być niższy od progu skalowania w górę.' };
  }

  if (patch.scaleUpRamThreshold !== undefined) {
    const v = Number(patch.scaleUpRamThreshold);
    if (!Number.isFinite(v) || v < 35 || v > 95) {
      return { ok: false, error: 'Próg skalowania w górę RAM musi wynosić 35–95%.' };
    }
    next.scaleUpRamThreshold = clampInt(v, 35, 95);
  }
  if (patch.scaleDownRamThreshold !== undefined) {
    const v = Number(patch.scaleDownRamThreshold);
    if (!Number.isFinite(v) || v < 10 || v > 70) {
      return { ok: false, error: 'Próg skalowania w dół RAM musi wynosić 10–70%.' };
    }
    next.scaleDownRamThreshold = clampInt(v, 10, 70);
  }
  if (next.scaleDownRamThreshold >= next.scaleUpRamThreshold) {
    return { ok: false, error: 'Próg skalowania w dół RAM musi być niższy od progu skalowania w górę.' };
  }

  if (patch.simulatedLoadBoost !== undefined) {
    const v = Number(patch.simulatedLoadBoost);
    if (!Number.isFinite(v) || v < 0 || v > 65) {
      return { ok: false, error: 'Symulowany skok obciążenia musi mieścić się w 0–65%.' };
    }
    next.simulatedLoadBoost = clampInt(v, 0, 65);
  }

  if (patch.allocatedVcpu !== undefined) {
    const v = Number(patch.allocatedVcpu);
    if (!Number.isFinite(v) || v < 1 || v > cur.hostTotalVcpu) {
      return { ok: false, error: `Przydział vCPU musi być w zakresie 1–${cur.hostTotalVcpu}.` };
    }
    next.allocatedVcpu = clampInt(v, 1, cur.hostTotalVcpu);
  } else {
    next.allocatedVcpu = clampInt(next.allocatedVcpu, next.minVcpu, next.maxVcpu);
  }

  if (patch.allocatedRamGb !== undefined) {
    const v = Number(patch.allocatedRamGb);
    if (!Number.isFinite(v) || v < 2 || v > cur.hostTotalRamGb) {
      return { ok: false, error: `Przydział RAM musi być w zakresie 2–${cur.hostTotalRamGb} GiB.` };
    }
    next.allocatedRamGb = clampInt(v, 2, cur.hostTotalRamGb);
  } else {
    next.allocatedRamGb = clampInt(next.allocatedRamGb, next.minRamGb, next.maxRamGb);
  }

  if (patch.allocatedVramGb !== undefined) {
    const v = Number(patch.allocatedVramGb);
    if (!Number.isFinite(v) || v < 2 || v > cur.hostTotalVramGb) {
      return { ok: false, error: `Przydział VRAM musi być w zakresie 2–${cur.hostTotalVramGb} GiB.` };
    }
    next.allocatedVramGb = clampInt(v, 2, cur.hostTotalVramGb);
  } else {
    next.allocatedVramGb = clampInt(next.allocatedVramGb, next.minVramGb, next.maxVramGb);
  }

  if (patch.allocatedStorageGb !== undefined) {
    const v = Number(patch.allocatedStorageGb);
    if (!Number.isFinite(v) || v < 60 || v > cur.hostTotalStorageGb) {
      return {
        ok: false,
        error: `Przydział dysku NVMe musi być w zakresie 60–${cur.hostTotalStorageGb} GiB.`,
      };
    }
    next.allocatedStorageGb = clampInt(v, 60, cur.hostTotalStorageGb);
  }

  const vcpuDelta = next.allocatedVcpu - cur.allocatedVcpu;
  const ramDeltaGb = next.allocatedRamGb - cur.allocatedRamGb;
  const vramDeltaGb = next.allocatedVramGb - cur.allocatedVramGb;
  const quotaChanged = vcpuDelta !== 0 || ramDeltaGb !== 0 || vramDeltaGb !== 0;

  const reason = quotaChanged
    ? `Zaktualizowano zasoby VM (${next.allocatedVcpu} vCPU, ${next.allocatedRamGb} GiB RAM, ${next.allocatedVramGb} GiB VRAM · tryb: ${next.mode}).`
    : `Zaktualizowano politykę alokacji zasobów (${next.mode}, profil: ${next.profile}${next.simulatedLoadBoost > 0 ? `, obciążenie +${next.simulatedLoadBoost}%` : ''}).`;

  if (quotaChanged) {
    const adjustment: ResourceAdjustmentEntry = {
      id: nextAdjId(),
      ts: nowIso,
      action: 'MANUAL_SET',
      vcpuDelta,
      ramDeltaGb,
      vramDeltaGb,
      vcpuAfter: next.allocatedVcpu,
      ramAfterGb: next.allocatedRamGb,
      vramAfterGb: next.allocatedVramGb,
      reason,
    };
    next.lastAction = 'MANUAL_SET';
    next.lastReason = reason;
    next.lastScaledAt = nowIso;
    next.scaleEventsCount = cur.scaleEventsCount + 1;
    next.recentAdjustments = [adjustment, ...cur.recentAdjustments].slice(0, 12);
  } else {
    next.lastReason = reason;
  }

  let updatedState: VmTransmissionState = {
    ...state,
    resources: next,
    metrics: {
      ...state.metrics,
      memTotalGb: next.allocatedRamGb,
      diskTotalGb: next.allocatedStorageGb,
    },
  };

  if (patch.rebalanceNow) {
    const evaluated = evaluateDynamicAllocation(updatedState, nowIso, true);
    updatedState = evaluated.state;
    if (evaluated.scaled && evaluated.logMessage) {
      return { ok: true, state: updatedState, logMessage: evaluated.logMessage };
    }
  }

  return {
    ok: true,
    state: updatedState,
    logMessage: reason,
  };
}
