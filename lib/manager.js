// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {ZeroTierClient} from './client.js';
import {isDefaultRoute, readTextFile, run} from './util.js';

const OPTION_KEYS = ['allowManaged', 'allowGlobal', 'allowDefault', 'allowDNS'];

/**
 * Tracks the ZeroTier service state and performs network actions.
 *
 * serviceState: 'starting' | 'ok' | 'no-token' | 'unauthorized' | 'unreachable'
 * Emits 'changed' after every refresh.
 */
export class Manager extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._client = new ZeroTierClient();
        this.serviceState = 'starting';
        this.status = null;
        this.networks = [];
        this._joined = [];
        this._busy = false;
        this._destroyed = false;
        this._timeoutId = 0;
        this._known = this._loadKnown();

        this._intervalChangedId = this._settings.connect('changed::poll-interval',
            () => this._schedule());
    }

    start() {
        this.refresh();
        this._schedule();
    }

    destroy() {
        this._destroyed = true;
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        this._settings.disconnect(this._intervalChangedId);
        this._client.destroy();
    }

    _schedule() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
            this._settings.get_int('poll-interval'), () => {
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
    }

    // ---- remembered networks ------------------------------------------

    _loadKnown() {
        try {
            const known = JSON.parse(this._settings.get_string('known-networks'));
            return known && typeof known === 'object' ? known : {};
        } catch {
            return {};
        }
    }

    _saveKnown() {
        const json = JSON.stringify(this._known);
        if (json !== this._settings.get_string('known-networks'))
            this._settings.set_string('known-networks', json);
    }

    _remember(net) {
        const entry = {name: net.name || this._known[net.id]?.name || ''};
        for (const key of OPTION_KEYS)
            entry[key] = !!net[key];
        this._known[net.id] = entry;
    }

    _savedOptions(id) {
        const saved = this._known[id];
        const options = {};
        for (const key of OPTION_KEYS)
            options[key] = saved ? !!saved[key] : key === 'allowManaged';
        return options;
    }

    // ---- state --------------------------------------------------------

    async refresh() {
        if (this._busy || this._destroyed)
            return;
        this._busy = true;
        try {
            if (!this._client.hasToken && !this._client.loadToken()) {
                this._setOffline('no-token');
                return;
            }
            const status = await this._client.status();
            const joined = await this._client.networks();
            if (this._destroyed)
                return;
            this.status = status;
            this._joined = Array.isArray(joined) ? joined : [];
            this.serviceState = 'ok';
            for (const net of this._joined)
                this._remember(net);
            this._saveKnown();
        } catch (e) {
            if (this._destroyed)
                return;
            if (e.kind === 'unauthorized') {
                this._client.clearToken();
                this._setOffline('unauthorized');
            } else {
                this._setOffline('unreachable');
            }
        } finally {
            this._busy = false;
            if (!this._destroyed) {
                this._buildView();
                this.emit('changed');
            }
        }
    }

    _setOffline(state) {
        this.serviceState = state;
        this.status = null;
        this._joined = [];
    }

    _buildView() {
        const view = this._joined.map(net => ({
            id: net.id,
            name: net.name || this._known[net.id]?.name || net.id,
            joined: true,
            status: net.status ?? 'UNKNOWN',
            type: net.type ?? '',
            device: net.portDeviceName ?? '',
            mac: net.mac ?? '',
            mtu: net.mtu ?? 0,
            broadcast: !!net.broadcastEnabled,
            bridge: !!net.bridge,
            addresses: net.assignedAddresses ?? [],
            routes: net.routes ?? [],
            dns: net.dns ?? null,
            authURL: net.status === 'AUTHENTICATION_REQUIRED' ? net.authenticationURL ?? '' : '',
            allowManaged: !!net.allowManaged,
            allowGlobal: !!net.allowGlobal,
            allowDefault: !!net.allowDefault,
            allowDNS: !!net.allowDNS,
            hasDefaultRoute: (net.routes ?? []).some(r => isDefaultRoute(r.target)),
        }));
        const joinedIds = new Set(view.map(n => n.id));
        for (const [id, saved] of Object.entries(this._known)) {
            if (joinedIds.has(id))
                continue;
            view.push({
                id,
                name: saved.name || id,
                joined: false,
                status: 'DISCONNECTED',
                addresses: [],
                routes: [],
                allowManaged: !!saved.allowManaged,
                allowGlobal: !!saved.allowGlobal,
                allowDefault: !!saved.allowDefault,
                allowDNS: !!saved.allowDNS,
                hasDefaultRoute: false,
            });
        }
        view.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        this.networks = view;
    }

    getNetwork(id) {
        return this.networks.find(n => n.id === id) ?? null;
    }

    /** The joined network currently carrying the default route, if any. */
    get tunnelNetwork() {
        return this.networks.find(n => n.joined && n.allowDefault && n.hasDefaultRoute) ?? null;
    }

    // ---- actions ------------------------------------------------------

    _notify(title, body = null) {
        if (this._settings.get_boolean('show-notifications'))
            Main.notify(title, body);
    }

    async _act(description, fn) {
        try {
            await fn();
        } catch (e) {
            if (this._destroyed)
                return;
            console.warn(`ZeroTier Manager: ${description} failed: ${e.message}`);
            this._notify(`ZeroTier: ${description} failed`, e.message);
        }
        await this.refresh();
    }

    /** Join a new network or reconnect a remembered one with its saved options. */
    connectNetwork(id) {
        return this._act('connecting', async () => {
            const options = this._savedOptions(id);
            // Never resume a full tunnel implicitly while another one is active.
            if (options.allowDefault && this.tunnelNetwork)
                options.allowDefault = false;
            await this._client.setNetwork(id, options);
            if (!this._known[id])
                this._known[id] = {name: '', ...options};
            this._saveKnown();
        });
    }

    /** Leave the network but keep it remembered so it can be reconnected. */
    disconnectNetwork(id) {
        return this._act('disconnecting', async () => {
            const live = this._joined.find(n => n.id === id);
            if (live)
                this._remember(live);
            this._saveKnown();
            await this._client.leaveNetwork(id);
        });
    }

    forget(id) {
        return this._act('forgetting network', async () => {
            if (this._joined.some(n => n.id === id))
                await this._client.leaveNetwork(id);
            this._joined = this._joined.filter(n => n.id !== id);
            delete this._known[id];
            this._saveKnown();
        });
    }

    setOption(id, key, value) {
        if (key === 'allowDefault')
            return this.setFullTunnel(id, value);
        return this._act('changing network option', async () => {
            await this._client.setNetwork(id, {[key]: value});
        });
    }

    /** Route all traffic through one network (exclusive), or stop doing so. */
    setFullTunnel(id, enable) {
        return this._act('changing traffic routing', async () => {
            const net = this.getNetwork(id);
            if (!enable) {
                await this._client.setNetwork(id, {allowDefault: false});
                this._notify('ZeroTier full tunnel off', 'Traffic uses your normal connection again.');
                return;
            }
            for (const other of this.networks) {
                if (other.joined && other.allowDefault && other.id !== id)
                    await this._client.setNetwork(other.id, {allowDefault: false});
            }
            if (net?.joined)
                await this._ensureLooseReversePath(net.device);
            const options = net?.joined
                ? {allowDefault: true}
                : {...this._savedOptions(id), allowDefault: true};
            await this._client.setNetwork(id, options);
            this._settings.set_string('last-tunnel-network', id);
            this._notify('ZeroTier full tunnel on',
                `All traffic is routed through ${net?.name ?? id}.`);
        });
    }

    /** Toggle the full tunnel using the last used (or first eligible) network. */
    toggleFullTunnel() {
        const active = this.tunnelNetwork;
        if (active)
            return this.setFullTunnel(active.id, false);

        const eligible = this.networks.filter(n => n.joined && n.hasDefaultRoute);
        const last = this._settings.get_string('last-tunnel-network');
        const target = eligible.find(n => n.id === last) ?? eligible[0];
        if (!target) {
            this._notify('ZeroTier full tunnel unavailable',
                'No connected network offers a default route (0.0.0.0/0). Add one as a managed route in the network controller.');
            return Promise.resolve();
        }
        return this.setFullTunnel(target.id, true);
    }

    /**
     * Linux drops full-tunnel replies when strict reverse path filtering is on.
     * Switch it to loose mode (asks for authorization) only when needed.
     */
    async _ensureLooseReversePath(device) {
        const read = name => parseInt(readTextFile(`/proc/sys/net/ipv4/conf/${name}/rp_filter`) ?? '0', 10);
        const effective = Math.max(read('all'), device ? read(device) : 0);
        if (effective !== 1)
            return;
        const result = await run(['pkexec', 'sysctl', '-w', 'net.ipv4.conf.all.rp_filter=2']);
        if (!result.ok)
            this._notify('ZeroTier: reverse path filter is strict',
                'Full tunnel may not pass traffic until net.ipv4.conf.all.rp_filter is set to 2.');
    }

    /** Copy the service access token for this user (polkit prompt). */
    authorize() {
        return this._act('authorizing', async () => {
            await this._client.importToken();
        });
    }

    startService() {
        return this._act('starting the service', async () => {
            const result = await run(['systemctl', 'start', 'zerotier-one.service']);
            if (!result.ok)
                throw new Error(result.stderr.trim() || 'systemctl failed');
        });
    }
}
