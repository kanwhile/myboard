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

/** A renderer that shows and links only `attached` (the Ticket's attachment URLs, whatever their type). */
function markedFor(attached: ReadonlySet<string>): Marked {
  return new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      html: (html: string) => esc(html),
      link(href: string, title: string | null | undefined, text: string) {
        const safe = safeLink(href);
        if (!safe) return text;
        const t = title ? ` title="${title}"` : "";
        if (ATTACHMENT.test(safe)) {
          // Opened by the page in its own viewer, never as a page of its own.
          if (!attached.has(safe)) return `<span class="md-missing-image"><wa-icon name="file"></wa-icon> ${text} (ถูกลบแล้ว)</span>`;
          return `<a href="${esc(safe)}"${t} data-md-attachment><wa-icon name="file"></wa-icon> ${text}</a>`;
        }
        return `<a href="${esc(safe)}"${t} target="_blank" rel="noopener noreferrer">${text}</a>`;
      },
      image(href: string, title: string | null, text: string) {
        if (!ATTACHMENT.test(href)) {
          return `<span class="md-missing-image" title="แสดงได้เฉพาะรูปที่แนบกับบอร์ด"><wa-icon name="image"></wa-icon> ${text || esc(href)}</span>`;
        }
        if (!attached.has(href)) return `<span class="md-missing-image"><wa-icon name="image"></wa-icon> ${text || "รูป"} (ถูกลบแล้ว)</span>`;
        const t = title ? ` title="${title}"` : "";
        return `<img src="${href}" alt="${text}"${t} loading="lazy" data-md-image>`;
      },
    },
  });
}

/**
 * Markdown → HTML that is safe to put in the page. `attached` are the attachment
 * URLs it may show; any other attachment (deleted, or another Ticket's) becomes a note.
 */
export function renderMarkdown(source: string, attached: Iterable<string> = []): string {
  return markedFor(new Set(attached)).parse(source, { async: false }) as string;
}

/** A file name as markdown link text: brackets and backslashes escaped. */
const linkText = (name: string) => name.replace(/([\\[\]])/g, "\\$1");

/** `[name](url)` for an attached .md / .html. */
export function linkMarkdown(name: string, url: string): string {
  return `[${linkText(name)}](${url})`;
}

/** `![name](url)` for an attached image. */
export function imageMarkdown(name: string, url: string): string {
  return `!${linkMarkdown(name, url)}`;
}
