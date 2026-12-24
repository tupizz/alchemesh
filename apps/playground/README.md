# Alchemesh playground

Build with Alchemesh in the browser: write a script, or ask Claude or GPT to write it, and watch the scene change.

The engine runs in a Web Worker on the visitor's machine.
A visitor can use a few free messages, connect OpenRouter with one click, or type an Anthropic API key.
Their key stays in the page, which talks to the provider directly.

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
| `src/agent` | The conversation with a model, its tools, and who can answer |
| `src/demo` | The first scene and the demo that needs no key |
| `src/studio` | The state of the page and its panels |
| `src/trial` | Free messages paid by the owner of the site, off by default |

The script is the only source of truth.
Everything on the screen comes from running it.

## The free trial

It is off, and its route answers 404.
The page finds that out with the first message, and asks the visitor to connect an account instead.
These variables of the server turn it on:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_FREE_TRIAL` | `on` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | An Upstash Redis, which counts |
| `FREE_TRIAL_PER_PERSON` | Requests a day from one address, 20 if not set |
| `FREE_TRIAL_PER_DAY` | Requests a day from everyone, 300 if not set |
| `FREE_TRIAL_DOLLARS_PER_MONTH` | 18 if not set |

On Vercel it pays through the AI Gateway with the token of the project, so there is no key to keep.
Elsewhere, `VERCEL_OIDC_TOKEN` can hold a key of the gateway.

One message takes about four requests, and a person has one request at a time.
A conversation has at most 55 KB of text, 5 images and 180 KB in total.
Before it gets there, the page starts a shorter one with what was said, the script as it is and the last picture.
That keeps the most expensive request at 2 cents, so a day cannot cost more than 6.11 dollars.
Each request reserves those 2 cents before it starts, and gives back what it did not spend.
The trial closes when it cannot count.

## Test it

```bash
npm test -w apps/playground
npx playwright install chromium
npm run build -w apps/playground && npm run test:e2e -w apps/playground
```

[tests/README.md](tests/README.md) lists what can go wrong and which test covers it.
