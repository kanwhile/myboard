import type { Board } from "../core/board.ts";
import { TOO_LARGE } from "../core/attachments.ts";
import { MAX_ATTACHMENT_BYTES } from "../core/domain.ts";
import { handle } from "./rest.ts";

/**
 * REST adapter for images attached to a Ticket (ticket 16). The upload body
 * is the raw file. Requiring an `image/*` content-type keeps the request
 * "non-simple", so another site cannot post one through the owner's browser
 * without a preflight the board never answers. No domain rules live here.
 */

type RefRequest = Request & { params: { ref: string } };
type IdRequest = Request & { params: { id: string } };

export function attachmentRoutes(board: Board) {
  return {
    "/api/tickets/:ref/attachments": {
      POST: (req: RefRequest) =>
        handle(async () => {
          const type = req.headers.get("content-type") ?? "";
          if (!/^image\//i.test(type)) {
            return Response.json(
              { error: { kind: "invalid", message: "content-type ต้องเป็น image/* (ส่งไฟล์รูปเป็น body)" } },
              { status: 415 },
            );
          }
          const declared = Number(req.headers.get("content-length") ?? 0);
          if (declared > MAX_ATTACHMENT_BYTES) return tooLarge();
          const bytes = new Uint8Array(await req.arrayBuffer());
          if (bytes.length > MAX_ATTACHMENT_BYTES) return tooLarge();
          const filename = new URL(req.url).searchParams.get("name") ?? undefined;
          const { attachment, ref } = board.addTicketAttachment(req.params.ref, { bytes, filename });
          return Response.json({ attachment, ticket: board.getTicket(ref) }, { status: 201 });
        }),
    },
    "/api/attachments/:id": {
      GET: (req: IdRequest) =>
        handle(() => {
          const { attachment, bytes } = board.readAttachment(req.params.id);
          return new Response(bytes, {
            headers: {
              "content-type": attachment.mime,
              "content-length": String(bytes.length),
              "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
              "x-content-type-options": "nosniff",
              // Never run anything even if opened directly.
              "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
              // An id is never reused for other bytes.
              "cache-control": "private, max-age=31536000, immutable",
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
