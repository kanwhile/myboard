import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { openEventStream, type SseMessage } from "./sse-helpers.ts";

/**
 * Ticket 16 — images attached to a Ticket: the owner over REST, Agents over MCP.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

/** A real 1×1 PNG. */
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

async function addProject(code: string) {
  const res = await board.post("/api/projects", { code, name: `ระบบ ${code}` });
  expect(res.status).toBe(201);
}

async function addTicket(code: string, body: Record<string, unknown> = { title: "หน้า checkout" }) {
  const res = await board.post(`/api/projects/${code}/tickets`, body);
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
}

function upload(ref: string, bytes: Uint8Array<ArrayBuffer>, opts: { name?: string; type?: string } = {}) {
  const query = opts.name === undefined ? "" : `?name=${encodeURIComponent(opts.name)}`;
  return fetch(`${board.url}/api/tickets/${ref}/attachments${query}`, {
    method: "POST",
    headers: { "content-type": opts.type ?? "image/png" },
    body: bytes,
  });
}

describe("owner attaches an image to a Ticket", () => {
  test("the Ticket lists it and the board serves the same bytes back", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");

    const res = await upload("shop-1", PNG, { name: "ตะกร้า.png" });
    expect(res.status).toBe(201);
    const { attachment } = await res.json();
    expect(attachment).toMatchObject({ filename: "ตะกร้า.png", mime: "image/png", size: PNG.length, by: "owner" });
    expect(attachment.url).toBe(`/api/attachments/${attachment.id}`);

    const { ticket } = await (await board.get("/api/tickets/SHOP-1")).json();
    expect(ticket.attachments).toEqual([attachment]);

    const file = await board.get(attachment.url);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("image/png");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);
  });

  test("a file without a name is called image.<ext> and a path in the name is dropped", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");

    const plain = await (await upload("SHOP-1", PNG)).json();
    expect(plain.attachment.filename).toBe("image.png");
    const pathed = await (await upload("SHOP-1", PNG, { name: "../../etc/shot.png" })).json();
    expect(pathed.attachment.filename).toBe("shot.png");
    expect(pathed.ticket.attachments.map((a: { filename: string }) => a.filename)).toEqual(["image.png", "shot.png"]);
  });

  test("the type comes from the bytes: HTML or SVG sent as image/png is refused", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const text = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;

    for (const body of ["<script>alert(1)</script>", '<svg xmlns="http://www.w3.org/2000/svg"/>', ""]) {
      const res = await upload("SHOP-1", text(body), { type: "image/png" });
      expect(res.status).toBe(400);
    }
    // Not even claimed to be an image (a cross-site form could send text/plain without a preflight).
    expect((await upload("SHOP-1", PNG, { type: "text/plain" })).status).toBe(415);
    expect((await board.get("/api/tickets/SHOP-1").then((r) => r.json())).ticket.attachments).toEqual([]);
  });

  test("an image over 10 MB is refused", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set(PNG);

    expect((await upload("SHOP-1", big)).status).toBe(413);
  });

  test("a Ticket or attachment that does not exist is 404", async () => {
    board = await startTestBoard();
    await addProject("SHOP");

    expect((await upload("SHOP-9", PNG)).status).toBe(404);
    expect((await board.get("/api/attachments/99")).status).toBe(404);
    expect((await board.get("/api/attachments/abc")).status).toBe(404);
  });

  test("attaching and removing land in the ระบบ's Activity, and a removed image is gone", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const { attachment } = await (await upload("SHOP-1", PNG, { name: "flow.png" })).json();

    const res = await fetch(`${board.url}${attachment.url}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect((await res.json()).ticket.attachments).toEqual([]);
    expect((await board.get(attachment.url)).status).toBe(404);

    const { activity } = await (await board.get("/api/activity?project=SHOP")).json();
    const texts = activity.map((a: { text: string }) => a.text);
    expect(texts).toContain('แนบรูป "flow.png" กับ SHOP-1');
    expect(texts).toContain('ลบรูป "flow.png" จาก SHOP-1');
  });

  test("attaching and removing are pushed to open pages as ticket.updated", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const stream = await openEventStream(board);
    const updated = (count: number) => (m: SseMessage) =>
      m.event === "change" && m.data?.type === "ticket.updated" && m.data.data.attachments.length === count;
    try {
      const { attachment } = await (await upload("SHOP-1", PNG)).json();
      expect((await stream.next(updated(1))).data.data.attachments).toEqual([attachment]);

      await fetch(`${board.url}${attachment.url}`, { method: "DELETE" });
      expect((await stream.next(updated(0))).data.data.ref).toBe("SHOP-1");
    } finally {
      stream.close();
    }
  });

  test("removing a draft from its plan removes its images too", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    const { token } = await connectAgent(board, { name: "OpenBot", kind: "openbot", role: "planner" });
    const created = await callTool(board, token, "create_plan", { project: "SHOP", title: "checkout", tickets: [{ title: "ตะกร้า" }] });
    const plan = created.structuredContent.plan;
    const { attachment } = await (await upload("SHOP-1", PNG)).json();

    const res = await fetch(`${board.url}/api/plans/${plan.id}/tickets/SHOP-1`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect((await board.get(attachment.url)).status).toBe(404);
  });

  test("another site cannot attach through the owner's browser", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");

    const res = await fetch(`${board.url}/api/tickets/SHOP-1/attachments`, {
      method: "POST",
      headers: { "content-type": "image/png", origin: "https://evil.example" },
      body: PNG,
    });
    expect(res.status).toBe(403);
  });
});

const utf8 = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;

describe("owner attaches a .md or .html file (ticket 17)", () => {
  test("they are kept by extension and served as a download that never runs", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const md = "# ขั้นตอน\n- จ่ายเงิน";
    const html = "<h1>mock</h1><script>alert(1)</script>";

    const a = (await (await upload("SHOP-1", utf8(md), { name: "flow.md", type: "text/markdown" })).json()).attachment;
    const b = (await (await upload("SHOP-1", utf8(html), { name: "mock.html", type: "text/html" })).json()).attachment;
    expect(a).toMatchObject({ filename: "flow.md", mime: "text/markdown", size: utf8(md).length });
    expect(b).toMatchObject({ filename: "mock.html", mime: "text/html" });

    for (const [att, body] of [[a, md], [b, html]] as const) {
      const res = await board.get(att.url);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(res.headers.get("content-disposition")).toStartWith("attachment;");
      expect(res.headers.get("content-security-policy")).toContain("sandbox");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await res.text()).toBe(body);
    }
  });

  test("a text file without a known extension takes its type from the content-type", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");

    const { attachment } = await (await upload("SHOP-1", utf8("# x"), { type: "text/markdown" })).json();
    expect(attachment).toMatchObject({ filename: "file.md", mime: "text/markdown" });
    const html = (await (await upload("SHOP-1", utf8("<p>x</p>"), { name: "page.htm", type: "text/html" })).json()).attachment;
    expect(html.mime).toBe("text/html");
  });

  test("a browser revalidates, so an id reused after a delete never shows the old file", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const first = (await (await upload("SHOP-1", PNG)).json()).attachment;
    const firstRes = await board.get(first.url);
    const etag = firstRes.headers.get("etag")!;
    expect(firstRes.headers.get("cache-control")).toBe("private, no-cache");
    expect((await fetch(board.url + first.url, { headers: { "if-none-match": etag } })).status).toBe(304);

    await fetch(`${board.url}${first.url}`, { method: "DELETE" });
    const second = (await (await upload("SHOP-1", utf8("# ใหม่"), { name: "new.md", type: "text/markdown" })).json()).attachment;
    expect(second.url).toBe(first.url); // SQLite reuses the id of the last row

    const res = await fetch(board.url + second.url, { headers: { "if-none-match": etag } });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("# ใหม่");
  });

  test("other extensions, binary content and text/plain are refused", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");

    expect((await upload("SHOP-1", utf8("x"), { name: "run.sh", type: "text/markdown" })).status).toBe(400);
    expect((await upload("SHOP-1", utf8("<svg/>"), { name: "x.svg", type: "text/html" })).status).toBe(400);
    expect((await upload("SHOP-1", Uint8Array.from([0xff, 0xfe, 0x00]), { name: "x.md", type: "text/markdown" })).status).toBe(400);
    expect((await upload("SHOP-1", utf8("a\u0000b"), { name: "x.md", type: "text/markdown" })).status).toBe(400);
    // A simple content type: a cross-site form could send it without a preflight.
    expect((await upload("SHOP-1", utf8("# x"), { name: "x.md", type: "text/plain" })).status).toBe(415);
    expect((await board.get("/api/tickets/SHOP-1").then((r) => r.json())).ticket.attachments).toEqual([]);
  });
});

const PNG_BASE64 = btoa(String.fromCharCode(...PNG));

async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  const result = await callTool(board, token, name, args);
  if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`);
  return result;
}

