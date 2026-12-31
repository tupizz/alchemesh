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

The editor is at `/` and the presentation at `/about`.
Only alchemesh.dev shows the presentation at `/`, and its editor is at editor.alchemesh.dev.

## Let an agent into the open scene

Choose **Connect**, then **Claude Code, Codex or another agent**, and paste the line to an agent that has the npm server of this checkout.
No restart and no flag are needed: `inspect` takes the code as `editor`, and from then on its tools work in the open scene.
What they do there is in the next section.
The name beside the message box is the agent, and one click on it ends the pairing.
On a phone the name stands beside the tabs, and the cross ends it.

- `src/pairing/page.ts` is the end of the page, `bin/editor-pairing.mjs` the end of the agent, and `src/pairing/server.ts` passes sealed messages between them at `/api/agent`.
  It keeps none and cannot read them.
- The code proves once that the two belong together.
  The keys come from two fresh key pairs (`lib/pairing.mjs`), so the code opens nothing afterwards.
- The page makes the code by itself, and connects when the person takes it: with the button, with a copy by hand, or when they leave the window to type it.
  Whoever only looks asks nothing of the server. An agent that is faster than its page waits for it for five seconds.
- Each request has the time of the last answer of the page, and the page does nothing for one that comes more than a minute late.
- A code lasts 10 minutes, and a pairing ends after 30 minutes without a message, after 8 hours, or when the page is closed, reloaded or goes to another project.
- When the page and its agent are on the same server, their messages do not go through Redis.
- `src/pairing/budget.ts` adds up the commands and bytes that pairings ask of Redis in a day and the hours that they are connected, for all of them and for each address.
  An address that used its share stops until the next day, and the others go on.
  The share is a little more than a day of one person takes, and it takes four addresses to stop new pairings for everybody.
  At the first line for all, no new pairing starts, and at the second one all of them end, so that shared scenes and free messages always have theirs.
  A page or an agent that is away at that moment hears the reason when it is back: Redis keeps it for 30 minutes.
  Previews count in the same budget as the site.
- A server is paid for as long as one connection is open on it, so `src/held.ts` writes in the log how many shared it. The line names nobody.
- People behind one address, such as an office, share its limits: three pages, 60 connections, 1,800 calls and 200 MB in an hour, and the share of the day.
  Somebody there who asks for things that do not exist does not stop an agent that works.
  Somebody there who has the three pages, or opened all the connections, keeps the next page of the network out, but not one that works.
  Somebody there who works with an agent of their own all the time can use up the calls of the hour or the share of the day, and then the others wait too.
- `IS_PUBLIC` in `src/pairing/limits.ts` is the switch.
  While it is off, only a page on this computer offers the pairing, and the route of a public site answers 404.
  Even when it is on, only the address of the editor offers it, and a preview does not.
- Shared scenes, the native MCP server and the MCP server at mcp.alchemesh.dev do not have it.

## Edit one local project from MCP

Use Node 22 or later and a local checkout.
After `npm ci`, start the playground on this computer.

```sh
npm run build -w apps/playground
npm start -w apps/playground -- --mcp -p 3000
```

In a separate stdio client, use the command below with an existing private output directory.

```sh
node /absolute/path/to/alchemesh/bin/alchemesh-mcp.mjs --editor=3000 --root /absolute/path/to/output
```

Open http://127.0.0.1:3000, and edit a local project.
Choose **Connect** (or the connection icon), then **Connect project to MCP**.
Pick the new `.alchemesh-link` file in the output directory.
Keep that file private.
The server removes it on pairing and accepts it only once.

- Call `inspect` for the script, its revision, the parts with their sizes, and the selection.
  `inspect` with `part` gives the statements of one part, or of one number such as `slope`.
- Call `inspect` with `view` for a picture.
  `screen` is what the person sees, from their camera and without the handles, and `front`, `iso` or `quad` are views of the whole scene.
  With `part` too, a named view shows that part from near.
- Call `eval` with statements in `code` and the revision that you read.
  `slope = 0.05` takes the place of the statement with that name, a new name is a new part, and `del("stone")` takes one away.
  For a line without a name, such as a `light(...)`, put its exact text in `replace`.
- What the person changed since that revision stays.
  When both changed the same statement, `eval` is refused with the text of now, and the scene stays as it is.
  A script with an error is refused too, and the page never shows it.
- Call `tx` with `action: "undo"` to take back your last change, or add the revision that `eval` gave you to take back an earlier one.
  What came after it stays, and so does everything that the person did.
- Call `export` with `paths: ["mug.glb"]` for a new scene file up to 5 MiB.

