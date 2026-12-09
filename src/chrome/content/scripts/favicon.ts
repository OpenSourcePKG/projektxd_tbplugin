import faviconSvg from '../../../../assets/chrome/content/images/projektXD-favicon.svg';

/**
 * Favicon content script — runs on the configured projektXD instance directory
 * (registered dynamically by the background, like the bridge) and can also be
 * injected via scripting.executeScript into already-open tabs, so the projektXD
 * instance tab shows the add-on icon immediately, without a reload.
 *
 * The icon is `projektXD-favicon.svg` (single source of truth), inlined at build
 * time and used as a `data:` URI — Thunderbird does not render moz-extension:
 * URLs as tab favicons, whereas an inline data URI always works and is not
 * subject to the page's CSP for extension resources. A MutationObserver
 * re-asserts it if the (single-page) app swaps its own favicon in later — both
 * when a foreign icon <link> is added and when an existing one's href changes.
 *
 * Two guards keep this from ever turning into an endless loop (issue 10): when
 * a second favicon script runs in the same page (e.g. the FindNow add-on, whose
 * instance shares the host), both observers would replace each other's icon
 * forever, freezing the tab at 100 % CPU.
 *  - Another add-on's favicon (a link marked `data-<name>-favicon`) is never
 *    fought: this script stops guarding and leaves that icon alone.
 *  - Re-asserting is rate-limited; beyond the limit the guard gives up.
 */

/** Marker attribute so we can tell our own favicon link apart. */
const MARK = 'data-projektxd-favicon';

/** Marker attribute of another add-on's favicon link, e.g. `data-findnow-favicon`. */
const FOREIGN_MARK = /^data-[a-z0-9-]+-favicon$/u;

/** At most this many re-asserts within {@link REASSERT_WINDOW_MS}. */
const MAX_REASSERTS = 5;

const REASSERT_WINDOW_MS = 1000;

const HREF: string = 'data:image/svg+xml,' + encodeURIComponent(faviconSvg);

/** Per-page state, kept on the window so a re-injection shares it. */
type FaviconState = {
    __pxdFaviconInstalled?: boolean;
    /** Set once the guard gave up; the icon is then left alone. */
    __pxdFaviconYielded?: boolean;
};

const state = window as unknown as FaviconState;

function isIconLink(node: Node | null): node is HTMLLinkElement {
    return node instanceof HTMLLinkElement && /(^|\s)icon(\s|$)/i.test(node.rel);
}

/**
 * Whether the link is another add-on's favicon (marked, but not by us).
 */
function isForeignAddonIcon(link: HTMLLinkElement): boolean {
    if (link.hasAttribute(MARK)) {
        return false;
    }

    return Array.from(link.attributes).some((attr: Attr): boolean => FOREIGN_MARK.test(attr.name));
}

/**
 * Remove any existing favicon links and install ours.
 */
function setFavicon(): void {
    const head = document.head;

    if (!head) {
        return;
    }

    head.querySelectorAll('link[rel~="icon"]').forEach((el: Element): void => el.remove());

    const link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    link.href = HREF;
    link.setAttribute(MARK, '1');
    head.appendChild(link);
}

/**
 * Watch <head> for the page (re-)setting its own favicon — either by adding a
 * foreign icon link or by changing an existing link's href/rel — and re-assert
 * ours, within the limits described at the top of this file.
 */
function guardFavicon(): void {
    if (!document.head) {
        return;
    }

    const reasserts: number[] = [];

    const observer = new MutationObserver((mutations: MutationRecord[]): void => {
        const foreign: HTMLLinkElement[] = [];

        for (const mutation of mutations) {
            for (const node of Array.from(mutation.addedNodes)) {
                if (isIconLink(node) && !node.hasAttribute(MARK)) {
                    foreign.push(node);
                }
            }

            if (mutation.type === 'attributes' && isIconLink(mutation.target)) {
                const link = mutation.target as HTMLLinkElement;

                if (!link.hasAttribute(MARK) || link.getAttribute('href') !== HREF) {
                    foreign.push(link);
                }
            }
        }

        if (foreign.length === 0) {
            return;
        }

        if (foreign.some(isForeignAddonIcon)) {
            observer.disconnect();
            state.__pxdFaviconYielded = true;
            console.warn('projektXD: another add-on sets the favicon of this page — leaving it alone');
            return;
        }

        const now = Date.now();

        while (reasserts.length > 0 && now - reasserts[0] > REASSERT_WINDOW_MS) {
            reasserts.shift();
        }

        if (reasserts.length >= MAX_REASSERTS) {
            observer.disconnect();
            state.__pxdFaviconYielded = true;
            console.warn('projektXD: the favicon keeps being replaced — giving up');
            return;
        }

        reasserts.push(now);
        setFavicon();
    });

    observer.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['href', 'rel']
    });
}

/**
 * Install the favicon now (or as soon as <head> exists) and keep it asserted.
 * Guarded so a re-injection into an already-instrumented tab only re-asserts
 * the icon instead of adding a second observer, and never after the guard
 * gave up.
 */
function install(): void {
    if (state.__pxdFaviconInstalled) {
        if (!state.__pxdFaviconYielded) {
            setFavicon();
        }

        return;
    }

    state.__pxdFaviconInstalled = true;

    if (document.head) {
        setFavicon();
        guardFavicon();
        return;
    }

    const waitForHead = new MutationObserver((): void => {
        if (document.head) {
            waitForHead.disconnect();
            setFavicon();
            guardFavicon();
        }
    });

    waitForHead.observe(document.documentElement, {childList: true, subtree: true});
}

install();