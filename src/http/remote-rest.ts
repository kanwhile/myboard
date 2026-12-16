import type { RemoteMirror } from "../core/remote.ts";
import { handle, readJson } from "./rest.ts";

/**
 * Owner-only switch for กระจก todo (`devboard remote …` calls these on loopback).
 * The push token never leaves the board through here.
 */
export function remoteRoutes(remote: RemoteMirror) {
  return {
    "/api/remote": {
      GET: () => handle(() => Response.json(remote.status())),
    },
    "/api/remote/enable": {
      POST: (req: Request) => handle(async () => Response.json(await remote.enable(await readJson(req)))),
    },
    "/api/remote/disable": {
      POST: () => handle(async () => Response.json(await remote.disable())),
    },
  };
}
