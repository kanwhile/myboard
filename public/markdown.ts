import { Marked } from "marked";
import { esc } from "./format.ts";

/**
 * Markdown for text the owner or an Agent wrote (a Ticket's รายละเอียด).
 * Agent text is untrusted, so the output can never carry script:
 *   - raw HTML is shown as text, never parsed
 *   - links open only http(s) / mailto, in a new tab
 *   - images load only from the board's own attachments (`/api/attachments/<id>`),
 *     so nothing is fetched from outside the machine
 * Marked passes `href` raw and `title` / `text` already escaped.
 */

const ATTACHMENT = /^\/api\/attachments\/\d+$/;

function safeLink(href: string): string | null {
  if (ATTACHMENT.test(href)) return href;
  try {
    const url = new URL(href);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** Images the text being rendered may show (its Ticket's attachments); set for the duration of one render. */
let shownImages: ReadonlySet<string> = new Set();

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: (html: string) => esc(html),
    link(href: string, title: string | null | undefined, text: string) {
      const safe = safeLink(href);
      if (!safe) return text;
      const t = title ? ` title="${title}"` : "";
      return `<a href="${esc(safe)}"${t} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    image(href: string, title: string | null, text: string) {
      if (!ATTACHMENT.test(href)) {
        return `<span class="md-missing-image" title="แสดงได้เฉพาะรูปที่แนบกับบอร์ด">🖼 ${text || esc(href)}</span>`;
      }
      if (!shownImages.has(href)) return `<span class="md-missing-image">🖼 ${text || "รูป"} (ถูกลบแล้ว)</span>`;
      const t = title ? ` title="${title}"` : "";
      return `<img src="${href}" alt="${text}"${t} loading="lazy" data-md-image>`;
    },
  },
});

/**
 * Markdown → HTML that is safe to put in the page. `images` are the attachment
 * URLs it may show; any other attachment (deleted, or another Ticket's) becomes a note.
 */
export function renderMarkdown(source: string, images: Iterable<string> = []): string {
  shownImages = new Set(images);
  try {
    return marked.parse(source, { async: false }) as string;
  } finally {
    shownImages = new Set();
  }
}

/** `![name](url)` for an attachment, with the brackets in the name escaped. */
export function imageMarkdown(name: string, url: string): string {
  return `![${name.replace(/([\\[\]])/g, "\\$1")}](${url})`;
}
