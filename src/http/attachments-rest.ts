import type { Board } from "../core/board.ts";
import { TOO_LARGE } from "../core/attachments.ts";
import { MAX_ATTACHMENT_BYTES, isImageType } from "../core/domain.ts";
import { handle } from "./rest.ts";

/**
 * REST adapter for files attached to a Ticket (tickets 16, 17). The upload
 * body is the raw file. Only `image/*`, `text/markdown` and `text/html` are
 * accepted: all are "non-simple", so another site cannot post one through the
 * owner's browser without a preflight the board never answers (`text/plain`
 * is simple, so it is refused).
 *
 * An attached .md / .html is served as a plain-text download, never as a
 * page: HTML that ran on the board's origin could drive its whole API.
 * No domain rules live here.
 */

const UPLOAD_TYPE = /^(image\/[^;\s]+|text\/(markdown|html))\s*(;|$)/i;

type RefRequest = Request & { params: { ref: string } };
type IdRequest = Request & { params: { id: string } };

export function attachmentRoutes(board: Board) {
  return {
    "/api/tickets/:ref/attachments": {
      POST: (req: RefRequest) =>
        handle(async () => {
          const type = req.headers.get("content-type") ?? "";
          if (!UPLOAD_TYPE.test(type)) {
            return Response.json(
              { error: { kind: "invalid", message: "content-type ต้องเป็น image/*, text/markdown หรือ text/html (ส่งไฟล์เป็น body)" } },
              { status: 415 },
            );
          }
          const declared = Number(req.headers.get("content-length") ?? 0);
          if (declared > MAX_ATTACHMENT_BYTES) return tooLarge();
          const bytes = new Uint8Array(await req.arrayBuffer());
          if (bytes.length > MAX_ATTACHMENT_BYTES) return tooLarge();
          const filename = new URL(req.url).searchParams.get("name") ?? undefined;
          const { attachment, ref } = board.addTicketAttachment(req.params.ref, { bytes, filename, declaredType: type });
          return Response.json({ attachment, ticket: board.getTicket(ref) }, { status: 201 });
        }),
    },
    "/api/attachments/:id": {
      GET: (req: IdRequest) =>
        handle(() => {
          const { attachment, bytes } = board.readAttachment(req.params.id);
          const image = isImageType(attachment.mime);
          // An id can be reused (the last row deleted, a database restored), so the browser
          // revalidates every time; the tag changes whenever the file behind the id does.
          const etag = `"${attachment.id}-${attachment.size}-${Date.parse(attachment.at)}"`;
          if (req.headers.get("if-none-match") === etag) {
            return new Response(null, { status: 304, headers: { etag, "cache-control": "private, no-cache" } });
          }
          return new Response(bytes, {
            headers: {
              etag,
              "content-type": image ? attachment.mime : "text/plain; charset=utf-8",
              "content-length": String(bytes.length),
              "content-disposition": `${image ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
              "x-content-type-options": "nosniff",
              // Never run anything even if opened directly.
              "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
              "cache-control": "private, no-cache",
            },
          });
        }),
      DELETE: (req: IdRequest) =>
        handle(() => {
          const { attachment, ref } = board.removeTicketAttachment(req.params.id);
          return Response.json({ attachment, ticket: board.getTicket(ref) });
        }),
    },
  };
}

function tooLarge() {
  return Response.json(
    { error: { kind: "invalid", message: TOO_LARGE } },
    { status: 413 },
  );
}
