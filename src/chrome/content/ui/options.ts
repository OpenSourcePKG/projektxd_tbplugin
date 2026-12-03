import {Settings} from '../../inc/Settings';
import {ConfigChangedMsg} from '../../inc/Types/configChanged';
import {ProjektXDOptions} from '../../inc/Types/projektXDOptions';
import {Toast} from '../../inc/Utils/Toast';
import {Translation} from '../../inc/Utils/Translation';
import {ThunderbirdBrowser} from 'mozilla-webext-types';

declare const browser: ThunderbirdBrowser;

type onChangeOptionEvent = (event: Event) => void;

/**
 * Store the options and tell the background (bridge, space, open tabs). The
 * background has no storage.onChanged listener, see `ConfigChangedMsg`.
 *
 * @param {ProjektXDOptions} options
 */
const saveOptions = async(options: ProjektXDOptions): Promise<void> => {
    const settings = new Settings();
    const prevUrl = (await settings.get()).url;

    await settings.set(options);

    const message: ConfigChangedMsg = {type: 'configChanged', prevUrl: prevUrl || null};

    try {
        await browser.runtime.sendMessage(message);
    } catch (e) {
        console.error('projektXD: notifying the background failed:', e);
    }
};
type onSaveOptionEvent = () => void;

/**
 * The host match pattern the add-on needs for a given instance URL — only the
 * configured origin, e.g. "https://portal.example.com/*". Requesting exactly
 * this (instead of <all_urls>) keeps the granted host access scoped to the one
 * instance the user configured. Returns null for an empty/invalid URL.
 *
 * @param {string} url
 * @returns {string | null}
 */
function hostPattern(url: string): string | null {
    try {
        return `${new URL(url).origin}/*`;
    } catch (_e) {
        // Expected for an empty or malformed URL: no host to scope a grant to.
        return null;
    }
}

function isValidProjektXDUrl(url: string): boolean {
    if (!url) {
        return true;
    }
    try {
        // Only https — never http/ws/ftp — so credentials and session data
        // never travel over an unencrypted channel.
        return new URL(url).protocol === 'https:';
    } catch (_e) {
        // Expected for a malformed URL: reject it as invalid.
        return false;
    }
}

/**
 * Normalize a URL for change detection: trimmed, without trailing slashes, so
 * "https://x/projekte" and "https://x/projekte/" count as the same instance.
 *
 * @param {string} url
 * @returns {string}
 */
function normalizeUrl(url: string): string {
    return url.trim().replace(/\/+$/u, '');
}

/**
 * Whether the stored options hold instance-bound data (credentials, auto-login
 * or email-transfer consent) that must be reset when the instance URL changes.
 *
 * @param {ProjektXDOptions} options
 * @returns {boolean}
 */
function hasInstanceBoundData(options: ProjektXDOptions): boolean {
    return options.username !== '' ||
        options.password !== '' ||
        options.autologin === true ||
        options.emailTransfer === true;
}

/**
 * Result of trying to take over the URL typed into the URL field.
 */
type UrlCommitResult = 'unchanged' | 'committed' | 'invalid' | 'needsConfirm';

/**
 * Options UI Object.
 */
class Options {

    /**
     * Return an HTMLInputElement in short call.
     * @param {string} name - Name of HTMLInputElement
     * @param {onChangeOptionEvent} onChange - On change event inline function.
     * @returns {HTMLInputElement}
     * @throws {Error}
     */
    public static getElm(name: string, onChange?: onChangeOptionEvent): HTMLInputElement {
        const elm = document.getElementById(name);

        if (elm) {
            if (onChange) {
                elm.addEventListener('change', (event) => {
                    onChange(event);
                });
            }

            return elm as HTMLInputElement;
        }

        throw Error(`projektXD::Options: Element not found by name: ${name}`);
    }

