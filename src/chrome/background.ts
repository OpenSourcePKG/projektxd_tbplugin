import {Settings} from './inc/Settings';
import {Debug} from './inc/Utils/Debug';
import {ThunderbirdBrowser} from 'mozilla-webext-types';
import {ProjektXDOptions} from './inc/Types/projektXDOptions';
import {ProjektXDApi} from './inc/Api/projektXDApi';
import {DisplayEml} from './inc/Mail/DisplayEml';
import {DisplayedEmail} from './inc/Mail/DisplayedEmail';
import {BridgeResponse, OnEmailMsg, OpenMessageMsg} from './inc/Types/bridge';
import {ConfigChangedMsg} from './inc/Types/configChanged';
import {instanceBase, instancePatterns, isOnInstance} from './inc/Utils/Instance';

declare const browser: ThunderbirdBrowser;

/** Id of the dynamically registered bridge content script. */
const BRIDGE_SCRIPT_ID = 'projektxd-bridge';

/** Id of the dynamically registered favicon content script. */
const FAVICON_SCRIPT_ID = 'projektxd-favicon';

/** Stable name of the projektXD entry in Thunderbird's spaces toolbar. */
const SPACE_NAME = 'projektxd';

/**
 * Cached instance URL / autologin flag, kept in sync with the stored options.
 * Tabs are matched against the instance directory of this URL (see
 * `inc/Utils/Instance.ts`), not its origin: other web applications such as
 * FindNow may run on the same host.
 */
let cfgUrl: string | null = null;
let cfgAutologin = false;

/** Full URL of the bundled options page (used for the "not configured" hint). */
let optionsPageUrl: string | null = null;

/** Tabs whose projektXD session we already tried to auto-login this visit. */
const loggedInTabs = new Set<number>();

function originFromUrl(url: string): string | null {
    try {
        return new URL(url).origin;
    } catch (_e) {
        // Expected for an empty or malformed URL: there is no origin.
        return null;
    }
}

function errorMessage(err: any): string {
    if (err && typeof err.message === 'string') {
        return err.message;
    }

    return String(err);
}

/**
 * Find the first open tab that shows the given projektXD instance.
 *
 * @param {string} url the configured instance URL
 * @returns {Promise<number | null>} tab id or null if none is open
 */
async function findInstanceTab(url: string): Promise<number | null> {
    const queryTabs = await browser.tabs.query({});

    for (const tab of queryTabs) {
        if (isOnInstance(tab.url, url) && tab.id) {
            return tab.id;
        }
    }

    return null;
}

/**
 * Resolve once the tab is fully loaded and shows the configured instance. Works
 * both for freshly opened tabs (waits for the "complete" event) and for tabs
 * that are already loaded — e.g. restored on Thunderbird startup, where no
 * navigation event fires anymore.
 *
 * On freshly created tabs "complete" would otherwise already fire for the
 * initial about:blank page, where the extension has no access even with
 * <all_urls> — hence the extra instance check.
 *
 * @param {number} tid
 * @param {string} url the configured instance URL
 * @returns {Promise<void>}
 */
function whenTabReady(tid: number, url: string): Promise<void> {
    return new Promise((resolve: () => void): void => {
        const onUpdated = (updatedId: number, info: any, tab: any): void => {
            if (updatedId !== tid) {
                return;
            }
            if (info.status !== 'complete') {
                return;
            }
            if (!tab || !isOnInstance(tab.url, url)) {
                return;
            }
            browser.tabs.onUpdated.removeListener(onUpdated);
            resolve();
        };

        browser.tabs.onUpdated.addListener(onUpdated);

        browser.tabs.get(tid).then((current: any): void => {
            if (current.status === 'complete' && isOnInstance(current.url, url)) {
                browser.tabs.onUpdated.removeListener(onUpdated);
                resolve();
            }
        }).catch((e: any): void => {
            console.error('projektXD: tabs.get failed:', e);
        });
    });
}

