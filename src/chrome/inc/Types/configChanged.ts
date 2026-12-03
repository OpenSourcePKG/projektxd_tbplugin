/**
 * Message from the options page to the background after the options were
 * saved. Replaces a storage.onChanged listener in the background: that event
 * lives in the add-on's child process, and its listener is torn down after the
 * event page was suspended, which makes Gecko log "sendRemoveListener on
 * closed conduit" (FindNow issue #45).
 */
export type ConfigChangedMsg = {
    type: 'configChanged';
    /** The URL configured before this save, or null when none was set. */
    prevUrl: string | null;
};