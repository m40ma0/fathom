import { serve } from "@hono/node-server";
import app, { initializeWorlds } from "./server";

const port = Number(process.env.PORT || 8787);
void initializeWorlds();
serve({ fetch: app.fetch, port }, (info) => console.log(`Fathom API listening on http://localhost:${info.port}`));