/**
 * Inject the content login script into the tab and hand it the credentials.
 * The content script decides on its own whether a login is actually needed.
 *
 * @param {number} tid
 * @param {ProjektXDOptions} options
 */
async function injectAndLogin(tid: number, options: ProjektXDOptions): Promise<void> {
    try {
        const tab = await browser.tabs.get(tid);
        const all = await browser.permissions.getAll();
        console.log('projektXD: about to inject — tab.url=', tab.url, 'granted=', JSON.stringify(all));

        // @ts-ignore — MV3-API, in mozilla-webext-types nicht typisiert
        await browser.scripting.executeScript({
            target: {tabId: tid},
            files: ['chrome/content/scripts/login.js']
        });
        await browser.tabs.sendMessage(tid, options);
    } catch (e) {
        console.error('projektXD: auto-login injection failed:', e);
        console.error('projektXD: hint — open the options page and click "Aktivieren" to grant host access.');
    }
}

/**
 * Trigger the auto-login as soon as the tab is fully loaded and shows the
 * configured instance.
 *
 * @param {number} tid
 * @param {ProjektXDOptions} options
 */
function loginWhenReady(tid: number, options: ProjektXDOptions): void {
    void whenTabReady(tid, options.url).then((): Promise<void> => injectAndLogin(tid, options));
}

/**
 * Ensure a projektXD tab is open, active and loaded. Reuses an existing tab or
 * opens a new one.
 *
 * @param {ProjektXDOptions} options
 * @returns {Promise<number | null>} the ready tab id, or null on failure
 */
async function ensureProjektXDTab(options: ProjektXDOptions): Promise<number | null> {
    let tabId = await findInstanceTab(options.url);

    if (tabId !== null) {
        await browser.tabs.update(tabId, {active: true});
    } else {
        const created = await browser.tabs.create({active: true, url: options.url});

        if (!created || !created.id) {
            return null;
        }

        tabId = created.id;
    }

    await whenTabReady(tabId, options.url);

    return tabId;
}

/**
 * Ensure the user is logged in to projektXD. Uses the same init-check /
 * auto-login as the content login flow, but from the background context.
 *
 * @param {ProjektXDOptions} options
 * @returns {Promise<boolean>} whether the session is logged in afterwards
 */
async function ensureLoggedIn(options: ProjektXDOptions): Promise<boolean> {
    const isLoggedIn = await ProjektXDApi.loadInit(options.url);

    if (isLoggedIn === true) {
        return true;
    }

    if (options.autologin && options.username) {
        return ProjektXDApi.login(options.url, options.username, options.password);
    }

    return false;
}

/**
 * Show a basic notification, using localized title/body message keys.
 */
async function notify(titleKey: string, bodyKey: string): Promise<void> {
    try {
        // @ts-ignore — runtime.getURL not typed in mozilla-webext-types
        const iconUrl: string = browser.runtime.getURL('chrome/content/images/projektxd.png');

        await browser.notifications.create('projektxd-notice', {
            type: 'basic',
            title: browser.i18n.getMessage(titleKey),
            message: browser.i18n.getMessage(bodyKey),
            iconUrl
        });
    } catch (e) {
        console.error('projektXD: notify failed:', e);
    }
}

/**
 * (Re-)register the projektXD content scripts for the configured instance
 * directory only — not the whole origin, other web applications such as
 * FindNow may run on the same host: the bridge (`api.js`, which limits `window.projektxd_tb` to projektXD)
 * and the favicon injector (`favicon.js`, which puts the add-on icon on the
 * instance tab).
 *
 * @param {string} url the configured instance URL
 */
