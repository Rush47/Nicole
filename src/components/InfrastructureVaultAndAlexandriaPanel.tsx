import React, { useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Cpu,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { VmTransmissionState } from '../types/transmission';

interface InfrastructureVaultAndAlexandriaPanelProps {
  state: VmTransmissionState;
  busy?: boolean;
  onDownloadAlexandria: (postToChat?: boolean) => Promise<{ ok: boolean; error?: string }>;
  onEncryptVault: () => Promise<{ ok: boolean; error?: string }>;
  onVerifyVault: () => Promise<{ ok: boolean; error?: string }>;
  onEmergencyAiAction: (
    action: 'prepare' | 'drill' | 'activate_standby' | 'stand_down',
    postToChat?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenChat: () => void;
}

export const InfrastructureVaultAndAlexandriaPanel: React.FC<
  InfrastructureVaultAndAlexandriaPanelProps
> = ({
  state,
  busy = false,
  onDownloadAlexandria,
  onEncryptVault,
  onVerifyVault,
  onEmergencyAiAction,
  onOpenChat,
}) => {
  const [localMsg, setLocalMsg] = useState<string | null>(null);
  const [localErr, setLocalErr] = useState<string | null>(null);

  const alexandria = state.alexandriaArchive;
  const vault = state.cryptoVault;
  const aegis = state.emergencyAiContinuity;

  const runAction = async (
    fn: () => Promise<{ ok: boolean; error?: string }>,
    okMsg: string
  ) => {
    setLocalErr(null);
    setLocalMsg(null);
    const res = await fn();
    if (res.ok) {
      setLocalMsg(okMsg);
    } else if (res.error) {
      setLocalErr(res.error);
    }
  };

  return (
    <div className="space-y-4">
      {localMsg && (
        <div
          role="status"
          className="border border-emerald-500/45 bg-emerald-950/25 px-4 py-2 text-xs font-mono text-emerald-200 flex items-center justify-between gap-3"
        >
          <span>{localMsg}</span>
          <button
            type="button"
            onClick={onOpenChat}
            className="px-2.5 py-1 border border-emerald-400/50 text-emerald-100 hover:bg-emerald-500/15 cursor-pointer shrink-0"
          >
            Otwórz Czat Nikola
          </button>
        </div>
      )}
      {localErr && (
        <div
          role="alert"
          className="border border-rose-500/45 bg-rose-950/25 px-4 py-2 text-xs font-mono text-rose-200"
        >
          {localErr}
        </div>
      )}

      {/* 1. Biblioteka Aleksandryjska — Sci-Fi Spacetime Transmission Simulation + Verified Historical Reconstruction */}
      <section
        data-testid="alexandria-archive-panel"
        className="border border-amber-500/40 bg-[#0d0c09] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-amber-500/15 text-amber-200 border border-amber-400/50 font-semibold">
                <BookOpen className="w-3.5 h-3.5" />
                BIBLIOTEKA ALEKSANDRYJSKA · 48 P.N.E.
              </span>
              <span className="px-2 py-0.5 bg-slate-900 border border-slate-700 text-slate-300">
                Symulacja Sci-Fi · Zweryfikowana Rekonstrukcja Historyczna
              </span>
            </div>
            <p className="text-xs font-mono text-slate-400">
              Nośna: <span className="text-amber-200">{alexandria?.spacetimeCarrier ?? 'Moduł Ziemia (EARTH-MOD-01)'}</span>{' '}
              · Status:{' '}
              <span className={alexandria?.downloaded ? 'text-emerald-300 font-semibold' : 'text-amber-300'}>
                {alexandria?.downloaded
                  ? `POBRANO (${alexandria.documents.length} dzieł · ${alexandria.totalScrollsIndexed} zwojów)`
                  : 'GOTOWY DO TRANSMISJI'}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="alexandria-download-btn"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => onDownloadAlexandria(true),
                  'Pobrano Archiwum Biblioteki Aleksandryjskiej (7 udokumentowanych dzieł) i otwarto czytnik w Czacie Nikoli.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 text-slate-950 text-xs font-semibold hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {alexandria?.downloaded ? 'Odśwież Transmisję i Wyślij do Czatu' : 'Nawiąż Transmisję Czasoprzestrzenną'}
            </button>
          </div>
        </div>

        {alexandria?.downloaded && alexandria.documents.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {alexandria.documents.map((doc) => (
              <div key={doc.id} className="border border-slate-800 bg-[#080a0f] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <span className="text-amber-300 font-semibold">{doc.catalogCode}</span>
                  <span className="text-slate-400">{doc.era}</span>
                </div>
                <div className="text-xs font-semibold text-slate-100 leading-snug">{doc.title}</div>
                <div className="text-[11px] text-slate-400">{doc.author}</div>
                <p className="text-[11px] text-slate-300 leading-relaxed line-clamp-3">{doc.summary}</p>
                <div className="text-[10px] font-mono text-emerald-300/90 pt-0.5">
                  {doc.historicalStatus} · {doc.scrollCount} zw.
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs font-mono text-slate-400 border border-slate-800 bg-[#07090e] px-3 py-2.5">
            Kliknij „Nawiąż Transmisję Czasoprzestrzenną”, aby pobrać zweryfikowany katalog 7 historycznych dzieł szkoły aleksandryjskiej (Kallimach, Eratostenes, Euklides, Archimedes, Arystarch, Heron, Hypatia) i zapisać pakiet w <code>data/alexandria_archive_bundle.json</code>.
          </div>
        )}
      </section>

      {/* 2. Dual AEAD Quantum-Ready Crypto Vault */}
      <section
        data-testid="crypto-vault-panel"
        className="border border-cyan-500/40 bg-[#080d14] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-cyan-500/15 text-cyan-200 border border-cyan-400/50 font-semibold">
                <Lock className="w-3.5 h-3.5" />
                SKARBIEC KRYPTOGRAFICZNY QVAULT-2.0
              </span>
              <span
                className={`px-2 py-0.5 border text-[11px] font-semibold ${
                  vault?.encrypted && vault.integrityVerified
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-amber-500/50 bg-amber-500/10 text-amber-200'
                }`}
              >
                {vault?.encrypted && vault.integrityVerified
                  ? 'ZASZYFROWANO · INTEGRALNOŚĆ 100%'
                  : 'OCZEKUJE NA SZYFROWANIE'}
              </span>
            </div>
            <p className="text-xs font-mono text-slate-300">
              Algorytm:{' '}
              <span className="text-cyan-300">
                {vault?.algorithmSuite ?? 'AES-256-GCM + ChaCha20-Poly1305 (Dual AEAD) + HKDF-SHA-512 + HMAC-SHA-512'}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="vault-encrypt-btn"
              disabled={busy}
              onClick={() =>
                void runAction(
                  onEncryptVault,
                  'Zaszyfrowano projekt i stan infrastruktury podwójnym AEAD (AES-256-GCM + ChaCha20-Poly1305 + HKDF-SHA-512).'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cyan-400 text-slate-950 text-xs font-semibold hover:bg-cyan-300 disabled:opacity-50 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Zaszyfruj Projekt i Infrastrukturę
            </button>
            <button
              type="button"
              data-testid="vault-verify-btn"
              disabled={busy || !vault?.encrypted}
              onClick={() =>
                void runAction(
                  onVerifyVault,
                  'Zweryfikowano pieczęć HMAC-SHA-512 oraz oba tagi AEAD (AES-256-GCM + ChaCha20-Poly1305) — 100% integralności.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 text-xs font-mono hover:bg-emerald-500/20 disabled:opacity-40 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Zweryfikuj AEAD
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs font-mono">
          <div className="border border-slate-800 bg-[#06090f] p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">Zaindeksowane pliki</div>
            <div className="text-sm font-semibold text-white tabular-nums mt-0.5">
              {vault?.encryptedFilesCount ?? 0} plików
            </div>
          </div>
          <div className="border border-slate-800 bg-[#06090f] p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">Rozmiar szyfrogramu</div>
            <div className="text-sm font-semibold text-cyan-300 tabular-nums mt-0.5">
              {vault?.ciphertextBytes ? `${(vault.ciphertextBytes / 1024).toFixed(1)} KB` : '0 KB'}
            </div>
          </div>
          <div className="border border-slate-800 bg-[#06090f] p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">Korzeń Merkle SHA-512</div>
            <div className="text-xs font-semibold text-emerald-300 truncate mt-0.5">
              {vault?.merkleRootSha512 && vault.merkleRootSha512 !== 'pending'
                ? `${vault.merkleRootSha512.slice(0, 20)}…`
                : 'oczekuje'}
            </div>
          </div>
          <div className="border border-slate-800 bg-[#06090f] p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">Plik skarbca</div>
            <div className="text-[11px] text-slate-200 truncate mt-0.5">
              {vault?.vaultFilePath ?? 'data/encrypted_vault/project_infrastructure.qvault.enc'}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Audited Break-Glass Emergency Secondary AI Continuity (AEGIS-2) */}
      <section
        data-testid="emergency-ai-panel"
        className="border border-emerald-500/40 bg-[#08100d] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-emerald-500/15 text-emerald-200 border border-emerald-400/50 font-semibold">
                <Cpu className="w-3.5 h-3.5" />
                DRUGIE AI AWARYJNE · {aegis?.secondaryAiName ?? 'AEGIS-2 (Continuity AI)'}
              </span>
              <span className="px-2 py-0.5 border border-cyan-500/40 bg-cyan-500/10 text-cyan-200">
                {aegis?.status ?? 'STANDBY_ARMED'}
              </span>
              <span className="px-2 py-0.5 border border-emerald-500/40 bg-emerald-950/40 text-emerald-300">
                {aegis?.securityPolicy ?? 'AUDITED_BREAK_GLASS_ONLY · ZERO_HIDDEN_BACKDOORS'}
              </span>
            </div>
            <p className="text-xs font-mono text-slate-300">
              Model bazowy: <span className="text-white font-semibold">{aegis?.sourceModel ?? 'Orbital_VLLM_Ultra_Cognition'}</span>{' '}
              @ <span className="text-cyan-300">{aegis?.sourceStation ?? 'orbital_station'}</span> · Manifest:{' '}
              <code>{aegis?.manifestPath ?? 'data/emergency_ai_continuity.json'}</code>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="aegis-drill-btn"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => onEmergencyAiAction('drill', true),
                  'Zakończono Failover Drill AEGIS-2 (orbital_station -> Lucy_01 -> Air-Gap) — 100% gotowości.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-400 text-slate-950 text-xs font-semibold hover:bg-emerald-300 disabled:opacity-50 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              Test Przełączenia (Failover Drill)
            </button>
            <button
              type="button"
              data-testid="aegis-activate-btn"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () =>
                    onEmergencyAiAction(
                      aegis?.status === 'ACTIVE_FAILOVER' ? 'stand_down' : 'activate_standby',
                      true
                    ),
                  aegis?.status === 'ACTIVE_FAILOVER'
                    ? 'Przywrócono AEGIS-2 do gorącej rezerwy (STANDBY_ARMED).'
                    : 'Aktywowano awaryjne drugie AI AEGIS-2 w trybie jawnego, audytowanego Break-Glass.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-amber-400/60 bg-amber-500/15 text-amber-200 text-xs font-mono hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
            >
              {aegis?.status === 'ACTIVE_FAILOVER' ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  Powrót do Standby
                </>
              ) : (
                <>
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Aktywuj Break-Glass
                </>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {(aegis?.recoveryTiers ?? []).map((tier) => (
            <div key={tier.tier} className="border border-slate-800 bg-[#060a0e] p-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-emerald-300 font-semibold">TIER {tier.tier}</span>
                <span className="px-1.5 py-0.5 bg-slate-900 border border-slate-700 text-cyan-300">
                  {tier.status} · {tier.latencyTargetMs} ms
                </span>
              </div>
              <div className="text-xs font-semibold text-white">{tier.node}</div>
              <div className="text-[11px] font-mono text-cyan-200/90">{tier.model}</div>
              <p className="text-[11px] text-slate-400">{tier.role}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs font-mono">
          {(aegis?.breakGlassChecklist ?? []).map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-2 border border-slate-800 bg-[#070b10] px-2.5 py-1.5 text-slate-200"
            >
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${item.verified ? 'text-emerald-400' : 'text-slate-600'}`}
              />
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
