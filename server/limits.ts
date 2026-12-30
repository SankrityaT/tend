/**
 * How much Tend takes, in one place and with nothing that needs a server.
 *
 * What is enforced and what the owner is told are read from here, because
 * they were written down twice and drifted: the guide said 8 MB for weeks
 * after the server had started taking 25.
 */
const MB = 1024 * 1024;

export const MAX_FILE_BYTES = 25 * MB;
/** What an .xlsx may come to once it is unpacked. */
export const MAX_EXPANDED_BYTES = 160 * MB;
/** Every month that is signed adds a sheet, and what Tend wrote it has to be
 *  able to open again: a dozen of one's own, and some years of those. */
export const MAX_SHEETS = 60;
export const MAX_ROWS = 20_000;
export const MAX_COLS = 60;
export const MAX_CELLS = 300_000;
/** Lines of source records in one import. */
export const MAX_RECORDS = 5_000;
export const MAX_ORIGINALS = 40;
export const MAX_ORIGINAL_BYTES = 64 * MB;
export const MAX_ARCHIVES = 30;
export const MAX_ARCHIVE_BYTES = 128 * MB;

/** "25 MB", for a sentence. */
export const mb = (bytes: number) => `${Math.round(bytes / MB)} MB`;
/** "20,000", for a sentence. */
export const many = (n: number) => n.toLocaleString("en-US");
