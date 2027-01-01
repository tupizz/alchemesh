# Why Alchemesh exists

Alchemesh lets a person or a program make a part, check its shape and export it from the same script.
For example, this plate should have one hole through its center.

```alchemesh
plate = box(4, 2, 0.4) | cut(cyl(0.5, 1))
```

Run it with `alchemesh eval --strict --out plate.glb` and read the line for `plate`.
The dimensions should be `size=[4.00,2.00,0.40]`.
For this single closed shell, `g=1` means there is one tunnel.
A shallower cut could leave a perfectly closed part with no tunnel.
That is why it helps to check the shape as well as `WT=ok`.

## Changing a part

A cut can split a face and change its index.
A selector such as `top` lets the script refer to the face by its role.
[The language reference](../reference/language-and-formats.md) describes the selectors for each operation.

In a session, a failed strict edit restores the previous scene.
A checkpoint also lets you go back after a successful edit.
Snapshots keep references to unchanged meshes, so a change to the plate can leave the rest of an assembly in place.

## Running from a terminal or an agent

The [CLI](../reference/cli.md) works with files and standard input.
The [local MCP server](../how-to/connect-ai-agents.md) keeps the scene between calls.
An agent can inspect one part, ask for the syntax of a group of operations or export a preview.

A browser downloads the engine, and an MCP client loads the tool descriptions.
The [size limits](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#budgets) apply to both.
The [architecture guide](architecture.md) explains which parts ship separately.

## Earlier experiments

The [benchmarks](https://github.com/tupizz/alchemesh/blob/main/docs/EXTENDED_BENCHMARK_REPORT.md) and [verification results](https://github.com/tupizz/alchemesh/blob/main/docs/VERIFICATION_REPORT.md) come from Sculta, the project Alchemesh grew out of.
The [archive](../README.md#archived-benchmark-and-engineering-reports) lists the other studies from that period.