async function registerBridge(url: string): Promise<void> {
    const matches = instancePatterns(url);

    try {
        // @ts-ignore — scripting.unregisterContentScripts not fully typed
        await browser.scripting.unregisterContentScripts({ids: [BRIDGE_SCRIPT_ID, FAVICON_SCRIPT_ID]});
    } catch (_e) {
        // not registered yet — ignore
    }

    try {
        // @ts-ignore — scripting.registerContentScripts not fully typed
        await browser.scripting.registerContentScripts([
            {
                id: BRIDGE_SCRIPT_ID,
                js: ['chrome/content/scripts/api.js'],
                matches,
                runAt: 'document_start',
                persistAcrossSessions: false
            },
            {
                id: FAVICON_SCRIPT_ID,
                js: ['chrome/content/scripts/favicon.js'],
                matches,
                runAt: 'document_start',
                persistAcrossSessions: false
            }
        ]);

        if (Debug.is()) {
            console.log('projektXD::background: content scripts registered for', matches);
        }
    } catch (e) {
        console.error('projektXD: registerBridge failed:', e);
    }
}

/**
 * Inject the favicon script into already-open projektXD tabs, so the icon
 * appears immediately — without reloading the tab (which would lose the user's
 * place). Needed after startup (restored tabs) and after (re-)registration,
 * since dynamically registered content scripts only apply to future loads.
 */
async function injectFaviconIntoOpenTabs(): Promise<void> {
    if (!cfgUrl) {
        return;
    }

    let tabs: any[];

    try {
        tabs = await browser.tabs.query({});
    } catch (e) {
        console.error('projektXD: tabs.query failed:', e);
        return;
    }

    for (const tab of tabs) {
        if (!tab || typeof tab.id !== 'number' || !isOnInstance(tab.url, cfgUrl)) {
            continue;
        }

        try {
            // @ts-ignore — scripting.executeScript not typed in mozilla-webext-types
            await browser.scripting.executeScript({
                target: {tabId: tab.id},
                files: ['chrome/content/scripts/favicon.js']
            });
        } catch (e) {
            console.error('projektXD: favicon injection failed for tab', tab.id, e);
        }
    }
}

/**
 * Read the current options and (re-)register the bridge for their instance.
 */
async function refreshBridge(): Promise<void> {
    const options = await new Settings().get();

    if (!options.url || !originFromUrl(options.url)) {
        return;
    }

    await registerBridge(options.url);
}

/**
 * Re-read the stored options into the instance URL/autologin cache used by the
 * tab-update auto-login listener.
 *
 * @returns {Promise<ProjektXDOptions>} the freshly read options
 */
async function reloadConfig(): Promise<ProjektXDOptions> {
    const options = await new Settings().get();

    cfgUrl = options.url && originFromUrl(options.url) ? options.url : null;
    cfgAutologin = Boolean(options.autologin);

    return options;
}

/**
 * Create — or update — the projektXD entry in Thunderbird's spaces toolbar
 * (the vertical app bar on the left, next to Mail/Contacts/Calendar).
 *
 * The button points at a FIXED in-extension launcher page (`launcher.html`),
 * which decides at click time whether to open the configured projektXD instance
 * or the settings page (see `launcher.ts`). The space URL deliberately never
 * changes after creation: a space owns a single tab and `spaces.update(url)`
 * navigates that tab, so switching the URL to the instance on every stored edit
 * would redirect the very options tab the user is still configuring — the
 * long-standing "settings page jumps to projektXD" bug. Routing in the launcher
 * instead keeps the space URL constant, so routine updates touch only the
 * button title/icon and never move the user's tab.
 *
 * @param {{updateUrl?: boolean}} [opts] When `updateUrl` is true the launcher
 *   URL is (re-)applied to an existing space. This is only needed once, on
 *   install/update, to migrate spaces created by older versions (which pointed
 *   straight at the options/instance URL) onto the launcher. Left false for
 *   routine updates so the open space tab is never navigated.
 */
