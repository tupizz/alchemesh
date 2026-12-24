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
| `src/viewer` | Draws the parts and lets a person pick them |
| `src/agent` | The conversation with Claude and its tools |
| `src/demo` | The first scene and the demo that needs no key |
| `src/studio` | The state of the page and its panels |

The script is the only source of truth.
Everything on the screen comes from running it.

## Test it

```bash
npm test -w apps/playground
npx playwright install chromium
npm run build -w apps/playground && npm run test:e2e -w apps/playground
```

[tests/README.md](tests/README.md) lists what can go wrong and which test covers it.