The paired mode uses the running editor's engine, and each change is also one step in the undo of the person.
Only the local launcher with `--mcp` accepts the connection, on its existing loopback port.
The hosted playground and native MCP do not support this way of pairing.
Shared rooms are out of scope.
Reloading the same tab can restore the connection and selection for 15 seconds, with the saved script and a fresh undo history, so the agent has to call `inspect` again.
Click **MCP ×** or change projects to disconnect.
Restart the stdio session to pair again.
Without `--editor`, the server keeps its independent scene and normal tools.

## Where things are

| Folder | What it owns |
| --- | --- |
| `src/engine` | Runs a script in the worker and returns its parts |
| `src/language` | Reads and changes the text of a script |
| `src/files` | Turns a file that somebody drops into lines of the script |
| `src/viewer` | Draws the parts and lets a person pick, move, turn and scale them |
| `src/agent` | The conversation with a model, its tools, and who can answer |
| `src/demo` | The first scene, and the demos that need no key |
| `src/studio` | The state of the page and its panels |
| `src/video` | What a person chooses for a video, its colours and its file |
| `src/projects` | What this browser keeps: each scene that somebody changed, its name, its picture and its earlier versions |
| `src/addresses.ts` | The two names of the site, and what each of them shows |
| `src/handover` | Copies the projects of alchemesh.dev to the editor, which has an address of its own |
| `src/trial` | Free messages paid by the owner of the site, off by default |
| `src/room` | Shared scenes: what the page and the server say to each other, and both sides of it |
| `scripts/serve.mjs` | Runs the page outside Vercel, with shared scenes |

The script is the only source of truth.
Everything on the screen comes from running it.

## Actions, tips and words

`src/studio/commands.ts` is one table of everything that a person can do with a click or a key.
The buttons, the keys, the tips and the search (`Cmd+K` or `Ctrl+K`) read it, so a new action is one entry there.
A tip follows anything with `data-command`, or with `data-tip` and a label of its own.

What the page says about an operation of the language comes from `docs/reference`, which the build reads, and from the engine.
An operation without a sentence there has none in its tip.

The script is closed at the first visit, and `Cmd+B` or `Ctrl+B` opens it over the chat.
This browser remembers that it is open.
While it is closed, `src/studio/Said.tsx` tells its errors on the scene, and `src/studio/plain.ts` turns the warnings of the engine into words for somebody who does not write code.

A click on "+" opens the shapes of `src/language/parts.ts` as pictures, and `Shift+A` looks for one by its name.
A new shape needs its line there, its command in `src/studio/commands.ts`, and its picture, which comes from the built page:

```bash
npm run build -w apps/playground
npm run shape-pictures -w apps/playground -- ring    # without a name, all of them
```

## Scripted demos

A demo is a list of requests with answers that were written in advance.
The page plays them through the same code as a live conversation, and the engine builds the scene.

To add one, write a file in `src/demo` as the others are, and a line in `src/demo/demos.ts`.
Every number in an answer needs a claim in `proof`, which a test gives to the engine.
Then take its picture, which plays the demo in the built page:

```bash
npm run build -w apps/playground
npm run demo-pictures -w apps/playground -- camper-van    # without a name, all of them
```

## Pictures in a conversation

`src/files/reference.ts` makes the picture of a person ready: it is drawn anew, which drops what the camera wrote into the file, in one size for own accounts and three for the free trial.
`src/agent/conversation.ts` keeps them in the first message when the conversation starts again.
On the free trial at most three share 45,000 bytes, which leaves room for the longest text and the heaviest look at the scene within the 180 KB of a request.

## When a conversation goes wrong

“Download the conversation” is in the window of the conversation and in the search.
The page keeps every request in its memory for that file, also the ones that failed and those from before the conversation started again.
`src/agent/record.ts` has its shape, and leaves out keys, tickets and the codes of shared scenes.

```bash
node scripts/conversation.mjs alchemesh.conversation.json                          # what happened, what failed and why, where the time went
node scripts/conversation.mjs alchemesh.conversation.json --replay answers.json    # the answers, for a test that repeats it without a model
```

The second file has each message with its answers.
`replay` in `src/agent/replay.ts` plays them, and `willAnswer` in `tests/e2e/fake-claude.ts` also plays the requests that a service refused.

## Projects

A scene is kept in IndexedDB with the first change, and again with every one after it.
Someone who only looks leaves nothing behind.

- **One page for each project.** A page that keeps a project holds a [lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) with its name.
  Another tab opens something else, because two pages with the same project would undo each other's work.
- **The last letters.** One change is written at a time. A page that goes away before the disk has the last one leaves it in `localStorage`, and the next page writes it.
- **The build of the engine** that made the last scene is kept with the script. Nothing reads it yet.
- **A shared scene** is kept with the code to edit it, so the list leads back into it. When it is gone, the script as it was here opens.
- **The conversation** is only kept when the person turns that on for a project: the last whole messages, the parts they were about and who got them.
- When the browser cannot keep a change, the page says "Not saved" and goes on. Without IndexedDB there are no projects.