async function ensureSpace({updateUrl = false}: {updateUrl?: boolean} = {}): Promise<void> {
    // @ts-ignore — runtime.getURL not typed in mozilla-webext-types
    const launcherUrl: string = browser.runtime.getURL('chrome/content/ui/launcher.html');

    const buttonProperties = {
        title: browser.i18n.getMessage('extensionName'),
        defaultIcons: 'chrome/content/images/projektXD-symbolic.svg'
    };

    try {
        const existing = await browser.spaces.query({name: SPACE_NAME});

        if (existing && existing.length > 0) {
            /*
             * spaces.update takes the numeric space ID (not the name). Without
             * updateUrl only the button properties are passed, keeping the
             * existing (launcher) URL — see the JSDoc: supplying a URL here
             * would navigate the space's open tab.
             */
            const spaceId = (existing[0] as {id: number;}).id;
            const spaces = browser.spaces as unknown as {
                update(id: number, tabProperties: string | object, button?: object): Promise<unknown>;
            };

            if (updateUrl) {
                await spaces.update(spaceId, launcherUrl, buttonProperties);
            } else {
                await spaces.update(spaceId, buttonProperties);
            }
        } else {
            await browser.spaces.create(SPACE_NAME, launcherUrl, buttonProperties);
        }
    } catch (e) {
        console.error('projektXD: ensureSpace failed:', e);
    }
}

/**
 * Auto-login hook: whenever a tab finishes loading the configured projektXD
 * instance, inject the login script once per visit. This replaces the former
 * toolbar-click trigger, since spaces-toolbar buttons expose no onClicked
 * event — opening the space loads the tab, which we pick up here.
 *
 * @param {number} tabId
 * @param {any} changeInfo
 * @param {any} tab
 */
async function onTabUpdated(tabId: number, changeInfo: any, tab: any): Promise<void> {
    if (changeInfo.status !== 'complete') {
        return;
    }

    if (!tab || !isOnInstance(tab.url, cfgUrl)) {
        // Left the projektXD instance — allow a fresh auto-login on the next visit.
        loggedInTabs.delete(tabId);
        return;
    }

    if (!cfgAutologin || loggedInTabs.has(tabId)) {
        return;
    }

    loggedInTabs.add(tabId);

    const options = await new Settings().get();
    await injectAndLogin(tabId, options);
}

/**
 * Re-auth hook: when the user activates (clicks the space / switches to) an
 * already-loaded projektXD tab, re-check the session from the background and
 * silently log in again if it has expired — then reload so the page picks up
 * the fresh session. Uses the background fetch API (credentials: 'include'),
 * so it does not accumulate content scripts across repeated activations.
 *
 * @param {number} tabId
 */
async function reauthActiveTab(tabId: number): Promise<void> {
    if (!cfgAutologin || !cfgUrl) {
        return;
    }

    let tab: any;

    try {
        tab = await browser.tabs.get(tabId);
    } catch (_e) {
        // Expected when the tab was closed in the meantime: nothing to re-auth.
        return;
    }

    if (!tab || tab.status !== 'complete' || !isOnInstance(tab.url, cfgUrl)) {
        return;
    }

    const options = await new Settings().get();

    if (!options.url || !options.autologin || !options.username) {
        return;
    }

    const isLoggedIn = await ProjektXDApi.loadInit(options.url);

    if (isLoggedIn !== false) {
        // true = still logged in, null = check failed — nothing to do.
        return;
    }

    const success = await ProjektXDApi.login(options.url, options.username, options.password);

    if (success) {
        try {
            await browser.tabs.reload(tabId);
        } catch (e) {
            console.error('projektXD: reload after re-auth failed:', e);
        }
    }
}

/**
 * When the spaces button is used while no instance URL is configured, it opens
 * the options page instead. Show a notification there that points the user to
 * the settings, so it is obvious what to do next.
 *
 * @param {any} tab the tab that just finished loading
 */
async function maybeNotifyUnconfigured(tab: any): Promise<void> {
    if (cfgUrl || !optionsPageUrl) {
        // URL already configured (or options URL unknown) — no hint needed.
        return;
    }

    if (!tab || typeof tab.url !== 'string' || !tab.url.startsWith(optionsPageUrl)) {
        return;
    }

    await notify('notifyNoUrlTitle', 'notifyNoUrlBody');
}

