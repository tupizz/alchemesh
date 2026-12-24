# Alchemesh playground

Build with Alchemesh in the browser: write a script, or ask Claude to write it, and watch the scene change.

The engine runs in a Web Worker on the visitor's machine.
Claude is called from the page with the visitor's own Anthropic API key.

## Run it

```bash
npm ci                              # in the root of the repository
npm run dev -w apps/playground      # http://localhost:3000
```

## Where things are

| Folder | What it owns |
| --- | --- |
| `src/engine` | Runs a script in the worker and returns its parts |
| `src/language` | Reads and changes the text of a script |
| `src/viewer` | Draws the parts and lets a person pick, move, turn and scale them |
| `src/agent` | The conversation with Claude and its tools |
| `src/demo` | The first scene and the demo that needs no key |
| `src/studio` | The state of the page and its panels |
| `src/trial` | Free messages paid by the owner of the site, off by default |

The script is the only source of truth.
Everything on the screen comes from running it.

## The free trial

It is off, and its route answers 404.
These variables turn it on, and they are read when the page is built:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_FREE_TRIAL` | `on` |
| `ANTHROPIC_API_KEY` | The key that pays |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | An Upstash Redis, which counts the requests |
| `FREE_TRIAL_PER_PERSON` | Requests a day from one address, 30 if not set |
| `FREE_TRIAL_PER_DAY` | Requests a day from everyone, 200 if not set |

One message takes about four requests.
The trial closes when it cannot count.

## Test it

```bash
npm test -w apps/playground
npx playwright install chromium
npm run build -w apps/playground && npm run test:e2e -w apps/playground
```

[tests/README.md](tests/README.md) lists what can go wrong and which test covers it.
