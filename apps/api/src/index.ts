// Vercel detects this default-exported Hono app and turns its routes into functions.
import { Hono } from "hono";
import app from "./server.bundle.js";
// Keep Hono visible to Vercel's framework analyzer; the bundled app is the runtime handler.
void Hono;
export default app;
