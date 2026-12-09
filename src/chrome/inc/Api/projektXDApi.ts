import {JoinUrl} from '../Utils/JoinUrl';
import {instanceBase} from '../Utils/Instance';

type ProjektXDApiInit = {
    data: {
        isLoggedIn: boolean;
    };
    success: boolean;
};

type ProjektXDApiLoginRequest = {
    user: {
        loginName: string;
        loginPassword: string;
    };
};

type ProjektXDApiLoginResponse = {
    success: boolean;
};

export class ProjektXDApi {

    /**
     * Upper bound for a backend request. Without it a server that never answers
     * would leave the caller — and everything waiting on it, such as the
     * pending-email hand-over — hanging forever.
     */
    private static readonly REQUEST_TIMEOUT_MS = 10000;

    private static readonly JSON_HEADERS: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
    };

    /**
     * Whether an endpoint is safe to send session cookies / credentials to.
     * Only `https:` is accepted — never http/ws/ftp — so no data ever travels
     * over an unencrypted channel, even if an insecure URL slipped into storage
     * (e.g. from an older build that still allowed http).
     *
     * @param {string} endpoint
     * @returns {boolean}
     */
    private static isSecureEndpoint(endpoint: string): boolean {
        try {
            return new URL(endpoint).protocol === 'https:';
        } catch (_e) {
            // Expected for a malformed endpoint: never treat it as secure.
            return false;
        }
    }

    /**
     * Build a backend endpoint from the configured instance URL. The endpoint
     * hangs off the instance directory, not the raw URL: a URL that names a
     * page (".../projekte/index.html") must not end up as
     * ".../index.html/backend/main/Init", which returns the HTML page.
     *
     * @param {string} url the configured instance URL
     * @param {string} path the backend path, e.g. "backend/main/Init"
     * @returns {string}
     */
    private static endpoint(url: string, path: string): string {
        return JoinUrl.joinUrl(instanceBase(url) ?? url, path);
    }

    public static async loadInit(url: string): Promise<boolean | null> {
        const endpoint = ProjektXDApi.endpoint(url, 'backend/main/Init');

        if (!ProjektXDApi.isSecureEndpoint(endpoint)) {
            console.error(`ProjektXDApi.loadInit: refusing an insecure (non-https) endpoint: ${endpoint}`);
            return null;
        }

        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                credentials: 'include',
                signal: AbortSignal.timeout(ProjektXDApi.REQUEST_TIMEOUT_MS),
                headers: ProjektXDApi.JSON_HEADERS,
                body: '{}'
            });

            if (!response.ok) {
                const snippet = await response.text().catch(() => '');
                console.error(
                    `ProjektXDApi.loadInit: HTTP ${response.status} ${response.statusText} for ${endpoint} — body: ${snippet.slice(0, 200)}`
                );
                return null;
            }

            const text = await response.text();
            let data: ProjektXDApiInit;

            try {
                data = JSON.parse(text) as ProjektXDApiInit;
            } catch (_e) {
                console.error(
                    `ProjektXDApi.loadInit: response was not JSON for ${endpoint} — body: ${text.slice(0, 200)}`
                );
                return null;
            }

            if (data && data.data) {
                console.log(`ProjektXDApi.loadInit: isLoggedIn=${data.data.isLoggedIn}`);
                return data.data.isLoggedIn;
            }

            console.error('ProjektXDApi.loadInit: unexpected payload', data);
        } catch (error) {
            console.error('ProjektXDApi.loadInit: fetch threw', error);
        }

        return null;
    }

    public static async login(url: string, username: string, password: string): Promise<boolean> {
        const endpoint = ProjektXDApi.endpoint(url, 'backend/main/Login');

        if (!ProjektXDApi.isSecureEndpoint(endpoint)) {
            console.error(`ProjektXDApi.login: refusing to send credentials over an insecure (non-https) endpoint: ${endpoint}`);
            return false;
        }

        try {
            const body: ProjektXDApiLoginRequest = {
                user: {
                    loginName: username,
                    loginPassword: password
                }
            };

            const response = await fetch(endpoint, {
                method: 'POST',
                credentials: 'include',
                signal: AbortSignal.timeout(ProjektXDApi.REQUEST_TIMEOUT_MS),
                headers: ProjektXDApi.JSON_HEADERS,
                body: JSON.stringify(body)
            });

            if (!response.ok) {
                const snippet = await response.text().catch(() => '');
                console.error(
                    `ProjektXDApi.login: HTTP ${response.status} ${response.statusText} for ${endpoint} — body: ${snippet.slice(0, 200)}`
                );
                return false;
            }

            const text = await response.text();
            let data: ProjektXDApiLoginResponse;

            try {
                data = JSON.parse(text) as ProjektXDApiLoginResponse;
            } catch (_e) {
                console.error(
                    `ProjektXDApi.login: response was not JSON for ${endpoint} — body: ${text.slice(0, 200)}`
                );
                return false;
            }

            console.log(`ProjektXDApi.login: success=${data?.success}`);
            return data?.success === true;
        } catch (error) {
            console.error('ProjektXDApi.login: fetch threw', error);
            return false;
        }
    }

}