    /**
     * Call by window laod event.
     */
    public static async onLoad(): Promise<void> {
        console.log('projektXD::Options: onLoad');

        Translation.lang();

        const options = await new Settings().get();
        let onSave: onSaveOptionEvent|null = null;

        // save indicator ----------------------------------------------------------------------------------------------

        const saveIndicator = document.getElementById('save-indicator');
        let saveIndicatorTimer: number | null = null;

        const flashSaved = (): void => {
            if (!saveIndicator) {
                return;
            }

            saveIndicator.classList.add('is-visible');

            if (saveIndicatorTimer !== null) {
                window.clearTimeout(saveIndicatorTimer);
            }

            saveIndicatorTimer = window.setTimeout(() => {
                saveIndicator.classList.remove('is-visible');
                saveIndicatorTimer = null;
            }, 1400);
        };

        // save onChange event -----------------------------------------------------------------------------------------

        const onChange: onChangeOptionEvent = () => {
            if (onSave) {
                onSave();
            }
        };

        // inputs ------------------------------------------------------------------------------------------------------

        // The URL field has its own handler (below): a changed URL may need the
        // user's confirmation before it is saved, so it must not use onChange.
        const inputUrl = Options.getElm('url');
        const inputUsername = Options.getElm('username', onChange);
        const inputPassword = Options.getElm('password', onChange);
        // Auto-Login gets its own handler (below): turning it on also requests
        // the host permission, so the separate "Activate" button is not needed.
        const inputAutoLogin = Options.getElm('autologin');
        const inputEmailTransfer = Options.getElm('emailTransfer', onChange);

        const fillInputs = (): void => {
            inputUrl.value = options.url;
            inputUsername.value = options.username;
            inputPassword.value = '';
            // The password is never read back into the field; the placeholder
            // only signals that one is stored (and disappears after a reset).
            inputPassword.placeholder = options.password ? '••••••••' : '';
            inputAutoLogin.checked = options.autologin === true;
            inputEmailTransfer.checked = options.emailTransfer === true;
        };

        fillInputs();

        // email-transfer disclosure: show the host the email would be sent to ----------------------------------------

        const hostLabel = document.getElementById('email-transfer-host');

        const refreshHostLabel = (): void => {
            if (!hostLabel) {
                return;
            }

            let host = '';

            try {
                host = options.url ? new URL(options.url).host : '';
            } catch (_e) {
                // Expected for a malformed stored URL: show the "no URL" hint.
                host = '';
            }

            hostLabel.textContent = host || browser.i18n.getMessage('optionsEmailTransferNoHost');
        };

        refreshHostLabel();

        // show/hide password ------------------------------------------------------------------------------------------

        const togglePwBtn = document.getElementById('toggle-password');

        if (togglePwBtn) {
            togglePwBtn.addEventListener('click', () => {
                const isText = inputPassword.type === 'text';
                inputPassword.type = isText ? 'password' : 'text';
                togglePwBtn.classList.toggle('is-visible', !isText);
            });
        }

        // permission status -------------------------------------------------------------------------------------------

        const grantBtn = document.getElementById('permission-grant') as HTMLButtonElement | null;
        const statusOk = document.querySelector('#permission-status [data-status="ok"]') as HTMLElement | null;
        const statusMissing = document.querySelector('#permission-status [data-status="missing"]') as HTMLElement | null;

        const refreshStatus = async(): Promise<void> => {
            const pattern = hostPattern(options.url);
            let granted = false;

            if (pattern) {
                try {
                    granted = await browser.permissions.contains({origins: [pattern]});
                } catch (e) {
                    console.error('projektXD::Options: permissions.contains failed', e);
                }
            }

            if (statusOk) {
                statusOk.hidden = !granted;
            }
            if (statusMissing) {
                statusMissing.hidden = granted;
            }
            if (grantBtn) {
                // The button stays visible so the user can re-request access at
                // any time (e.g. after revoking it by accident).
                grantBtn.classList.toggle('btn-secondary', granted);
                grantBtn.classList.toggle('btn-primary', !granted);
            }
        };

        void refreshStatus();

        // save --------------------------------------------------------------------------------------------------------
        // Saves everything except the URL: the URL is only taken over through
        // commitUrl()/the confirmation dialog, so a new URL can never be stored
        // together with the previous instance's credentials or consent.
        onSave = async(): Promise<void> => {
            options.username = inputUsername.value;

            if (inputPassword.value !== '') {
                options.password = inputPassword.value;
                inputPassword.placeholder = '••••••••';
            }

            options.autologin = inputAutoLogin.checked;
            options.emailTransfer = inputEmailTransfer.checked;

            await saveOptions(options);

            flashSaved();
        };

        // URL change --------------------------------------------------------------------------------------------------

        const showInvalidUrl = (): void => {
            Toast.show({
                type: 'error',
                title: browser.i18n.getMessage('toastInvalidUrlTitle'),
                message: browser.i18n.getMessage('toastInvalidUrlBody')
            });
        };

        /**
         * Try to take over the URL typed into the field. Synchronous on purpose:
         * the "Activate" button and the auto-login toggle call this right before
         * permissions.request(), which must not be preceded by any await.
         */
        const commitUrl = (): UrlCommitResult => {
            const newUrl = inputUrl.value.trim();

            if (normalizeUrl(newUrl) === normalizeUrl(options.url)) {
                return 'unchanged';
            }

            if (!isValidProjektXDUrl(newUrl)) {
                showInvalidUrl();
                return 'invalid';
            }

            if (options.url !== '' && hasInstanceBoundData(options)) {
                return 'needsConfirm';
            }

            options.url = newUrl;
            return 'committed';
        };

        const afterUrlCommitted = async(): Promise<void> => {
            await saveOptions(options);
            flashSaved();
            refreshHostLabel();
            await refreshStatus();
        };

        // confirmation dialog -----------------------------------------------------------------------------------------

        const dialog = document.getElementById('url-change-dialog') as HTMLDialogElement | null;
        const dialogOld = document.getElementById('url-change-old');
        const dialogNew = document.getElementById('url-change-new');
        const dialogCancel = document.getElementById('url-change-cancel');
        const dialogConfirm = document.getElementById('url-change-confirm');

        const cancelUrlChange = (): void => {
            inputUrl.value = options.url;
        };

        const confirmUrlChange = async(newUrl: string): Promise<void> => {
            const oldPattern = hostPattern(options.url);

            options.url = newUrl;
            options.username = '';
            options.password = '';
            options.autologin = false;
            options.emailTransfer = false;

            fillInputs();
            await afterUrlCommitted();

            // Access to the previous instance is no longer needed — revoke it.
            if (oldPattern) {
                try {
                    await browser.permissions.remove({origins: [oldPattern]});
                } catch (e) {
                    console.error('projektXD::Options: permissions.remove failed', e);
                }

                await refreshStatus();
            }
        };

        const openUrlChangeDialog = (): void => {
            const newUrl = inputUrl.value.trim();

            if (!dialog) {
                // Without the dialog we cannot ask — keep the old URL (safe side).
                cancelUrlChange();
                return;
            }

            if (dialog.open) {
                return;
            }

            if (dialogOld) {
                dialogOld.textContent = options.url;
            }
            if (dialogNew) {
                dialogNew.textContent = newUrl;
            }

            dialog.dataset.newUrl = newUrl;
            dialog.showModal();
        };

        if (dialog) {
            dialogCancel?.addEventListener('click', () => {
                dialog.close('cancel');
            });

            dialogConfirm?.addEventListener('click', () => {
                dialog.close('confirm');
            });

            // Fires for both buttons and for Esc (returnValue stays '' then).
            dialog.addEventListener('close', () => {
                const newUrl = dialog.dataset.newUrl ?? '';
                delete dialog.dataset.newUrl;

                if (dialog.returnValue === 'confirm' && newUrl !== '') {
                    void confirmUrlChange(newUrl);
                } else {
                    cancelUrlChange();
                }

                dialog.returnValue = '';
            });
        }

        inputUrl.addEventListener('change', () => {
            switch (commitUrl()) {
                case 'committed':
                    void afterUrlCommitted();
                    break;

                case 'needsConfirm':
                    openUrlChangeDialog();
                    break;

                default:
                    break;
            }
        });

        // activate button ---------------------------------------------------------------------------------------------

        if (grantBtn) {
            grantBtn.addEventListener('click', () => {
                // permissions.request MUST run synchronously in the user-gesture
                // handler — any preceding await breaks the gesture context and
                // Thunderbird rejects the request.
                const result = commitUrl();

                if (result === 'invalid') {
                    return;
                }

                if (result === 'needsConfirm') {
                    // The URL change has to be confirmed first; access for the
                    // new instance is requested with the next click.
                    openUrlChangeDialog();
                    return;
                }

                const pattern = hostPattern(options.url);

                if (!pattern) {
                    showInvalidUrl();
                    return;
                }

                const requestPromise = browser.permissions.request({origins: [pattern]});

                requestPromise.then(async(granted) => {
                    console.log('projektXD::Options: permissions.request →', granted);

                    // Save afterwards (no gesture needed).
                    if (result === 'committed') {
                        await afterUrlCommitted();
                    } else if (onSave) {
                        await onSave();
                    }

                    await refreshStatus();
                }).catch((e) => {
                    console.error('projektXD::Options: permission request failed', e);
                    void refreshStatus();
                });
            });
        }

        // auto-login toggle -------------------------------------------------------------------------------------------
        // Silent sign-in needs host access to the projektXD URL. Request it right
        // here, inside the toggle's user gesture — permissions.request MUST run
        // synchronously before any await, otherwise Thunderbird drops the gesture
        // and rejects. This makes the separate "Activate" button unnecessary in
        // the normal setup flow (it stays as a manual fallback).
        inputAutoLogin.addEventListener('change', () => {
            if (!inputAutoLogin.checked) {
                if (onSave) {
                    void onSave();
                }
                return;
            }

            const result = commitUrl();

            if (result === 'invalid' || result === 'needsConfirm') {
                inputAutoLogin.checked = false;

                if (result === 'needsConfirm') {
                    openUrlChangeDialog();
                }
                return;
            }

            const pattern = hostPattern(options.url);

            if (!pattern) {
                // No valid https URL yet — cannot scope a host grant; revert.
                inputAutoLogin.checked = false;
                showInvalidUrl();
                return;
            }

            const requestPromise = browser.permissions.request({origins: [pattern]});

            requestPromise.then(async(granted) => {
                console.log('projektXD::Options: autologin permission.request →', granted);

                if (!granted) {
                    // Without host access auto-login cannot work — revert the toggle.
                    inputAutoLogin.checked = false;
                    Toast.show({
                        type: 'error',
                        title: browser.i18n.getMessage('toastPermissionDeniedTitle'),
                        message: browser.i18n.getMessage('toastPermissionDeniedBody')
                    });
                }

                if (onSave) {
                    await onSave();
                }

                if (result === 'committed') {
                    refreshHostLabel();
                }

                await refreshStatus();
            }).catch((e) => {
                console.error('projektXD::Options: autologin permission request failed', e);
                if (onSave) {
                    void onSave();
                }
            });
        });
    }

}

// Entry point: initialise the options page once the document has loaded.
window.addEventListener('load', Options.onLoad, false);