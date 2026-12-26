# One sentence, one scene

Four AI models got the same instructions and the same five sentences, and wrote a script for each one.
This folder has what they got, what they wrote, and what it cost.
The picture in the [README](../../README.md#one-sentence-one-scene) shows three of the sentences.

## What they got

| Name | Sentence |
|---|---|
| `bakery` | uma padaria de esquina com vitrine, toldo e duas bicicletas |
| `island` | a low poly island with palm trees, a hut and a treasure chest |
| `table` | a round table with four chairs and a teapot |
| `garden` | a small japanese garden with a pond, stones and a wooden bridge |
| `desk` | a gaming desk setup with two monitors, a keyboard, a mouse and a gaming chair |

[`instructions.md`](instructions.md) is the whole text that came before the sentence.
It was a draft of [the one that the playground uses](../../apps/playground/src/agent/prompt.ts).
Each AI model could write a script, change it, measure its parts, and look at a picture of the scene.

GPT-6.1 Terra and Mistral 5 Flash made the island, the table and the desk twice.
Every other scene is a single try.

## Results

| AI model | Thinking | Score, out of 10 | Price of a scene | Time to write it |
|---|---|---:|---:|---:|
| Sonnet 5.6 | medium | 8.7 | 18 cents | about 1 minute |
| Mistral 5 Flash (preview) | high | 7.2 | 1.9 cents | about 2 minutes |
| GPT-6.1 Terra | medium | 6.0 | 2.8 cents | about 40 seconds |
| Haiku 5.5 | medium | 3.3 | 0.5 cents | about 30 seconds |

Measured on 25 December 2026.
Prices are in US cents, at list price, and the time is only the time of the AI model.
Each number is the mean of the five sentences.

The score of each sentence:

| AI model | `bakery` | `island` | `table` | `garden` | `desk` |
|---|---:|---:|---:|---:|---:|
| Sonnet 5.6 | 9.0 | 8.5 | 8.9 | 8.5 | 8.6 |
| Mistral 5 Flash | 7.3 | 7.1 | 7.6 | 7.3 | 6.6 |
| GPT-6.1 Terra | 6.3 | 5.1 | 6.1 | 6.5 | 6.0 |
| Haiku 5.5 | 3.5 | 2.5 | 4.8 | 2.5 | 3.1 |

[`results.json`](results.json) has the price, the time, both scores and the words of both judges for each scene.

## How far to trust the scores

- Each scene had two judges, and both were Claude Opus 5.6.
  It comes from the same company as Sonnet and Haiku, and no person gave a score.
- The judges saw numbered pictures and did not know the AI model.
  The same sheets had scenes of other AI models, which are not here.
- On the scale, 2 is hard to recognise and 8 is good enough to show to friends.
- The two judges differ by 0.2 points on average, and by 0.6 at most.
- Two tries of the same sentence differ by 0.3 points on average, and by 0.7 at most.

## Build one of them

Run this in the root of the repository:

```bash
node bin/alchemesh.mjs eval bench/one-sentence/scripts/island-sonnet-5.6-1.alchemesh \
  --scene --render island.png --view iso --out island.glb
```

The number at the end of a name is the try.
The picture in the README is from the viewer of the playground, so its camera and its light are different.
`garden-sonnet-5.6-1` needs `--no-strict`, because its stones overlap.