async function toolError(token: string, name: string, args: Record<string, unknown> = {}) {
  const result = await callTool(board, token, name, args);
  expect(result.isError).toBe(true);
  return result.structuredContent.error as { kind: string; message: string };
}

describe("an Agent reads a Ticket's images over MCP", () => {
  test("get_card lists them and get_card_attachment returns the picture itself", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP", { title: "หน้า checkout", detail: "ตามภาพ ![flow](/api/attachments/1)" });
    const { token } = await connectAgent(board, { scope: "read" });
    const { attachment } = await (await upload("SHOP-1", PNG, { name: "flow.png" })).json();

    const card = (await tool(token, "get_card", { ref: "SHOP-1" })).structuredContent.card;
    expect(card.attachments).toEqual([attachment]);

    const got = await tool(token, "get_card_attachment", { ref: "shop-1", id: attachment.id });
    const image = got.content.find((c) => c.type === "image") as unknown as { data: string; mimeType: string };
    expect(image).toEqual({ type: "image", data: PNG_BASE64, mimeType: "image/png" } as never);
    expect(got.structuredContent).toEqual({ ref: "SHOP-1", attachment });
  });

  test("an attachment of another Ticket, or one that does not exist, is not found", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    await addTicket("SHOP", { title: "อีกใบ" });
    const { token } = await connectAgent(board);
    const { attachment } = await (await upload("SHOP-1", PNG)).json();

    expect((await toolError(token, "get_card_attachment", { ref: "SHOP-2", id: attachment.id })).kind).toBe("not-found");
    expect((await toolError(token, "get_card_attachment", { ref: "SHOP-1", id: 99 })).kind).toBe("not-found");
  });
});