/**
 * Handle an `openMessage` (or deprecated `openCompose`) request coming from the
 * bridge content script: open the EML read-only, as if opened from disk.
 *
 * @param {OpenMessageMsg} msg
 * @returns {Promise<BridgeResponse>}
 */
async function handleOpenMessage(msg: OpenMessageMsg): Promise<BridgeResponse> {
    try {
        await DisplayEml.openFromEml(msg.eml, msg.contentType);
        return {ok: true};
    } catch (e) {
        console.error('projektXD: openMessage failed:', e);
        return {ok: false, error: errorMessage(e)};
    }
}

/**
 * Handle a click on the "projektXD" button in an opened email: read the mail,
 * make sure the projektXD tab is open and logged in, then deliver the EML to
 * the page's registered onEmail callback.
 *
 * @param {any} tab the message-display tab from messageDisplayAction.onClicked
 */
async function handleTicketFromEmail(tab: any): Promise<void> {
    if (!tab || typeof tab.id !== 'number') {
        return;
    }

    const options = await new Settings().get();

    if (!options.url) {
        await notify('notifyNoUrlTitle', 'notifyNoUrlBody');
        return;
    }

    if (!originFromUrl(options.url)) {
        await notify('notifyNoUrlTitle', 'notifyNoUrlBody');
        return;
    }

    // Explicit opt-in required (ATN policy): without the user's consent on the
    // options page the displayed email is neither read nor sent anywhere.
    if (options.emailTransfer !== true) {
        await notify('notifyEmailTransferDisabledTitle', 'notifyEmailTransferDisabledBody');

        try {
            // @ts-ignore — runtime.openOptionsPage not typed in mozilla-webext-types
            await browser.runtime.openOptionsPage();
        } catch (e) {
            console.error('projektXD: could not open options page:', e);
        }

        return;
    }

    let email;

    try {
        email = await DisplayedEmail.fromTab(tab.id);
    } catch (e) {
        console.error('projektXD: could not read displayed email:', e);
        return;
    }

    if (!email) {
        console.warn('projektXD: no message displayed in tab', tab.id);
        return;
    }

    const tabId = await ensureProjektXDTab(options);

    if (tabId === null) {
        console.error('projektXD: could not open projektXD tab');
        return;
    }

    const loggedIn = await ensureLoggedIn(options);

    if (!loggedIn) {
        // Do not hand the email to a signed-out page: projektXD would open a
        // "New ticket" dialog that cannot be saved, while the notice asks the
        // user to sign in and try again.
        await notify('notifyLoginRequiredTitle', 'notifyLoginRequiredBody');
        return;
    }

    const message: OnEmailMsg = {
        type: 'onEmail',
        eml: email.eml,
        contentType: email.contentType,
        meta: email.meta
    };

    try {
        await browser.tabs.sendMessage(tabId, message);
    } catch (e) {
        console.error('projektXD: delivering onEmail failed:', e);
    }
}

/**
 * After the options changed, bring already-open tabs in line with the new
 * configuration without requiring a Thunderbird restart:
 *
 *  - Tabs already on the (new) projektXD instance are reloaded, so the freshly
 *    (re-)registered bridge content script runs there. This is what makes the
 *    tab favicon and the page API appear immediately instead of only after a
 *    restart.
 *  - When the URL (instance directory) changed, tabs still sitting on the
 *    *previous* projektXD instance are navigated to the new URL. A spaces button switches to
 *    its existing owned tab instead of re-running the launcher, so without this
 *    a projektXD tab left open on the old URL would keep showing it until the
 *    tab is closed or Thunderbird is restarted (issue #6).
 *
 * The spaces button itself is not touched here: it points at the fixed launcher
 * page (see `ensureSpace` / `launcher.ts`), which already reads the current URL
 * on every fresh open.
 *
 * @param {ProjektXDOptions} options
 * @param {string | null} prevUrl the URL configured before this change
 */
