import { placed } from "./place";

/** Resolves to what the file is called, and how many things that should be
 *  in it are not, for the one that promises to hold everything. */
export async function downloadFile(
  path: string,
  fallback = "tend-export.xlsx",
): Promise<{ name: string; missed: number }> {
  const response = await fetch(placed(path), { credentials: "same-origin" });
  if (!response.ok) {
    let message = "The file could not be prepared. Please try again.";
    try {
      message = (await response.json()).error ?? message;
    } catch {}
    throw new Error(message);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  let filename = fallback;
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i),
    plain = disposition.match(/filename="([^"]+)"|filename=([^;]+)/i);
  if (encoded) {
    try {
      filename = decodeURIComponent(encoded[1]);
    } catch {
      filename = fallback;
    }
  } else if (plain) filename = plain[1] ?? plain[2];
  const blob = await response.blob(),
    url = URL.createObjectURL(blob),
    anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return {
    name: filename,
    missed: Number(response.headers.get("X-Tend-Missed") ?? 0),
  };
}
