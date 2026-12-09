// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {readTextFile} from './util.js';

export const SAMPLE_SECONDS = 2;
export const CAPACITY = 90; // 3 minutes of live history
const KEEP_DAYS = 30;
const SAVE_EVERY_SAMPLES = 30;
export const TOTAL = '*';

function dayKey(offsetDays = 0) {
    return GLib.DateTime.new_now_local().add_days(-offsetDays).format('%Y-%m-%d');
}

/**
 * Samples per-network interface counters, keeping a live rate history and
 * per-day totals (persisted across sessions). Emits 'updated' every sample.
 */
export class Usage extends EventEmitter {
    constructor(manager) {
        super();
        this._manager = manager;
        this._counters = new Map(); // id -> {rx, tx, time}
        this._history = new Map(); // id -> {rx: [], tx: []}
        this._daily = {}; // id -> {day: [rx, tx]}
        this._dirty = false;
        this._samples = 0;
        this._dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'zerotier-manager']);
        this._path = GLib.build_filenamev([this._dir, 'usage.json']);
        this._load();
    }

    start() {
        this._sample();
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, SAMPLE_SECONDS, () => {
            this._sample();
            return GLib.SOURCE_CONTINUE;
        });
    }

    destroy() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        this._save();
    }

    _load() {
        try {
            const data = JSON.parse(readTextFile(this._path) ?? '{}');
            if (data && typeof data === 'object')
                this._daily = data;
        } catch {
            this._daily = {};
        }
    }

    _save() {
        if (!this._dirty)
            return;
        const oldest = dayKey(KEEP_DAYS);
        for (const days of Object.values(this._daily)) {
            for (const day of Object.keys(days)) {
                if (day < oldest)
                    delete days[day];
            }
        }
        try {
            GLib.mkdir_with_parents(this._dir, 0o700);
            const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(this._daily)));
            Gio.File.new_for_path(this._path).replace_contents_bytes_async(bytes, null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null, (file, res) => {
                    try {
                        file.replace_contents_finish(res);
                    } catch (e) {
                        console.warn(`ZeroTier Manager: saving usage failed: ${e.message}`);
                    }
                });
            this._dirty = false;
        } catch (e) {
            console.warn(`ZeroTier Manager: saving usage failed: ${e.message}`);
        }
    }

    _push(id, rx, tx) {
        let series = this._history.get(id);
        if (!series) {
            series = {rx: [], tx: []};
            this._history.set(id, series);
        }
        series.rx.push(rx);
        series.tx.push(tx);
        if (series.rx.length > CAPACITY) {
            series.rx.shift();
            series.tx.shift();
        }
    }

    _sample() {
        const now = GLib.get_monotonic_time();
        const today = dayKey();
        const seen = new Set();
        let totalRx = 0, totalTx = 0;

        for (const net of this._manager.networks) {
            if (!net.joined || !net.device)
                continue;
            const base = `/sys/class/net/${net.device}/statistics`;
            const rx = parseInt(readTextFile(`${base}/rx_bytes`) ?? '', 10);
            const tx = parseInt(readTextFile(`${base}/tx_bytes`) ?? '', 10);
            if (!Number.isFinite(rx) || !Number.isFinite(tx))
                continue;
            seen.add(net.id);

            const prev = this._counters.get(net.id);
            this._counters.set(net.id, {rx, tx, time: now});
            if (!prev) {
                this._push(net.id, 0, 0);
                continue;
            }
            // Counters restart from zero when the interface is recreated.
            const dRx = rx >= prev.rx ? rx - prev.rx : rx;
            const dTx = tx >= prev.tx ? tx - prev.tx : tx;
            const seconds = Math.max((now - prev.time) / 1e6, 0.001);
            this._push(net.id, dRx / seconds, dTx / seconds);
            totalRx += dRx / seconds;
            totalTx += dTx / seconds;

            if (dRx || dTx) {
                const days = this._daily[net.id] ??= {};
                const entry = days[today] ??= [0, 0];
                entry[0] += dRx;
                entry[1] += dTx;
                this._dirty = true;
            }
        }

        for (const id of [...this._history.keys()]) {
            if (id === TOTAL || seen.has(id))
                continue;
            this._counters.delete(id);
            if (this._manager.getNetwork(id))
                this._push(id, 0, 0);
            else
                this._history.delete(id);
        }
        this._push(TOTAL, totalRx, totalTx);

        if (++this._samples % SAVE_EVERY_SAMPLES === 0)
            this._save();
        this.emit('updated');
    }

    /** Live rate history in bytes/s, oldest first. */
    series(id = TOTAL) {
        return this._history.get(id) ?? {rx: [], tx: []};
    }

    current(id = TOTAL) {
        const {rx, tx} = this.series(id);
        return {rx: rx.at(-1) ?? 0, tx: tx.at(-1) ?? 0};
    }

    /** Per-day totals for the last `days` days, oldest first. */
    daily(id = TOTAL, days = 14) {
        const sources = id === TOTAL ? Object.values(this._daily) : [this._daily[id] ?? {}];
        const result = [];
        for (let offset = days - 1; offset >= 0; offset--) {
            const day = dayKey(offset);
            let rx = 0, tx = 0;
            for (const source of sources) {
                rx += source[day]?.[0] ?? 0;
                tx += source[day]?.[1] ?? 0;
            }
            result.push({day, rx, tx});
        }
        return result;
    }

    forget(id) {
        delete this._daily[id];
        this._dirty = true;
    }
}
