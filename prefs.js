// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const AUTHOR = 'Keith I Myers';
const WEBSITE = 'https://kmyers.me';
const REPOSITORY = 'https://github.com/KeithIMyers/gnome-shell-zerotier-manager-extension';

export default class ZeroTierManagerPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);
        window.add(this._buildAboutPage(window));

        // Appearance
        const appearance = new Adw.PreferencesGroup({title: 'Appearance'});
        page.add(appearance);

        const addSwitch = (group, key, title, subtitle) => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };
        addSwitch(appearance, 'show-panel-rate', 'Show transfer rate in the panel',
            'Current ZeroTier download and upload rate next to the icon');
        addSwitch(appearance, 'show-quick-toggle', 'Quick Settings toggle',
            'One-click “route all traffic” toggle in the Quick Settings menu');
        addSwitch(appearance, 'show-notifications', 'Notifications',
            'Notify when traffic routing changes or an action fails');

        // Behaviour
        const behaviour = new Adw.PreferencesGroup({title: 'Behaviour'});
        page.add(behaviour);

        const interval = new Adw.SpinRow({
            title: 'Refresh interval',
            subtitle: 'Seconds between ZeroTier service status checks',
            adjustment: new Gtk.Adjustment({lower: 1, upper: 30, step_increment: 1}),
        });
        settings.bind('poll-interval', interval, 'value', Gio.SettingsBindFlags.DEFAULT);
        behaviour.add(interval);

        const shortcut = new Adw.EntryRow({
            title: 'Full-tunnel shortcut (e.g. &lt;Super&gt;&lt;Alt&gt;z, empty to disable)',
            show_apply_button: true,
            text: settings.get_strv('toggle-full-tunnel')[0] ?? '',
        });
        shortcut.connect('apply', () => {
            const text = shortcut.text.trim();
            const [valid] = text ? Gtk.accelerator_parse(text) : [true];
            if (valid) {
                shortcut.remove_css_class('error');
                settings.set_strv('toggle-full-tunnel', text ? [text] : []);
            } else {
                shortcut.add_css_class('error');
            }
        });
        behaviour.add(shortcut);

        const central = new Adw.EntryRow({title: 'ZeroTier Central URL', show_apply_button: true});
        settings.bind('central-url', central, 'text', Gio.SettingsBindFlags.DEFAULT);
        behaviour.add(central);
    }

    _buildAboutPage(window) {
        const meta = this.metadata;
        const page = new Adw.PreferencesPage({
            title: 'About',
            icon_name: 'help-about-symbolic',
        });

        const about = new Adw.PreferencesGroup({
            title: meta.name,
            description: meta.description,
        });
        page.add(about);
        about.add(new Adw.ActionRow({
            title: 'Version',
            subtitle: `${meta['version-name'] ?? ''}${meta.version ? ` (build ${meta.version})` : ''}`.trim() || 'development',
        }));
        about.add(new Adw.ActionRow({title: 'Author', subtitle: AUTHOR}));
        about.add(new Adw.ActionRow({title: 'Licence', subtitle: 'GNU General Public License v3.0 or later'}));

        const links = new Adw.PreferencesGroup({title: 'Links'});
        page.add(links);
        const addLink = (title, uri) => {
            const row = new Adw.ActionRow({title, subtitle: uri, activatable: true});
            row.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
            row.connect('activated', () => new Gtk.UriLauncher({uri}).launch(window, null, null));
            links.add(row);
        };
        addLink('Website', WEBSITE);
        addLink('Source code', meta.url ?? REPOSITORY);
        addLink('Report an issue', `${meta.url ?? REPOSITORY}/issues`);

        return page;
    }
}
