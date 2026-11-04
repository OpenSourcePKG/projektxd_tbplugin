/**
 * projektXD Options
 */
export type ProjektXDOptions = {
    url: string;
    username: string;
    password: string;
    autologin: boolean;
    /**
     * Explicit opt-in: allow the ticket button to hand the displayed email
     * (raw EML + subject/from/date/message-id) to the configured instance.
     */
    emailTransfer: boolean;
};