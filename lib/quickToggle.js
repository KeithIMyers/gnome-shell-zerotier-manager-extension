// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

/** Quick Settings toggle: route all traffic over a ZeroTier network. */
const TunnelToggle = GObject.registerClass(
class TunnelToggle extends QuickSettings.QuickMenuToggle {
    _init(extension, manager, gicon) {
        super._init({title: 'ZT Tunnel', gicon, toggleMode: false});
        this._manager = manager;
        this._signature = null;

        this.menu.setHeader(gicon, 'ZeroTier', 'Route all traffic through…');
        this._items = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._items);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('ZeroTier Preferences', () => {
            Main.panel.closeQuickSettings();
            extension.openPreferences();
        });

        this.connect('clicked', () => manager.toggleFullTunnel());
        manager.connectObject('changed', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const manager = this._manager;
        const tunnel = manager.tunnelNetwork;
        const networks = manager.networks.filter(n => n.joined);

        this.checked = !!tunnel;
        this.subtitle = tunnel ? tunnel.name
            : manager.serviceState === 'ok' ? 'Off' : 'Unavailable';

        const signature = networks
            .map(n => `${n.id}:${n.name}:${n.hasDefaultRoute}:${n.allowDefault}`).join(',');
        if (signature === this._signature)
            return;
        this._signature = signature;

        this._items.removeAll();
        for (const net of networks) {
            const active = net.allowDefault && net.hasDefaultRoute;
            const label = net.hasDefaultRoute ? net.name : `${net.name} (no default route offered)`;
            const item = new PopupMenu.PopupMenuItem(label);
            item.setOrnament(active ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            item.setSensitive(net.hasDefaultRoute);
            item.connect('activate', () => manager.setFullTunnel(net.id, !active));
            this._items.addMenuItem(item);
        }
        if (networks.length === 0) {
            const empty = new PopupMenu.PopupMenuItem('No connected networks');
            empty.setSensitive(false);
            this._items.addMenuItem(empty);
        }
    }
});

export const TunnelIndicator = GObject.registerClass(
class TunnelIndicator extends QuickSettings.SystemIndicator {
    _init(extension, manager) {
        super._init();
        const gicon = Gio.icon_new_for_string(`${extension.path}/icons/zerotier-symbolic.svg`);
        this.quickSettingsItems.push(new TunnelToggle(extension, manager, gicon));
        Main.panel.statusArea.quickSettings.addExternalIndicator(this);
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});