### Earlier versions

The second half of the list of projects has the earlier scenes of the open one.
A click puts one in the place of the scene of now, as one step to undo, and the scene of now becomes a version first.
The camera stays where it is, unless less than half of what it showed would be left. Then it frames the whole scene.

- **When.** Before and after each answer that changes the scene, before a paste over the whole script, before going back, when the list opens, and when a project opens.
  Work by hand makes one when the scene rests and the last one is two minutes old: a mistake costs no more than that, and the list does not fill with every key.
  The same script is there only once.
- **An error.** A script that does not run makes a version only when something is about to replace it. It has the last picture and a mark over it.
- **How many.** A project has up to 100 versions and 20 MB: their scripts, their pictures and the files that only they load. The oldest leaves first, and the one just kept leaves last.
- **A full disk.** The older half of all versions leaves, until the scene of now fits.
- **Where.** `alchemesh.versions` is a database of its own, so a page from before it still opens the projects. Nothing opens it before the first version.
  A version whose project is gone goes too, unless a page still has that project.

## Files

A model, a drawing or a font that somebody drops on the page becomes a line of the script, beside the scene.
A drawing that says how large it is on paper has that size in an empty project.
One that does not say it gets a size that a person can see, about half a metre, and so does a font.
The engine reads the file in the page, and no server gets it.
Each project has its own, and the disk keeps it while the script or an earlier version names it.
A copy of a project gets the files too.
The page also holds up to 256 MB of the files of projects that are not open in its memory.
Over that, it lets go of the ones that were open longest ago, and reads them from the disk when somebody opens them again.
In a browser that keeps no files, the page asks for them again.
A link and a shared scene have only the script, so who opens them is asked for the file, by its name.
Whoever gives a link its file has the scene in their projects from then on, so the page asks once.
A shared scene still waits for the first change.

## Videos

"Download", then "Video", writes a scene with `animate(...)` as an MP4 with H.264, in the browser.
While the panel is open, the 3D view shows the picture of the video, drawn by the code that draws the file.

- **Every frame is drawn for its own second**, and not taken from the screen, so a slow computer makes the same video.
  A scene of `s` seconds has `s` times the frames per second, and the last frame comes before the scene starts again.
- **The camera** is one of the script's, or what the person sees. The page reads those of the script in the GLB of the scene, because a run does not give them.
  A lens that changes with time stays as it was at the start.
