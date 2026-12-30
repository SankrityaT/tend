/**
 * Pictures brought as files: a screenshot of a portal, a photo of a bill
 * taken on a phone, a receipt scanned to PNG. They are documents like any
 * other, not workbooks, so they belong beside the conversation rather than
 * in the import. Kept apart from the reading itself so the page can ask
 * the same question the server does without loading a model client.
 */
const PICTURES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** The kind of picture a name carries, or nothing if it is not one. */
export function pictureType(name: string): string | null {
  const end = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return PICTURES[end] ?? null;
}

/** What the file picker and a drop will take as something to read. */
export const PICTURE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif";

/** A picture holds no text of its own; the model has to read it out. */
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

/**
 * A size in words, for saying why something was refused. Rounded up to a
 * tenth, never down: a picture one byte over the line rounds to exactly
 * the limit, and "that picture is 10MB, and Tend reads pictures up to
 * 10MB" tells somebody their file was refused for being the size that is
 * allowed.
 */
export const inMB = (bytes: number) =>
  (Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toString();
