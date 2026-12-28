# How to deploy Alchemesh (HTTP, Docker, Cloud, and Sandboxes)

Use this guide to run Alchemesh as a headless HTTP microservice (`alchemesh-server`), deploy the `FROM scratch` container to cloud providers (AWS, Cloudflare Containers, Google Cloud Run, Fly.io), or package static Linux `musl` binaries for AWS Lambda and air-gapped sandboxes.

`alchemesh-server` is excluded from Cargo's `default-members` so core CLI/MCP builds stay minimal. It disables host filesystem access (`allow_fs_import = false`), caps script size (`max_statements = 1024`), enforces a `16 MiB` body limit, and processes jobs across a bounded worker pool.

## Option A: Build and run `alchemesh-server` natively with Cargo

Build with `--profile static-release` (full LTO, single codegen unit, stripped symbols) or `--release`:

```bash
cargo build --profile static-release -p alchemesh-server
./target/static-release/alchemesh-server --bind 127.0.0.1:8080 --workers 4
```

You can also configure bind address and worker count through environment variables:

```bash
ALCHEMESH_BIND=0.0.0.0:8080 ALCHEMESH_WORKERS=4 ./target/static-release/alchemesh-server
```

The server keeps the terminal. From another one, verify that it is live:

```bash
curl -s http://127.0.0.1:8080/health
```

Expected response:

```json
{"status":"ok","version":"0.4.8-dev","workers":4}
```

## Option B: Deploy the `FROM scratch` Docker image (AWS, Cloudflare, Cloud Run, Fly.io)

The repository [`Dockerfile`](https://github.com/tupizz/alchemesh/blob/main/Dockerfile) builds static `musl` binaries (`alchemesh-server` and `alchemesh` using `--profile static-release`) and copies them into `FROM scratch` (about 8 MB on arm64 and 9.5 MB on x86_64) with `ALCHEMESH_BIND=0.0.0.0:8080` and port `8080` exposed:

```bash
docker build -t alchemesh-server .
docker run --rm -p 8080:8080 -e ALCHEMESH_WORKERS=4 alchemesh-server
```

Because the container requires zero GPU and ~15 MB RAM, it deploys directly to **AWS ECS/Fargate/App Runner**, **Cloudflare Containers**, **Google Cloud Run**, **Azure Container Apps**, **Fly.io**, **Railway**, and **Render**.

## Option C: Static Linux binaries & offline sandboxes (AWS Lambda, ChatGPT VM)

There is no release to download yet, so make the files in your clone.
The `Dockerfile` builds them, and `--output` copies the static `alchemesh` and `alchemesh-server` to the folder `dist`:

```bash
docker build --platform linux/amd64 --output dist .
```

For AWS Lambda Graviton and other `aarch64` machines, write `linux/arm64`.

The offline kit is one file with `alchemesh`, [`sandbox/alchemesh.py`](https://github.com/tupizz/alchemesh/blob/main/sandbox/alchemesh.py) and `SKILL.md`:

```bash
zip -j alchemesh-sandbox-linux-x86_64.zip dist/alchemesh sandbox/alchemesh.py skills/alchemesh/SKILL.md
```

[`server-release.yml`](https://github.com/tupizz/alchemesh/blob/main/.github/workflows/server-release.yml) makes the same files, and a static `alchemesh-mcp`, for a release.

For **AWS Lambda**:
- *Node.js runtime:* [install the package from a clone](embed-wasm-js.md#install-the-package) (architecture-independent WASM, fits a 128 MB Lambda).
- *Python runtime:* bundle the offline kit (or place `alchemesh` in a Lambda Layer at `/opt/bin/alchemesh`) and `import alchemesh`.
- *Container / Custom runtime:* deploy `Dockerfile` with AWS Lambda Web Adapter (`AWS_LWA_PORT=8080`).

For **agent VMs (`boat.dev`, Modal, E2B, Daytona, Colab)**: clone this repository and run `node bin/alchemesh.mjs` or `cargo build --release`, or use the static program directly.

## Evaluate a script and receive a binary mesh or render

Send `POST /v1/eval` with `format` set to `"glb"`, `"obj"`, `"stl"`, `"3mf"`, `"step"`, `"png"`, or `"svg"` to receive binary output plus `X-Alchemesh-*` invariant headers:

```bash
curl -sS -D - http://127.0.0.1:8080/v1/eval \
  -H 'Content-Type: application/json' \
  -d '{
    "code": "p = box(40, 20, 6) | cut(cyl(5, 10)) | bevel(vertical, 1.5)",
    "unit": "mm",
    "strict": true,
    "format": "glb"
  }' \
  -o bracket.glb
```

Inspect the response headers for geometry telemetry:

- `X-Alchemesh-Exec-Ms`: server-side execution time in milliseconds.
- `X-Alchemesh-Watertight`: `true` or `false`.
- `X-Alchemesh-NonManifold`: count of non-manifold edges.
- `X-Alchemesh-Verts` / `X-Alchemesh-Faces`: output vertex and face counts.
- `X-Alchemesh-Omitted-Parts`: how many parts are not in the file. Without `part`, the file has the last part of the script. Send `"scene": true` to get all of them.

Set `"format": "json"` (the default) when you want the same JSON as `alchemesh eval --json`, or `"format": "text"` for plain-text observations.

## Pass external meshes safely without host disk access

Because `alchemesh-server` sets `allow_fs_import = false`, `load("...")` only reads keys supplied in the request's `assets` base64 map.
Here `input.glb` is any GLB of yours, or the `bracket.glb` from the previous request:

```bash
MESH_B64=$(base64 < input.glb | tr -d '\n')
curl -sS http://127.0.0.1:8080/v1/eval \
  -H 'Content-Type: application/json' \
  -d "{
    \"code\": \"p = load(\\\"input.glb\\\") | decimate(ratio=0.5)\",
    \"format\": \"glb\",
    \"assets\": { \"input.glb\": \"$MESH_B64\" }
  }" \
  -o lod.glb
```

For single-asset cleanup without writing a script, call `POST /v1/process`:

```bash
curl -sS http://127.0.0.1:8080/v1/process \
  -H 'Content-Type: application/json' \
  -d "{
    \"asset_base64\": \"$MESH_B64\",
    \"input_format\": \"glb\",
    \"output_format\": \"glb\",
    \"yup\": true,
    \"center_z0\": true,
    \"decimate\": 0.5
  }" \
  -o cleaned.glb
```

## Handle concurrency and backpressure in production

- Worker count defaults to `available_parallelism().clamp(1, 8)` and can be tuned up to `64` via `--workers` or `ALCHEMESH_WORKERS`. A value that is not a whole number stops the server with exit code 2, and so does an unknown option.
- The request queue is bounded to `workers * 8` pending jobs. When saturated, `alchemesh-server` immediately returns `503 Service Unavailable` with JSON error `"worker queue saturated"` so an upstream load balancer can shed load or retry.
- Do not send `Transfer-Encoding: chunked` requests; `alchemesh-server` requires `Content-Length` and returns `501 Not Implemented` for chunked bodies.
- Place `alchemesh-server` behind a TLS-terminating reverse proxy (such as Caddy, nginx, or Envoy) when exposing it beyond loopback.

## Related references

- [Reference: MCP, JS/TS, and HTTP APIs](../reference/apis.md)
- [Explanation: Architecture](../explanation/architecture.md)
