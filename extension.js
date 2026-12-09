// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Indicator} from './lib/indicator.js';
import {Manager} from './lib/manager.js';
import {TunnelIndicator} from './lib/quickToggle.js';
import {Usage} from './lib/usage.js';

const SHORTCUT_KEY = 'toggle-full-tunnel';

export default class ZeroTierManagerExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._manager = new Manager(this._settings);
        this._usage = new Usage(this._manager);

        this._indicator = new Indicator(this, this._manager, this._usage);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._settings.connectObject('changed::show-quick-toggle',
            () => this._syncQuickToggle(), this);
        this._syncQuickToggle();

        Main.wm.addKeybinding(SHORTCUT_KEY, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._manager.toggleFullTunnel());

        this._manager.start();
        this._usage.start();
    }

    _syncQuickToggle() {
        const wanted = this._settings.get_boolean('show-quick-toggle');
        if (wanted && !this._quickToggle) {
            this._quickToggle = new TunnelIndicator(this, this._manager);
        } else if (!wanted && this._quickToggle) {
            this._quickToggle.destroy();
            this._quickToggle = null;
        }
    }

    disable() {
        Main.wm.removeKeybinding(SHORTCUT_KEY);
        this._settings.disconnectObject(this);

        this._quickToggle?.destroy();
        this._quickToggle = null;
        this._indicator?.destroy();
        this._indicator = null;

        this._usage?.destroy();
        this._usage = null;
        this._manager?.destroy();
        this._manager = null;
        this._settings = null;
    }
}
