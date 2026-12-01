/**
 * Saving one document, and printing one document, on the phone or in the browser.
 *
 * DOWNLOAD IS A REAL FILE, not a share sheet in disguise: a statement row's "Download" makes a
 * UTF-8 `.txt`/`.csv` file in the browser's own downloads, which is what a reader who asked for a
 * download expects. Sharing stays in `exportData`, where the platform sheet lives.
 *
 * PRINT USES A HIDDEN IFRAME rather than `window.open`. A pop-up is blocked by the same browsers
 * that run this app inside a WebView, and a blocked window would report success while printing
 * nothing. An iframe is same-document, so its `print()` is the device's own print path; where the
 * WebView exposes no printer the call is a no-op and the caller says so.
 */

export function downloadTextFile(filename: string, text: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking immediately can cancel the download in WebKit; one tick is enough for the click to be
  // consumed and does not leak the blob for the life of the page.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Print a complete HTML document. Returns false when the device cannot print at all. */
export function printHtml(html: string): boolean {
  if (typeof document === "undefined") return false;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  if (!win) {
    frame.remove();
    return false;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  try {
    win.focus();
    win.print();
  } catch {
    frame.remove();
    return false;
  }
  window.setTimeout(() => frame.remove(), 2000);
  return true;
}

/** Escape a value for the small printable documents this app builds by hand. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
