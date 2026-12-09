// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import GObject from 'gi://GObject';
import St from 'gi://St';

export const RX_COLOR = [0.38, 0.63, 0.92]; // blue
export const TX_COLOR = [1.0, 0.64, 0.28]; // orange
export const RX_HEX = '#62a0ea';
export const TX_HEX = '#ffa348';

/** Round up to a 1/2/5 × 10^n value so the scale reads cleanly. */
export function niceCeiling(value, minimum = 1000) {
    const v = Math.max(value, minimum);
    const magnitude = 10 ** Math.floor(Math.log10(v));
    for (const step of [1, 2, 5, 10]) {
        if (v <= step * magnitude)
            return step * magnitude;
    }
    return 10 * magnitude;
}

function setForeground(cr, widget, alpha) {
    const fg = widget.get_theme_node().get_foreground_color();
    cr.setSourceRGBA(fg.red / 255, fg.green / 255, fg.blue / 255, alpha);
}

/** Live download/upload rate area chart. */
export const RateGraph = GObject.registerClass(
class RateGraph extends St.DrawingArea {
    _init(capacity) {
        super._init({style_class: 'zt-graph', x_expand: true});
        this._capacity = capacity;
        this._rx = [];
        this._tx = [];
        this.scale = niceCeiling(0);
    }

    setData(rx, tx) {
        this._rx = rx;
        this._tx = tx;
        this.scale = niceCeiling(Math.max(0, ...rx, ...tx));
        this.queue_repaint();
    }

    _trace(cr, values, width, height, close) {
        const step = width / (this._capacity - 1);
        const start = width - (values.length - 1) * step;
        const y = v => height - 1 - (v / this.scale) * (height - 3);
        cr.moveTo(start, y(values[0]));
        for (let i = 1; i < values.length; i++)
            cr.lineTo(start + i * step, y(values[i]));
        if (close) {
            cr.lineTo(width, height);
            cr.lineTo(start, height);
            cr.closePath();
        }
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();

        cr.setLineWidth(1);
        setForeground(cr, this, 0.12);
        for (const fraction of [0, 0.5, 1]) {
            const y = Math.round((height - 1) * fraction) + 0.5;
            cr.moveTo(0, y);
            cr.lineTo(width, y);
        }
        cr.stroke();

        for (const [values, color] of [[this._rx, RX_COLOR], [this._tx, TX_COLOR]]) {
            if (values.length < 2)
                continue;
            this._trace(cr, values, width, height, true);
            cr.setSourceRGBA(...color, 0.25);
            cr.fill();
            this._trace(cr, values, width, height, false);
            cr.setSourceRGBA(...color, 1);
            cr.setLineWidth(1.5);
            cr.stroke();
        }
        cr.$dispose();
    }
});

/** Stacked per-day usage bars (download below, upload on top). */
export const DailyBars = GObject.registerClass(
class DailyBars extends St.DrawingArea {
    _init() {
        super._init({style_class: 'zt-bars', x_expand: true});
        this._days = [];
    }

    setData(days) {
        this._days = days;
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const count = this._days.length;

        setForeground(cr, this, 0.12);
        cr.rectangle(0, height - 1, width, 1);
        cr.fill();

        if (count > 0) {
            const peak = Math.max(1, ...this._days.map(d => d.rx + d.tx));
            const slot = width / count;
            const gap = Math.min(4, slot * 0.25);
            this._days.forEach((day, i) => {
                const x = i * slot + gap / 2;
                const barWidth = slot - gap;
                const rxHeight = (day.rx / peak) * (height - 2);
                const txHeight = (day.tx / peak) * (height - 2);
                const alpha = i === count - 1 ? 1 : 0.65;
                cr.setSourceRGBA(...RX_COLOR, alpha);
                cr.rectangle(x, height - 1 - rxHeight, barWidth, rxHeight);
                cr.fill();
                cr.setSourceRGBA(...TX_COLOR, alpha);
                cr.rectangle(x, height - 1 - rxHeight - txHeight, barWidth, txHeight);
                cr.fill();
            });
        }
        cr.$dispose();
    }
});
