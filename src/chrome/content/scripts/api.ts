import {ThunderbirdBrowser} from 'mozilla-webext-types';
import {
    BridgeResponse,
    EmailMetaMin,
    EmailPendingMsg,
    OpenMessageMsg,
    TakePendingEmailMsg,
    TakePendingEmailResponse
} from '../../inc/Types/bridge';

declare const browser: ThunderbirdBrowser;

/**
 * Bridge content script — injected (isolated world) only on the configured
 * projektXD origin. It exposes `window.projektxd_tb` to the page using the
 * Gecko helpers `exportFunction` / `cloneInto` / `window.wrappedJSObject`, so
 * the page can:
 *
 *  - `openMessage(emlBlob)` — open an EML read-only in Thunderbird.
 *  - `openCompose(emlBlob)` — deprecated alias for `openMessage`.
 *  - `registerOnEmail(cb)`  — receive emails the user picks in Thunderbird.
 *  - `unregisterOnEmail()`  — stop receiving.
 *
 * See `doc/browser-api.md` for the public contract.
 */

const API_VERSION = '1.1.0';

console.log('projektxd_tb: bridge content script loaded');

/** The page's Blob/Promise/Error constructors live on the unwrapped window. */
const pageWindow: any = window.wrappedJSObject;

/** Currently registered page callback (a page-compartment function), or null. */
let registeredCb: any = null;

/**
 * Delays before asking again while an email waits for the page to sign in,
 * growing so a page left signed out costs only a few requests. The last delay
 * repeats until the background drops the email (time-to-live).
 */
const RETRY_DELAYS_MS = [3000, 6000, 12000, 30000];

/** Timer of the next retry of {@link fetchPendingEmail}, or 0. */
let retryTimer: any = 0;


/**
 * Create a Promise that lives in the page compartment, driven by async `work`.
 * Resolving/rejecting a page-scope promise is required so the page can `await`
 * the result of an exported function.
 */
function pagePromise(work: () => Promise<void>): any {
    return new pageWindow.Promise(exportFunction((resolve: any, reject: any): void => {
        // Deliberate fire-and-forget: both outcomes settle the page promise.
        void work().then(
            (): void => resolve(),
            (err: any): void => reject(new pageWindow.Error(errorMessage(err)))
        );
    }, pageWindow));
}

function errorMessage(err: any): string {
    if (err && typeof err.message === 'string') {
        return err.message;
    }

    return String(err);
}

/**
 * Implementation of `window.projektxd_tb.openMessage(emlBlob)`.
 * Runs in the isolated world; `emlBlob` is an Xray wrapper of the page Blob.
 */
function openMessageImpl(emlBlob: Blob): any {
    return pagePromise(async(): Promise<void> => {
        const buffer = await emlBlob.arrayBuffer();

        const msg: OpenMessageMsg = {
            type: 'openMessage',
            eml: buffer,
            contentType: emlBlob.type || 'message/rfc822'
        };

        const resp = await browser.runtime.sendMessage(msg) as BridgeResponse | undefined;

        if (!resp || !resp.ok) {
            throw new Error(resp && resp.error ? resp.error : 'openMessage failed');
        }
    });
}

/** Whether the deprecation warning for `openCompose` has already been logged. */
let openComposeWarned = false;

/**
 * Deprecated alias of {@link openMessageImpl}. Kept until the projektXD page
 * migrates to `openMessage`; behaves identically (read-only preview).
 */
function openComposeImpl(emlBlob: Blob): any {
    if (!openComposeWarned) {
        openComposeWarned = true;
        console.warn('projektxd_tb: openCompose() is deprecated and now opens the email read-only — use openMessage() instead.');
    }

    return openMessageImpl(emlBlob);
}

/**
 * Implementation of `window.projektxd_tb.registerOnEmail(cb)`. Picks up an
 * email the user sent while the page was still loading or signed out.
 */
function registerOnEmailImpl(cb: any): void {
    registeredCb = cb;
    void fetchPendingEmail(0);
}

/**
 * Implementation of `window.projektxd_tb.unregisterOnEmail()`.
 */
function unregisterOnEmailImpl(): void {
    registeredCb = null;
}

/**
 * Ask the background for the pending email and hand it to the page callback.
 * The email waits in the background (not here), so it survives page reloads —
 * e.g. the reload after signing in (issue 11). The background hands it out only
 * once and only while this page is signed in to projektXD.
 *
 * @param {number} attempt number of retries so far (0 = triggered by an event)
 */
async function fetchPendingEmail(attempt: number): Promise<void> {
    if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = 0;
    }

    if (!registeredCb) {
        return;
    }

    let resp: TakePendingEmailResponse | undefined;

    try {
        const msg: TakePendingEmailMsg = {type: 'takePendingEmail'};
        resp = await browser.runtime.sendMessage(msg) as TakePendingEmailResponse | undefined;
    } catch (e) {
        console.error('projektxd_tb: fetching the pending email failed', e);
        return;
    }

    if (resp && resp.email) {
        deliver(resp.email.eml, resp.email.contentType, resp.email.meta);
    } else if (resp && resp.waiting) {
        // An email waits, but the page is not signed in yet. A sign-in inside
        // the page may not reload it, so ask again later (fallback only; a
        // reload re-registers and fetches at once). The background drops the
        // email after its time-to-live, which ends the retries.
        const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];

        retryTimer = setTimeout((): void => {
            void fetchPendingEmail(attempt + 1);
        }, delay);
    }
}

/**
 * Deliver an email to the page callback.
 */
function deliver(eml: ArrayBuffer, contentType: string, meta: EmailMetaMin): void {
    if (!registeredCb) {
        // Unregistered while the email was being fetched; it is gone from the
        // background already, so there is nothing to keep it for.
        console.warn('projektxd_tb: onEmail callback was removed, email dropped');
        return;
    }

    try {
        // Build page-compartment values so the page callback can use them freely.
        const pageBuffer = cloneInto(eml, pageWindow);
        const blob = new pageWindow.Blob(
            cloneInto([pageBuffer], pageWindow),
            cloneInto({type: contentType || 'message/rfc822'}, pageWindow)
        );
        const pageMeta = cloneInto(meta, pageWindow);

        registeredCb(blob, pageMeta);
    } catch (e) {
        console.error('projektxd_tb: onEmail callback threw', e);
    }
}

/**
 * The background announces a newly picked email: fetch it if the page listens.
 */
browser.runtime.onMessage.addListener((message: object): void => {
    const msg = message as Partial<EmailPendingMsg>;

    if (msg && msg.type === 'emailPending') {
        void fetchPendingEmail(0);
    }
});

/**
 * Build the `window.projektxd_tb` object in the page compartment and attach it.
 */
function installBridge(): void {
    const api: any = cloneInto({}, pageWindow);

    api.version = API_VERSION;
    exportFunction(openMessageImpl, api, {defineAs: 'openMessage'});
    exportFunction(openComposeImpl, api, {defineAs: 'openCompose'});
    exportFunction(registerOnEmailImpl, api, {defineAs: 'registerOnEmail'});
    exportFunction(unregisterOnEmailImpl, api, {defineAs: 'unregisterOnEmail'});

    pageWindow.projektxd_tb = api;
    console.log('projektxd_tb: bridge API v' + API_VERSION + ' installed');
}

installBridge();