describe("an Agent attaches an image over MCP", () => {
  test("attach_card_file stores an image under the Agent's name and logs it as the Agent", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const { token } = await connectAgent(board, { name: "cc-1" });

    const got = await tool(token, "attach_card_file", {
      ref: "shop-1",
      data: `data:image/png;base64,${PNG_BASE64}`,
      filename: "verify.png",
    });
    const { attachment, card } = got.structuredContent;
    expect(attachment).toMatchObject({ filename: "verify.png", mime: "image/png", size: PNG.length, by: "cc-1" });
    expect(card.attachments).toEqual([attachment]);
    expect(new Uint8Array(await (await board.get(attachment.url)).arrayBuffer())).toEqual(PNG);

    const { activity } = await (await board.get("/api/activity?project=SHOP")).json();
    expect(activity[0]).toMatchObject({ actor: "agent", text: 'SHOP-1: แนบรูป "verify.png"', agent: { name: "cc-1" } });
  });

  test("attach_card_file takes a .md or .html as text, and get_card_attachment gives it back as text", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const { token } = await connectAgent(board, { name: "cc-1" });
    const html = "<h1>ผลทดสอบ</h1><script>alert(1)</script>";

    const md = (await tool(token, "attach_card_file", { ref: "SHOP-1", filename: "notes.md", text: "# สรุป\n- ผ่าน" })).structuredContent;
    expect(md.attachment).toMatchObject({ filename: "notes.md", mime: "text/markdown", by: "cc-1" });
    const page = (await tool(token, "attach_card_file", { ref: "SHOP-1", filename: "report.html", data: btoa(unescape(encodeURIComponent(html))) }))
      .structuredContent;
    expect(page.attachment).toMatchObject({ filename: "report.html", mime: "text/html" });

    const got = await tool(token, "get_card_attachment", { ref: "SHOP-1", id: page.attachment.id });
    expect(got.content[0]).toEqual({ type: "text", text: html });
    expect(got.content.some((c) => c.type === "image")).toBe(false);
    expect(got.structuredContent).toEqual({ ref: "SHOP-1", attachment: page.attachment });

    const { activity } = await (await board.get("/api/activity?project=SHOP")).json();
    expect(activity[0]).toMatchObject({ actor: "agent", text: 'SHOP-1: แนบไฟล์ "report.html"' });
  });

  test("attach_card_file needs exactly one of data or text, and a filename for text", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const { token } = await connectAgent(board);

    expect((await toolError(token, "attach_card_file", { ref: "SHOP-1", filename: "a.md" })).kind).toBe("invalid");
    expect((await toolError(token, "attach_card_file", { ref: "SHOP-1", filename: "a.md", text: "x", data: PNG_BASE64 })).kind).toBe("invalid");
    expect((await toolError(token, "attach_card_file", { ref: "SHOP-1", text: "# no name" })).kind).toBe("invalid");
    expect((await toolError(token, "attach_card_file", { ref: "SHOP-1", filename: "a.sh", text: "rm -rf" })).kind).toBe("invalid");
  });

  test("a read-only Agent cannot attach, and data must be a base64 image", async () => {
    board = await startTestBoard();
    await addProject("SHOP");
    await addTicket("SHOP");
    const { token } = await connectAgent(board);
    const reader = await connectAgent(board, { name: "reader", scope: "read" });

    expect((await toolError(reader.token, "attach_card_file", { ref: "SHOP-1", data: PNG_BASE64 })).kind).toBe("forbidden");
    expect((await toolError(token, "attach_card_file", { ref: "SHOP-1", data: "not base64!" })).kind).toBe("invalid");
    expect((await toolError(token, "attach_card_file", { ref: "SHOP-1", data: btoa("<svg/>") })).kind).toBe("invalid");
    expect((await toolError(token, "attach_card_file", { ref: "SHOP-9", data: PNG_BASE64 })).kind).toBe("not-found");
    expect((await board.get("/api/tickets/SHOP-1").then((r) => r.json())).ticket.attachments).toEqual([]);
  });
});
