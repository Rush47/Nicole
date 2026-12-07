import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isLocalOperationPermitted,
  setLocalFleetLockdown,
} from './localFleetLockdown.ts';
import { createInitialVmState } from './vmEngine.ts';

describe('Local Fleet Air-Gap & Firewall Lockdown (Flota lokalnie)', () => {
  it('immediately detaches all external connections, enforces DROP ALL WAN firewall rules, posts Lucy_01 alert, and keeps local operation permitted', () => {
    const initial = createInitialVmState('2026-12-07T12:00:00.000Z');
    assert.equal(initial.localLockdown.active, false);
    assert.equal(initial.doubleVpn.tunnelActive, true);

    const locked = setLocalFleetLockdown(initial, true, '2026-12-07T12:01:00.000Z');
    const st = locked.state;

    assert.equal(st.localLockdown.active, true);
    assert.equal(st.localLockdown.externalConnectionsDetached, true);
    assert.equal(st.localLockdown.firewallPolicy, 'AIRGAP_DROP_ALL_EXTERNAL');
    assert.ok(st.localLockdown.detachedTargets.length >= 4);
    assert.ok(st.localLockdown.firewallRules.some((r) => r.chain === 'INPUT' && r.action === 'DROP'));
    assert.ok(st.localLockdown.firewallRules.some((r) => r.chain === 'OUTPUT' && r.action === 'DROP'));
    assert.ok(st.localLockdown.firewallRules.some((r) => r.chain === 'FORWARD' && r.action === 'DROP'));

    // External VPN hops severed
    assert.equal(st.doubleVpn.hop1.connected, false);
    assert.equal(st.doubleVpn.hop2.connected, false);
    assert.equal(st.doubleVpn.tunnelActive, false);

    // Local operation remains permitted in Air-Gap mode
    assert.equal(isLocalOperationPermitted(st), true);

    // Console & Lucy_01 notification card reflect Air-Gap lockdown
    assert.ok(st.consoleLines.some((l) => l.text.includes('[NFTABLES]')));
    assert.ok(
      st.chatMessages.some(
        (m) => m.role === 'system' && m.notificationMeta?.title.includes('FLOTA LOKALNIE')
      )
    );
  });

  it('cleanly restores Double VPN and standard firewall policy when deactivating Flota lokalnie', () => {
    const initial = createInitialVmState('2026-12-07T12:00:00.000Z');
    const locked = setLocalFleetLockdown(initial, true, '2026-12-07T12:01:00.000Z');
    const restored = setLocalFleetLockdown(locked.state, false, '2026-12-07T12:02:00.000Z');

    assert.equal(restored.state.localLockdown.active, false);
    assert.equal(restored.state.localLockdown.externalConnectionsDetached, false);
    assert.equal(restored.state.localLockdown.firewallPolicy, 'STANDARD_DOUBLE_VPN');
    assert.equal(restored.state.doubleVpn.tunnelActive, true);
    assert.equal(restored.state.doubleVpn.hop1.connected, true);
    assert.equal(restored.state.doubleVpn.hop2.connected, true);
    assert.equal(restored.state.doubleVpn.killSwitchEngaged, false);
    assert.equal(isLocalOperationPermitted(restored.state), true);
  });
});
