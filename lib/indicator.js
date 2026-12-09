// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {DailyBars, RateGraph, RX_HEX, TX_HEX} from './graph.js';
import {CAPACITY, SAMPLE_SECONDS, TOTAL} from './usage.js';
import {formatBytes, formatRate, isNetworkId} from './util.js';

const STATUS_TEXT = {
    OK: 'Connected',
    DISCONNECTED: 'Disconnected',
    REQUESTING_CONFIGURATION: 'Requesting configuration…',
    ACCESS_DENIED: 'Access denied — authorize this node on the controller',
    NOT_FOUND: 'Network not found',
    PORT_ERROR: 'Network device error',
    CLIENT_TOO_OLD: 'Client too old',
    AUTHENTICATION_REQUIRED: 'Sign-in required',
};

function copyText(text) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}

function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        console.warn(`ZeroTier Manager: cannot open ${uri}: ${e.message}`);
    }
}

/** A switch item that toggles without closing the menu. */
const StickySwitchItem = GObject.registerClass(
class StickySwitchItem extends PopupMenu.PopupSwitchMenuItem {
    activate(_event) {
        if (this._switch.mapped)
            this.toggle();
    }
});

/** Live rate graph, legend and daily usage bars. */
const TrafficItem = GObject.registerClass(
class TrafficItem extends PopupMenu.PopupBaseMenuItem {
    _init(usage, id, showBars = true) {
        super._init({reactive: false, can_focus: false});
        this._usage = usage;
        this._id = id;

        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.add_child(box);

        const legend = new St.BoxLayout({x_expand: true});
        this._rx = new St.Label({style: `color: ${RX_HEX}; padding-right: 12px;`});
        this._tx = new St.Label({style: `color: ${TX_HEX};`, x_expand: true});
        this._scale = new St.Label({style_class: 'zt-dim'});
        legend.add_child(this._rx);
        legend.add_child(this._tx);
        legend.add_child(this._scale);
        box.add_child(legend);

        this._graph = new RateGraph(CAPACITY);
        box.add_child(this._graph);

        this._totals = new St.Label({style_class: 'zt-dim', style: 'margin-top: 6px;'});
        box.add_child(this._totals);
        this._bars = null;
        if (showBars) {
            this._bars = new DailyBars();
            box.add_child(this._bars);
        }

        this.update();
    }

    update() {
        const {rx, tx} = this._usage.series(this._id);
        const now = this._usage.current(this._id);
        this._graph.setData(rx, tx);
        this._rx.text = `↓ ${formatRate(now.rx)}`;
        this._tx.text = `↑ ${formatRate(now.tx)}`;
        const minutes = Math.round(CAPACITY * SAMPLE_SECONDS / 60);
        this._scale.text = `last ${minutes} min · scale ${formatRate(this._graph.scale)}`;

        const days = this._usage.daily(this._id);
        this._bars?.setData(days);
        const today = days.at(-1);
        const sum = days.reduce((total, d) => total + d.rx + d.tx, 0);
        this._totals.text =
            `Today ↓ ${formatBytes(today.rx)} ↑ ${formatBytes(today.tx)} · ` +
            `${days.length} days ${formatBytes(sum)}`;
    }
});

/** Everything shown for one network: connect switch plus a details submenu. */
class NetworkSection extends PopupMenu.PopupMenuSection {
    constructor(manager, usage, net) {
        super();
        this._manager = manager;
        this._usage = usage;
        this._id = net.id;
        this._updating = false;

        this._connected = new StickySwitchItem(net.name, net.joined);
        this._connected.connect('toggled', (_item, state) => {
            if (this._updating)
                return;
            if (state)
                manager.connectNetwork(this._id);
            else
                manager.disconnectNetwork(this._id);
        });
        this.addMenuItem(this._connected);

        this._details = new PopupMenu.PopupSubMenuMenuItem('');
        this._details.label.add_style_class_name('zt-dim');
        this.addMenuItem(this._details);
        const menu = this._details.menu;

        this._options = {};
        const addOption = (key, label) => {
            const item = new StickySwitchItem(label, false);
            item.connect('toggled', (_item, state) => {
                if (!this._updating)
                    manager.setOption(this._id, key, state);
            });
            menu.addMenuItem(item);
            this._options[key] = item;
        };
        addOption('allowDefault', 'Route all traffic');
        addOption('allowManaged', 'Allow managed addresses');
        addOption('allowGlobal', 'Allow global IPs');
        addOption('allowDNS', 'Allow DNS configuration');

        this._info = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._info.label.add_style_class_name('zt-info');
        menu.addMenuItem(this._info);

        this._traffic = null;
        if (net.joined) {
            this._traffic = new TrafficItem(usage, this._id, false);
            menu.addMenuItem(this._traffic);
        }

        this._auth = menu.addAction('Sign in to network…', () => {
            const url = manager.getNetwork(this._id)?.authURL;
            if (url)
                openUri(url);
        });
        menu.addAction('Copy network ID', () => copyText(this._id));
        this._copyAddress = menu.addAction('Copy address', () => {
            const address = manager.getNetwork(this._id)?.addresses[0];
            if (address)
                copyText(address.split('/')[0]);
        });
        menu.addAction('Forget network', () => {
            usage.forget(this._id);
            manager.forget(this._id);
        });

        this.update(net);
    }

