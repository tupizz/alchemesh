#!/usr/bin/env python3
"""Check Alchemesh binary-size and MCP tool-list schema budgets (#191).

Runs cleanly with Python stdlib only (optional `tiktoken` if installed).
Exits non-zero if any checked artifact exceeds its configured ceiling.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

# Current re-baselined regression ceilings (see CONTRIBUTING.md & #191).
DEFAULT_MAX_NATIVE_BYTES = 4_500_000   # ~4.3 MiB unstripped release binary
DEFAULT_MAX_WASM_BYTES = 3_200_000     # ~3.05 MiB optimized wasm bundle
DEFAULT_MAX_RIG_WASM_BYTES = 120_000    # the module that a page loads at the first drag
DEFAULT_MAX_PERSON_WASM_BYTES = 141_000 # the module that a page loads with its first person
DEFAULT_MAX_PERSON_BYTES = 600_000     # the body that a page loads with its first person
DEFAULT_MAX_MCP_TOOLS = 4
DEFAULT_MAX_MCP_SCHEMA_BYTES = 4_200   # compact JSON of `tools` array (baseline 3,767 B / ~1,241 o200k tokens)
DEFAULT_MAX_PRINT_MCP_SCHEMA_BYTES = 1_900  # the same, of `alchemesh-print --mcp`


def check_file_size(label: str, path: Path, max_bytes: int) -> bool:
    if not path.is_file():
        print(f"ERR: {label} not found at {path}", file=sys.stderr)
        return False
    size = path.stat().st_size
    status = "OK" if size <= max_bytes else "FAIL"
    print(f"{status}: {label}: {size:,} B (limit {max_bytes:,} B)")
    return size <= max_bytes


def check_mcp_tools(label: str, command: list[str], max_bytes: int) -> bool:
    mcp_bin = Path(command[0])
    if not mcp_bin.is_file():
        print(f"ERR: {label} binary not found at {mcp_bin}", file=sys.stderr)
        return False
    req = (
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        + "\n"
        + json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        + "\n"
    )
    proc = subprocess.run(
        command,
        input=req.encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=15,
        check=False,
    )
    tools = None
    for line in proc.stdout.decode("utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        if msg.get("id") == 2 and "result" in msg:
            tools = msg["result"].get("tools")
            break
    if not isinstance(tools, list):
        print(f"ERR: failed to read tools/list from {mcp_bin}", file=sys.stderr)
        return False

    compact = json.dumps(tools, separators=(",", ":"))
    schema_bytes = len(compact.encode("utf-8"))
    tok_note = ""
    try:
        import tiktoken  # type: ignore

        enc = tiktoken.get_encoding("o200k_base")
        tok_note = f", {len(enc.encode(compact))} o200k tokens"
    except Exception:
        pass

    ok = len(tools) == DEFAULT_MAX_MCP_TOOLS and schema_bytes <= max_bytes
    status = "OK" if ok else "FAIL"
    print(
        f"{status}: {label} tools/list: {len(tools)} tools (expected {DEFAULT_MAX_MCP_TOOLS}), "
        f"{schema_bytes:,} B (limit {max_bytes:,} B{tok_note})"
    )
    return ok


def main() -> int:
    ap = argparse.ArgumentParser(description="Check Alchemesh size & MCP token budgets.")
    ap.add_argument("--native", type=Path, help="Path to release alchemesh CLI binary")
    ap.add_argument("--wasm", type=Path, help="Path to wasm/alchemesh.wasm")
    ap.add_argument("--rig-wasm", type=Path, help="Path to wasm/alchemesh-rig.wasm")
    ap.add_argument("--person-wasm", type=Path, help="Path to wasm/alchemesh-person.wasm")
    ap.add_argument("--person", type=Path, help="Path to assets/person/person.bin")
    ap.add_argument("--mcp", type=Path, help="Path to alchemesh-mcp binary")
    ap.add_argument("--print-mcp", type=Path, help="Path to alchemesh-print binary, whose MCP tools are measured")
    ap.add_argument("--max-native-bytes", type=int, default=DEFAULT_MAX_NATIVE_BYTES)
    ap.add_argument("--max-wasm-bytes", type=int, default=DEFAULT_MAX_WASM_BYTES)
    ap.add_argument("--max-mcp-bytes", type=int, default=DEFAULT_MAX_MCP_SCHEMA_BYTES)
    args = ap.parse_args()

    ok = True
    checked = 0
    if args.native:
        checked += 1
        ok &= check_file_size("native alchemesh", args.native, args.max_native_bytes)
    if args.wasm:
        checked += 1
        ok &= check_file_size("wasm/alchemesh.wasm", args.wasm, args.max_wasm_bytes)
    if args.rig_wasm:
        checked += 1
        ok &= check_file_size("wasm/alchemesh-rig.wasm", args.rig_wasm, DEFAULT_MAX_RIG_WASM_BYTES)
    if args.person_wasm:
        checked += 1
        ok &= check_file_size("wasm/alchemesh-person.wasm", args.person_wasm, DEFAULT_MAX_PERSON_WASM_BYTES)
    if args.person:
        checked += 1
        ok &= check_file_size("assets/person/person.bin", args.person, DEFAULT_MAX_PERSON_BYTES)
    if args.mcp:
        checked += 1
        ok &= check_mcp_tools("alchemesh-mcp", [str(args.mcp)], args.max_mcp_bytes)
    if args.print_mcp:
        checked += 1
        ok &= check_mcp_tools("alchemesh-print", [str(args.print_mcp), "--mcp"], DEFAULT_MAX_PRINT_MCP_SCHEMA_BYTES)

    if checked == 0:
        default_wasm = Path("wasm/alchemesh.wasm")
        if default_wasm.is_file():
            ok &= check_file_size("wasm/alchemesh.wasm", default_wasm, args.max_wasm_bytes)
        else:
            print("No targets specified and wasm/alchemesh.wasm not found.", file=sys.stderr)
            return 2

    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