async function reconcileTabsAfterConfig(options: ProjektXDOptions, prevUrl: string | null): Promise<void> {
    if (!options.url || !cfgUrl) {
        return;
    }

    // Only a *different* previous instance has tabs that need to be moved.
    const staleUrl = prevUrl && instanceBase(prevUrl) !== instanceBase(cfgUrl) ? prevUrl : null;

    let tabs: any[];

    try {
        tabs = await browser.tabs.query({});
    } catch (e) {
        console.error('projektXD: tabs.query failed:', e);
        return;
    }

    for (const tab of tabs) {
        await reconcileTab(tab, options.url, staleUrl);
    }
}

/**
 * Bring a single tab in line with the current configuration (see
 * `reconcileTabsAfterConfig`): reload it when it is on the configured instance,
 * or move it to the new URL when it is still on the previous instance.
 *
 * @param {any} tab
 * @param {string} url the configured instance URL
 * @param {string | null} staleUrl the previous instance URL, if it changed
 */
async function reconcileTab(tab: any, url: string, staleUrl: string | null): Promise<void> {
    if (!tab || typeof tab.id !== 'number' || typeof tab.url !== 'string') {
        return;
    }

    try {
        if (isOnInstance(tab.url, url)) {
            await browser.tabs.reload(tab.id);
        } else if (staleUrl && isOnInstance(tab.url, staleUrl)) {
            await browser.tabs.update(tab.id, {url});
        }
    } catch (e) {
        console.error(`projektXD: reconciling tab ${tab.id} after config change failed:`, e);
    }
}

/**
 * Handle a change to the stored options. Ordered so the bridge is registered
 * for the (possibly new) instance *before* any tab is (re)loaded — otherwise the
 * content script would not apply to those loads.
 *
 * @param {string | null} prevUrl the URL configured before this change,
 *   sent by the options page (`configChanged`). It must come from there rather
 *   than from the in-memory `cfgUrl` cache: the MV3 background is a
 *   non-persistent event page, so that cache may have been reset to its initial
 *   value (or already re-read as the new config) by the time this runs.
 */
async function applyConfigChange(prevUrl: string | null): Promise<void> {
    const options = await reloadConfig();
    await refreshBridge();
    await ensureSpace();
    await reconcileTabsAfterConfig(options, prevUrl);
}