    update(net) {
        this._updating = true;

        this._connected.label.text = net.name;
        this._connected.setToggleState(net.joined);

        const status = STATUS_TEXT[net.status] ?? net.status;
        const address = net.addresses[0] ? ` · ${net.addresses[0].split('/')[0]}` : '';
        const tunnel = net.joined && net.allowDefault && net.hasDefaultRoute ? ' · full tunnel' : '';
        this._details.label.text = `${status}${address}${tunnel}`;

        for (const [key, item] of Object.entries(this._options)) {
            item.visible = net.joined;
            item.setToggleState(net[key]);
        }
        // Routing everything needs the controller to offer a default route.
        const tunnelItem = this._options.allowDefault;
        tunnelItem.setStatus(net.joined && !net.hasDefaultRoute && !net.allowDefault
            ? 'not offered' : null);

        const lines = [`Network ID   ${net.id}`];
        if (net.joined) {
            lines.push(`Status   ${net.status}${net.type ? ` (${net.type})` : ''}`);
            if (net.device)
                lines.push(`Device   ${net.device}   MTU ${net.mtu}`);
            if (net.mac)
                lines.push(`MAC   ${net.mac}`);
            lines.push(`Broadcast ${net.broadcast ? 'on' : 'off'} · Bridging ${net.bridge ? 'on' : 'off'}`);
            lines.push(`Addresses   ${net.addresses.join(', ') || '—'}`);
            for (const route of net.routes)
                lines.push(`Route   ${route.target}${route.via ? ` via ${route.via}` : ''}`);
            if (net.dns?.servers?.length)
                lines.push(`DNS   ${net.dns.domain ?? ''} ${net.dns.servers.join(', ')}`);
        }
        this._info.label.text = lines.join('\n');

        this._auth.visible = !!net.authURL;
        this._copyAddress.visible = net.addresses.length > 0;

        this._updating = false;
    }

    updateTraffic() {
        this._traffic?.update();
    }
}

