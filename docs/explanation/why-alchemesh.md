# Why Alchemesh exists

Alchemesh lets a person or a program make a part, check its shape and export it from the same script.
For example, this plate should have one hole through its center.

```alchemesh
plate = box(4, 2, 0.4) | cut(cyl(0.5, 1))
```

Save the line as `plate.alchemesh` and run `alchemesh eval --strict --out plate.glb plate.alchemesh`.

## A face has a name

Cutting the hole splits the top of the plate into several faces.
The index of a face can change when you change the cut.
With [a selector](../reference/language-and-formats.md#semantic-selectors) such as `top`, you can give the whole top a steel finish by adding `| mat("steel", faces="top")` to the line.

## Each edit checks the solid

In strict mode the engine [checks the result](../reference/language-and-formats.md#invariant-metrics-meshinvariants) after each edit.
For the plate, `WT=ok NM=0 B=0` means the hole has closed walls and the mesh has no non-manifold or open edges.
A cut that stops halfway can pass those checks too.
For this single shell, `g=1` confirms that the hole goes all the way through.

## A failed edit leaves the previous plate in place

In a session, if a new cut fails, you can correct it and try again on the same plate.
Before the edit, the engine [saves the part map and scene settings](architecture.md#inside-the-transactional-kernel).
Saving a step takes more work as you add parts, but the two steps share the vertex and face arrays of each mesh.
Even a finely detailed plate needs only one entry in the map.

## A text report after each edit

The [CLI](../reference/cli.md) prints `size=[4.00,2.00,0.40]` alongside the checks for the plate.
A person or an agent can read that line to confirm that the cut left the outside dimensions alone.
The [local MCP server](../how-to/connect-ai-agents.md) also reports changes as text, so an agent can save the preview for when it needs to see the finish.

## What a client loads

A browser downloads the engine, and an MCP client loads the tool descriptions.
Each tool description takes room in the model's context on every turn, so the local server has only four tools and gives the rest when the agent asks with `inspect`.
The [size limits](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#budgets) apply to both.
The [architecture guide](architecture.md) explains which parts ship separately.

## Earlier experiments

The [benchmarks](https://github.com/tupizz/alchemesh/blob/main/docs/EXTENDED_BENCHMARK_REPORT.md) and [verification results](https://github.com/tupizz/alchemesh/blob/main/docs/VERIFICATION_REPORT.md) come from Sculta, the project Alchemesh grew out of.
The [archive](../README.md#archived-benchmark-and-engineering-reports) lists the other studies from that period.