if (typeof browser === 'undefined') {
    console.error('projektXD::background: browser object is not defined!');
} else {
    if (Debug.is()) {
        console.log('projektXD::background: init');
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Spaces-Toolbar (linke App-Leiste): projektXD-Eintrag anlegen/aktualisieren.
    // Der Button hat kein onClicked — Thunderbird öffnet beim Klick den Tab mit
    // der konfigurierten URL; der Auto-Login läuft dann über tabs.onUpdated.

    // @ts-ignore — runtime.getURL not typed in mozilla-webext-types
    optionsPageUrl = browser.runtime.getURL('chrome/content/ui/options.html');

    void reloadConfig().then(async(): Promise<void> => {
        await ensureSpace();
        await injectFaviconIntoOpenTabs();
    });

    // -----------------------------------------------------------------------------------------------------------------
    // Tab lädt projektXD → Auto-Login (Ersatz für den früheren Toolbar-Klick).
    // Lädt der Button mangels URL die Optionsseite, wird dort ein Hinweis gezeigt.

    browser.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any): void => {
        void onTabUpdated(tabId, changeInfo, tab);

        if (changeInfo.status === 'complete') {
            void maybeNotifyUnconfigured(tab);
        }
    });

    // Space-Klick / Tab-Wechsel auf einen bereits offenen projektXD-Tab →
    // Session erneut prüfen und ggf. wieder einloggen ("jeder Klick = Login-Check").
    // @ts-ignore — tabs.onActivated shape not fully typed in mozilla-webext-types
    browser.tabs.onActivated.addListener((info: any): void => {
        void reauthActiveTab(info.tabId);
    });

    // @ts-ignore — tabs.onRemoved not typed in mozilla-webext-types
    browser.tabs.onRemoved.addListener((tabId: number): void => {
        loggedInTabs.delete(tabId);
    });

    // -----------------------------------------------------------------------------------------------------------------
    // Thunderbird-Start: ist der projektXD-Tab bereits offen (Session-Restore),
    // feuert kein Klick — daher hier den Auto-Login für den bestehenden Tab anstoßen.
    // Außerdem die Bridge-Registrierung erneuern (überlebt keinen Neustart).

    // @ts-ignore
    browser.runtime.onStartup.addListener(async(): Promise<void> => {
        void refreshBridge();

        const options = await reloadConfig();
        // Startup is a safe moment to (re-)apply the launcher URL, so spaces
        // created by older versions get migrated even when onInstalled did not
        // fire (e.g. a same-version redeploy). Unlike the top-level init, this
        // runs only on an actual Thunderbird start, never on event-page respawn.
        void ensureSpace({updateUrl: true});

        // Restored projektXD tabs loaded before the content scripts were
        // registered — inject the favicon into them now (no reload).
        void injectFaviconIntoOpenTabs();

        if (!options.autologin || !options.url) {
            return;
        }

        if (!originFromUrl(options.url)) {
            return;
        }

        const existingTabId = await findInstanceTab(options.url);

        if (existingTabId === null) {
            if (Debug.is()) {
                console.log('projektXD::background: onStartup — no open projektXD tab, nothing to do');
            }
            return;
        }

        // Restored tabs are already "complete", so tabs.onUpdated won't fire —
        // trigger the login here and mark the tab as handled for this visit.
        loggedInTabs.add(existingTabId);
        loginWhenReady(existingTabId, options);
    });

    // -----------------------------------------------------------------------------------------------------------------
    // Install/Update: Bridge registrieren.

    // @ts-ignore
    browser.runtime.onInstalled.addListener((): void => {
        void refreshBridge();
        void reloadConfig().then(async(): Promise<void> => {
            // On install/update, migrate spaces created by older versions (which
            // pointed straight at the options/instance URL) onto the launcher.
            await ensureSpace({updateUrl: true});
            await injectFaviconIntoOpenTabs();
        });
    });

    // -----------------------------------------------------------------------------------------------------------------
    // Messages:
    //  - configChanged from the options page (options saved): re-register the
    //    bridge, update the space and bring open tabs in line. Replaces a
    //    storage.onChanged listener, see `inc/Types/configChanged.ts`.
    //  - Bridge → background: openMessage(EML) (or deprecated openCompose) from
    //    the projektXD page.

    // @ts-ignore — sendResponse-Signatur in mozilla-webext-types abweichend
    browser.runtime.onMessage.addListener((message: object, sender: any, sendResponse: (r: BridgeResponse) => void): boolean => {
        const config = message as Partial<ConfigChangedMsg>;

        if (config && config.type === 'configChanged') {
            /* only from the add-on's own options page, never from the bridge content script in a web page */
            if (optionsPageUrl && sender && typeof sender.url === 'string' && sender.url.startsWith(optionsPageUrl)) {
                applyConfigChange(typeof config.prevUrl === 'string' && config.prevUrl !== '' ? config.prevUrl : null).then();
            }

            return false;
        }

        const msg = message as Partial<OpenMessageMsg>;

        if (msg && (msg.type === 'openMessage' || msg.type === 'openCompose') && msg.eml) {
            void handleOpenMessage(msg as OpenMessageMsg).then(sendResponse);
            return true;
        }

        return false;
    });

    // -----------------------------------------------------------------------------------------------------------------
    // "projektXD"-Button in einer offenen Mail → Ticket-Flow.

    // @ts-ignore — messageDisplayAction in mozilla-webext-types nur minimal typisiert
    browser.messageDisplayAction.onClicked.addListener(async(tab: any): Promise<void> => {
        await handleTicketFromEmail(tab);
    });
}