export const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension, manager, usage) {
        super._init(0.5, 'ZeroTier Manager');
        this._extension = extension;
        this._settings = extension.getSettings();
        this._manager = manager;
        this._usage = usage;
        this._sections = new Map();
        this._signature = null;

        const box = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
        this._icon = new St.Icon({
            gicon: Gio.icon_new_for_string(`${extension.path}/icons/zerotier-symbolic.svg`),
            style_class: 'system-status-icon',
        });
        this._rate = new St.Label({
            style_class: 'zt-panel-rate',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._icon);
        box.add_child(this._rate);
        this.add_child(box);

        this.menu.box.add_style_class_name('zt-menu');
        this._buildMenu();

        this._manager.connectObject('changed', () => this._sync(), this);
        this._usage.connectObject('updated', () => this._syncTraffic(), this);
        this._settings.connectObject('changed::show-panel-rate', () => this._syncTraffic(), this);
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open) {
                this._manager.refresh();
                this._syncTraffic();
            }
        });

        this._sync();
        this._syncTraffic();
    }

    _buildMenu() {
        // Node header with quick actions
        this._header = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const headerBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this._title = new St.Label({text: 'ZeroTier', style_class: 'zt-title'});
        this._subtitle = new St.Label({style_class: 'zt-dim'});
        headerBox.add_child(this._title);
        headerBox.add_child(this._subtitle);
        this._header.add_child(headerBox);

        const addButton = (iconName, tooltip, callback) => {
            const button = new St.Button({
                style_class: 'icon-button',
                child: new St.Icon({icon_name: iconName, icon_size: 16}),
                accessible_name: tooltip,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            button.connect('clicked', () => {
                this.menu.close();
                callback();
            });
            this._header.add_child(button);
            return button;
        };
        this._copyNode = addButton('edit-copy-symbolic', 'Copy node ID', () => {
            const address = this._manager.status?.address;
            if (address)
                copyText(address);
        });
        addButton('web-browser-symbolic', 'Open ZeroTier Central',
            () => openUri(this._settings.get_string('central-url')));
        addButton('preferences-system-symbolic', 'Preferences',
            () => this._extension.openPreferences());
        this.menu.addMenuItem(this._header);

        // Shown instead of the network list when the service is unavailable
        this._problem = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._problem.label.add_style_class_name('zt-error');
        this._problem.label.clutter_text.line_wrap = true;
        this.menu.addMenuItem(this._problem);
        this._fix = this.menu.addAction('', () => {
            if (this._manager.serviceState === 'unreachable')
                this._manager.startService();
            else
                this._manager.authorize();
        });

        this._body = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._body);

        this._body.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Traffic'));
        this._traffic = new TrafficItem(this._usage, TOTAL);
        this._body.addMenuItem(this._traffic);

        this._body.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Networks'));
        this._networks = new PopupMenu.PopupMenuSection();
        this._body.addMenuItem(this._networks);

        const join = new PopupMenu.PopupSubMenuMenuItem('Join network…');
        this._body.addMenuItem(join);
        const joinItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this._joinEntry = new St.Entry({
            hint_text: '16-digit network ID',
            style_class: 'zt-entry',
            can_focus: true,
            x_expand: true,
        });
        this._joinEntry.clutter_text.connect('activate', () => this._join());
        const joinButton = new St.Button({
            label: 'Join',
            style_class: 'button',
            can_focus: true,
            style: 'margin-left: 8px;',
        });
        joinButton.connect('clicked', () => this._join());
        joinItem.add_child(this._joinEntry);
        joinItem.add_child(joinButton);
        join.menu.addMenuItem(joinItem);
        join.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._joinEntry.grab_key_focus();
        });
    }

    _join() {
        const id = this._joinEntry.text.trim().toLowerCase();
        if (!isNetworkId(id)) {
            this._joinEntry.add_style_pseudo_class('error');
            return;
        }
        this._joinEntry.remove_style_pseudo_class('error');
        this._joinEntry.text = '';
        this._manager.connectNetwork(id);
    }

    _sync() {
        const manager = this._manager;
        const state = manager.serviceState;
        const ok = state === 'ok';
        const tunnel = manager.tunnelNetwork;
        const anyUp = manager.networks.some(n => n.joined && n.status === 'OK');

        this._icon.opacity = ok && anyUp ? 255 : 110;
        if (tunnel)
            this._icon.add_style_class_name('zt-tunnel-active');
        else
            this._icon.remove_style_class_name('zt-tunnel-active');

        if (ok) {
            const status = manager.status;
            const online = status.online ? 'Online' : 'Offline';
            const relay = status.tcpFallbackActive ? ' · TCP relay' : '';
            this._subtitle.text = `${online}${relay} · v${status.version} · Node ${status.address}` +
                (tunnel ? `\nAll traffic via ${tunnel.name}` : '');
        } else {
            this._subtitle.text = state === 'starting' ? 'Connecting to the service…' : 'Service unavailable';
        }
        this._copyNode.visible = ok;
        this._body.actor.visible = ok;

        const problems = {
            'no-token': ['This user cannot read the ZeroTier access token yet.', 'Grant access…'],
            'unauthorized': ['The saved ZeroTier access token was rejected.', 'Grant access again…'],
            'unreachable': ['The ZeroTier service is not responding.', 'Start ZeroTier service'],
        };
        const problem = problems[state];
        this._problem.visible = !!problem;
        this._fix.visible = !!problem;
        if (problem) {
            this._problem.label.text = problem[0];
            this._fix.label.text = problem[1];
        }

        const signature = manager.networks.map(n => `${n.id}:${n.joined}`).join(',');
        if (signature !== this._signature) {
            this._signature = signature;
            this._networks.removeAll();
            this._sections.clear();
            for (const net of manager.networks) {
                const section = new NetworkSection(manager, this._usage, net);
                this._sections.set(net.id, section);
                this._networks.addMenuItem(section);
            }
            if (manager.networks.length === 0) {
                const empty = new PopupMenu.PopupMenuItem('No networks yet — join one below',
                    {reactive: false, can_focus: false});
                empty.label.add_style_class_name('zt-dim');
                this._networks.addMenuItem(empty);
            }
        } else {
            for (const net of manager.networks)
                this._sections.get(net.id)?.update(net);
        }
    }

    _syncTraffic() {
        const showRate = this._settings.get_boolean('show-panel-rate') &&
            this._manager.serviceState === 'ok';
        this._rate.visible = showRate;
        if (showRate) {
            const now = this._usage.current(TOTAL);
            this._rate.text = `↓${formatRate(now.rx)} ↑${formatRate(now.tx)}`;
        }
        if (!this.menu.isOpen)
            return;
        this._traffic.update();
        for (const section of this._sections.values())
            section.updateTraffic();
    }
});