- **A video has the scene of the click.** The person can change it meanwhile.
- **The encoder** is the one of the browser ([WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API)). A browser without H.264 says so before anything starts.
  [Mediabunny](https://mediabunny.dev) (MPL-2.0) writes the file, and loads with the first video.
- **Another look** is an entry in `src/viewer/looks.ts`, and another shape, size or rate is one in `src/video/setup.ts`.

The whole file is in memory until the browser saves it.

## The free trial

It is off, and its route answers 404.
The page finds that out with the first message, and asks the visitor to connect an account instead.
These variables of the server turn it on:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_FREE_TRIAL` | `on` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | An Upstash Redis, which counts |
| `FREE_TRIAL_PER_PERSON` | Messages a day from one address. If not set, 10, or 30 on the days of `src/busy-days.ts` |
| `FREE_TRIAL_PER_DAY` | Messages a day from everyone, 80 if not set |
| `FREE_TRIAL_DOLLARS_PER_MONTH` | 18 if not set |

On Vercel it pays through the AI Gateway with the token of the project, so there is no key to keep.
Elsewhere, `VERCEL_OIDC_TOKEN` can hold a key of the gateway.

A message counts once, however many requests the model needs for it, and a person has one request at a time.
A person is an internet address, so a home or an office shares its messages.
A message that nobody answers, because Claude is overloaded or out of reach, is not counted.
The page says in a header that a request goes on with a message. Anyone can say that, so after the 24 requests that the page makes for one, the next counts as another message.
A conversation has at most 55 KB of text, 5 images and 180 KB in total.
Before it gets there, the page starts a shorter one with what was said, the script as it is and the last picture.
That keeps the most expensive request at 2 cents.
The messages of a person in a day may cost as much as that for each one.
The day of everyone may take one and a half times its even share of what the month has left, which is 0.87 dollars on the first of 31 days.
So a few expensive days do not take the free messages from the rest of the month.
On the days of `src/busy-days.ts` everyone together has more, from a purse of its own in `src/trial/meter.ts`, and the other days keep their shares.
31 full days of 80 messages stay below what a month may cost.
Each request reserves those 2 cents before it starts, and gives back what it did not spend.
An answer whose price is not known keeps them, and so does one that the person stops.
A request that got lost, or that the gateway did not wait for (504), keeps them too, because it may have been charged.
The message is given back, but after about 11 of those the person has spent what their day may cost.
Whoever cannot be counted is not answered.

`vercel.json` lets Vercel stop the function when a person presses "Stop" or closes the page.
Without that, their next message waits until the answer that nobody reads is over.

## Shared scenes

"Invite" puts the scene in a room and copies its link.
Everyone in the room edits the same script, and sees the pointer, the cursor and the selection of the others.
There are no accounts: whoever has the link is in, and a second link only lets people look.

| Variable | Value |
| --- | --- |
| `REDIS_URL`, or `KV_URL` on Vercel | A Redis, which keeps the rooms and connects the servers |
| `ROOMS` | `memory` keeps the rooms in the only server there is. `npm start` and `npm run dev` choose it when it is not set |

Without either, the page has no "Invite".

- **The code** has 128 random bits and comes after the `#` of the link.
  The page sends it in the first message of a WebSocket, so it is in no address, log or `Referer`.
  The link to look carries a hash of the code to edit, and the name of the room in the store is a hash of that one.
- **The text** is a [Yjs](https://github.com/yjs/yjs) document.
  The history of the editor stays in charge of undo, so each person takes back only what they did.
- **Limits**, in `src/room/protocol.ts`: 12 people in a room, where whoever only looks never takes the place of somebody who can edit, 100 KB of script, 30 messages a second from one person.
  A room goes away 30 days after its last use, and at once when someone who can edit deletes it.
- **One internet address**, in `src/allowance.ts`: 120 connections in a minute and 1,500 in an hour, and in the store 15,000 commands and 150 MB in an hour, 30,000 commands and 400 MB in a day.
  Its new scenes and changes may add 20 MB to the store in a day.
  Of the count of visits it gets 150 in a day.
  A school or an office can be one address, and does not reach that in a day of work.
  Each server counts in its own memory, together for the shared scenes and the free trial, so a refusal costs the store nothing.
  A page that is turned away says so, keeps what is written and tries again every minute.
- **Time**, in `src/room/server/hours.ts`: a server is paid for as long as one connection is open on it, so a day has so many hours for all shared scenes, and fewer for one address.
  Near the end nobody new gets in. At the end every connection still lasts until it ends by itself, and then the page keeps what is written and comes back after midnight in UTC.
- **Space**, in `src/room/server/store.ts`: all rooms together take at most 200 MB of the store, which also counts the free trial.
  From 100 MB on, using a room that nobody changed only keeps it for a day from then, and never takes away days that it already has.
  From 160 MB on nobody makes another room, and the ones that are there go on.
  Redis does not say how much the rooms take, so a ledger in it does, and a room asks there before it grows.
- **When Redis refuses**, people go on together, and each page says "Not saved" and why.
  The server tells the pages what the store has for sure, and each one keeps the rest in its project.
  Whoever opens the link again gives it back to the scene, so nothing is lost as long as one of them does.
- **A tab out of sight** leaves the room after 20 seconds and comes back by itself.
- **Cost.** One server writes to Redis once every 3 seconds while someone types, and never otherwise.
  The first time after a room opens costs about 18 commands more, to make the room small and to ask for its space.
  Servers that share a room also send each other at most 5 messages a second, and 1 a second after the first 300.

`next start` cannot open a WebSocket. `scripts/serve.mjs` can, and `npm start` uses it.

## Visits

The site counts how many visits a day has, and in how many of them someone moved a part, sent a message, downloaded or shared.
It keeps one number for each of those and nothing about who it was.
Only a deployment with `VERCEL_ENV=production` counts, in the store of `KV_REST_API_URL`.
Without a store the page works as always.

```bash
vercel env run -e production -- npm run visits -w apps/playground
```

This prints the last 30 days, or as many as `DAYS` says.
The list of names is in `src/visits/names.ts`, and the limit of a day is in `src/visits/visits.ts`.

[app/privacy/page.tsx](app/privacy/page.tsx) tells visitors what goes where.
A change to what the server keeps, or to who gets a message, has to change that page too.

## Test it

```bash
npm test -w apps/playground
npx playwright install chromium
npm run build -w apps/playground && npm run test:e2e -w apps/playground
```

The tests of the shared scenes also use a real Redis: the one in `REDIS_URL`, or a `redis-server` of this machine.
They skip that part when there is none, except in CI.

`npm run speed -w apps/playground` measures the time from the text to the pixels, on a scene with 300 parts.
It needs the build and the browser of the lines above, and a graphics card.

The tests of the videos read the files with `ffmpeg` and `ffprobe`, which have to be on the path.

[tests/README.md](tests/README.md) lists what can go wrong and which test covers it.
