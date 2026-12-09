// SPDX-FileCopyrightText: 2026 Keith I Myers <https://kmyers.me>
// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup';

import {readTextFile, run} from './util.js';

const ZT_HOME = '/var/lib/zerotier-one';
const SYSTEM_TOKEN = `${ZT_HOME}/authtoken.secret`;
const USER_TOKEN = GLib.build_filenamev([GLib.get_home_dir(), '.zeroTierOneAuthToken']);

export class ApiError extends Error {
    constructor(kind, message) {
        super(message);
        this.kind = kind; // 'unauthorized' | 'http'
    }
}

/** Minimal client for the local ZeroTier One service API. */
export class ZeroTierClient {
    constructor() {
        this._session = new Soup.Session({timeout: 5});
        this._cancellable = new Gio.Cancellable();
        this._token = null;
    }

    get hasToken() {
        return this._token !== null;
    }

    /** Load the API token from the user's copy, or the system one if readable. */
    loadToken() {
        this._token = GLib.getenv('ZT_MANAGER_TOKEN') ||
            readTextFile(USER_TOKEN) || readTextFile(SYSTEM_TOKEN) || null;
        return this.hasToken;
    }

    clearToken() {
        this._token = null;
    }

    /**
     * Copy the service token into the user's home directory (the location
     * zerotier-cli also reads), after a polkit prompt.
     */
    async importToken() {
        const result = await run(['pkexec', 'cat', SYSTEM_TOKEN]);
        const token = result.stdout.trim();
        if (!result.ok || !token)
            throw new Error(result.stderr.trim() || 'Authorization was cancelled');
        GLib.file_set_contents_full(USER_TOKEN, token,
            GLib.FileSetContentsFlags.CONSISTENT, 0o600);
        this._token = token;
    }

    get _port() {
        const port = parseInt(readTextFile(`${ZT_HOME}/zerotier-one.port`) ?? '', 10);
        return Number.isInteger(port) && port > 0 ? port : 9993;
    }

    _send(method, path, body) {
        return new Promise((resolve, reject) => {
            // ZT_MANAGER_API_URL / ZT_MANAGER_TOKEN point at a mock service for development.
            const base = GLib.getenv('ZT_MANAGER_API_URL') ?? `http://127.0.0.1:${this._port}`;
            const message = Soup.Message.new(method, `${base}${path}`);
            message.request_headers.append('X-ZT1-Auth', this._token ?? '');
            if (body !== undefined) {
                const payload = new TextEncoder().encode(JSON.stringify(body));
                message.set_request_body_from_bytes('application/json', new GLib.Bytes(payload));
            }
            this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT,
                this._cancellable, (session, res) => {
                    try {
                        const bytes = session.send_and_read_finish(res);
                        const status = message.get_status();
                        const data = bytes.get_data();
                        const text = data ? new TextDecoder().decode(data) : '';
                        if (status === 401 || status === 403)
                            reject(new ApiError('unauthorized', 'The ZeroTier service rejected the access token'));
                        else if (status < 200 || status >= 300)
                            reject(new ApiError('http', `ZeroTier service returned HTTP ${status}`));
                        else
                            resolve(text.trim() ? JSON.parse(text) : null);
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    status() {
        return this._send('GET', '/status');
    }

    networks() {
        return this._send('GET', '/network');
    }

    /** Join a network, or update the options of a joined one. */
    setNetwork(id, options = {}) {
        return this._send('POST', `/network/${id}`, options);
    }

    leaveNetwork(id) {
        return this._send('DELETE', `/network/${id}`);
    }

    destroy() {
        this._cancellable.cancel();
        this._session.abort();
    }
}
