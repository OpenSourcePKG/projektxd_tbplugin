import {ThunderbirdBrowser} from 'mozilla-webext-types';
import {EmailMetaMin} from '../Types/bridge';

declare const browser: ThunderbirdBrowser;

/** Storage key of the pending email in `storage.session`. */
const STORAGE_KEY = 'pendingEmail';

/** How long a pending email waits for a projektXD page to pick it up. */
const PENDING_TTL_MS = 5 * 60 * 1000;

/** An email the user sent to projektXD that no page has received yet. */
export type PendingEmailData = {
    eml: ArrayBuffer;
    contentType: string;
    meta: EmailMetaMin;
};

/**
 * Result of {@link PendingEmail.take}: the email, or null. `waiting` is true
 * when an email is pending but `mayTake` refused it.
 */
export type TakeResult = {
    email: PendingEmailData | null;
    waiting: boolean;
};

type StoredEntry = PendingEmailData & {
    /** Epoch ms after which the entry is discarded. */
    expires: number;
};

/** `storage.session` is not typed in mozilla-webext-types. */
type SessionArea = {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(key: string): Promise<void>;
};

/**
 * Holds the email of the last "projektXD" button click until a projektXD page
 * has registered its onEmail callback and is signed in (issue 11).
 *
 * The page may need a long time to get there — the user may have to sign in by
 * hand, and a sign-in reloads the page — so the email cannot live in the page's
 * bridge content script. It is kept in `storage.session` instead of a variable,
 * because the MV3 background is an event page that can be suspended meanwhile.
 * `storage.session` lives in memory only: nothing is written to disk.
 *
 * Only ONE email is kept; a newer click replaces it.
 */
export class PendingEmail {

    /** Serializes {@link take} calls, so one email is never delivered twice. */
    private static queue: Promise<unknown> = Promise.resolve();

    private static area(): SessionArea {
        return (browser.storage as unknown as {session: SessionArea;}).session;
    }

    /**
     * Remember an email, replacing any older pending one.
     */
    public static async put(email: PendingEmailData): Promise<void> {
        const entry: StoredEntry = {
            eml: email.eml,
            contentType: email.contentType,
            meta: email.meta,
            expires: Date.now() + PENDING_TTL_MS
        };

        await PendingEmail.area().set({[STORAGE_KEY]: entry});
    }

    /**
     * Remove and return the pending email — but only if `mayTake` allows it at
     * that moment (e.g. the page is signed in). Otherwise the email stays.
     * Calls are serialized, so concurrent takes never return the same email.
     *
     * @param {() => Promise<boolean>} mayTake checked only when an email is pending
     * @returns {Promise<TakeResult>}
     */
    public static take(mayTake: () => Promise<boolean>): Promise<TakeResult> {
        const run = PendingEmail.queue.then((): Promise<TakeResult> => PendingEmail.takeNow(mayTake));

        PendingEmail.queue = run.catch((): void => undefined);

        return run;
    }

    private static async takeNow(mayTake: () => Promise<boolean>): Promise<TakeResult> {
        const stored = await PendingEmail.area().get(STORAGE_KEY);
        const entry = stored[STORAGE_KEY] as StoredEntry | undefined;

        if (!entry) {
            return {email: null, waiting: false};
        }

        if (entry.expires < Date.now()) {
            await PendingEmail.area().remove(STORAGE_KEY);
            return {email: null, waiting: false};
        }

        if (!await mayTake()) {
            return {email: null, waiting: true};
        }

        await PendingEmail.area().remove(STORAGE_KEY);

        return {email: {eml: entry.eml, contentType: entry.contentType, meta: entry.meta}, waiting: false};
    }

}
