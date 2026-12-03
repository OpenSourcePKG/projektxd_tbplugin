/**
 * The projektXD instance is identified by the directory of the configured URL,
 * not by its origin: other web applications (e.g. FindNow under
 * "https://host/findnow/") may run on the same host, and their tabs must not
 * get the projektXD bridge, favicon or auto-login.
 *
 *   "https://host"               → "https://host/"           (the whole host)
 *   "https://host/projektxd"     → "https://host/projektxd/"
 *   "https://host/a/projektxd/"  → "https://host/a/projektxd/"
 *   "https://host/x/index.html"  → "https://host/x/"
 */

/**
 * The instance directory of a URL, always with a trailing slash; null for an
 * empty or malformed URL.
 *
 * @param {string} url
 * @returns {string | null}
 */
export const instanceBase = (url: string): string | null => {
    let base: URL;

    try {
        base = new URL(url);
    } catch (_e) {
        // Expected for an empty or malformed URL: there is no instance.
        return null;
    }

    const lastSegment = base.pathname.split('/').pop() ?? '';

    if (lastSegment !== '' && !lastSegment.includes('.')) {
        base.pathname += '/';
    }

    base.search = '';
    base.hash = '';

    return new URL('./', base).href;
};

/**
 * Content-script match patterns for the instance directory only, e.g.
 * ["https://host/projektxd/*", "https://host/projektxd"].
 *
 * @param {string} url
 * @returns {string[]} empty for an empty or malformed URL
 */
export const instancePatterns = (url: string): string[] => {
    const base = instanceBase(url);

    if (!base) {
        return [];
    }

    const patterns = [`${base}*`];

    // The directory itself without its trailing slash ("https://host/projektxd").
    if (new URL(base).pathname !== '/') {
        patterns.push(base.slice(0, -1));
    }

    return patterns;
};

/**
 * Whether a tab URL belongs to the instance: inside its directory, or the
 * directory itself without the trailing slash.
 *
 * @param {string | undefined} tabUrl
 * @param {string | null | undefined} instanceUrl the configured URL
 * @returns {boolean}
 */
export const isOnInstance = (tabUrl: string | undefined, instanceUrl: string | null | undefined): boolean => {
    const base = instanceUrl ? instanceBase(instanceUrl) : null;

    if (!base || typeof tabUrl !== 'string') {
        return false;
    }

    const dir = base.slice(0, -1);

    return tabUrl.startsWith(base) || (tabUrl.startsWith(dir) && (/^([?#]|$)/u).test(tabUrl.slice(dir.length)));
};