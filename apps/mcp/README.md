# The service for assistants in a browser

An assistant in a browser cannot start a program, so it needs an address.
This service is that address: an MCP server over HTTP with one tool, `make`.
It takes a whole script and answers with the size of each part, what looks wrong, and a link that opens the scene in the [online editor](https://editor.alchemesh.dev).
Clients with [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) also show a button with that link, so a long address does not depend on the model that repeats it.

It runs at `https://mcp.alchemesh.dev`, and [the guide](../../docs/how-to/connect-ai-agents.md#paste-one-of-these) has the line to add it to Claude Code or Codex.

It has no accounts and keeps nothing.
The log has the time, the size and the result of each request, and never the script or the link.

## Run it

```bash
npm ci
npm start -w apps/mcp                       # http://127.0.0.1:3100
claude mcp add --transport http alchemesh-remote http://127.0.0.1:3100
```

`npm test -w apps/mcp` runs the tests, four of them in Chromium: `npx playwright install chromium`.

## Limits

The scripts come from strangers.

| | |
| --- | --- |
| A request | 100 KB, and one in each body |
| A scene | 10 s and 512 MB |
| Scenes at the same time | 3 in one instance, and the others wait up to 10 s |
| Files and network | None |

Every scene gets a thread and a memory of its own, and both end with it.
So a script that runs too long, or breaks the engine, leaves nothing for the next one.

## Where the parts are

| | |
| --- | --- |
| `api/index.mjs` | What Vercel starts |
| `src/service.mjs` | The protocol, the tool and the log |
| `src/make.mjs`, `src/worker.mjs` | One scene, and its limits |
| `src/memory.mjs` | The limit of memory, written in the WebAssembly module |
| `src/button.html` | The button |

The engine, the language and the link are the ones of the npm package, in `lib/`, `wasm/` and `bin/`.
Only the files that `.vercelignore` lets through get to Vercel, and `tests/deployed.test.mjs` runs the service with those.
