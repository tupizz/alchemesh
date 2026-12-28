/** Runs the service on this computer. Vercel starts `api/index.mjs` by itself. */
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { toNodeHandler } from "@modelcontextprotocol/node";
import service from "../api/index.mjs";

const { values } = parseArgs({ options: { port: { type: "string", short: "p", default: "3100" } } });
const server = createServer(toNodeHandler(service));
server.listen(Number(values.port), "127.0.0.1", () => console.log(`The service is at http://127.0.0.1:${server.address().port}`));
