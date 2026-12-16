import type { AgentDesk } from "../core/agents.ts";
import { handle, readJson } from "./rest.ts";
import { bearer, toolCatalogue } from "./mcp.ts";

/**
 * REST adapter for Agents and the Activity feed. Owner endpoints need no token
 * (the board binds to loopback only); an Agent posting Activity over REST
 * authenticates with its bearer token just like MCP.
 */

type IdRequest = Request & { params: { id: string } };

export function agentRoutes(desk: AgentDesk) {
  return {
    "/api/agents": {
      GET: () => handle(() => Response.json({ agents: desk.listAgents() })),
      POST: (req: Request) =>
        handle(async () => Response.json(desk.connectAgent(await readJson(req)), { status: 201 })),
    },
    "/api/agents/me": {
      GET: (req: Request) => handle(() => Response.json({ agent: desk.authenticate(bearer(req)) })),
    },
    "/api/agents/:id": {
      GET: (req: IdRequest) => handle(() => Response.json({ agent: desk.getAgent(req.params.id) })),
      PATCH: (req: IdRequest) =>
        handle(async () => Response.json({ agent: desk.updateAgent(req.params.id, await readJson(req)) })),
      DELETE: (req: IdRequest) =>
        handle(() => {
          desk.revokeAgent(req.params.id);
          return new Response(null, { status: 204 });
        }),
    },
    "/api/agents/:id/rotate": {
      POST: (req: IdRequest) => handle(() => Response.json(desk.rotateToken(req.params.id))),
    },
    "/api/mcp/tools": {
      GET: () => Response.json({ tools: toolCatalogue() }),
    },
    "/api/activity": {
      GET: (req: Request) =>
        handle(() => {
          const q = new URL(req.url).searchParams;
          const limit = q.get("limit");
          return Response.json({
            activity: desk.listActivity({
              actor: q.get("actor"),
              project: q.get("project"),
              agent: q.get("agent"),
              limit: limit ? Number(limit) || undefined : undefined,
            }),
          });
        }),
      POST: (req: Request) =>
        handle(async () => {
          const body = await readJson(req);
          const token = bearer(req);
          const activity =
            token || req.headers.has("authorization")
              ? desk.logProgress(desk.authenticate(token).id, body.project, body.text)
              : desk.recordActivity({ actor: body.actor, project: body.project, text: body.text });
          return Response.json({ activity }, { status: 201 });
        }),
    },
  };
}
