# Multi-stage minimal headless Alchemesh HTTP microservice (< 5 MB final scratch image)
FROM rust:1.83-alpine AS builder
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY grammar ./grammar
RUN RUSTFLAGS="--remap-path-prefix=/root=/home -C target-feature=+crt-static" \
    cargo build --locked --profile static-release -p alchemesh-server -p alchemesh-cli

FROM scratch
COPY --from=builder /src/target/static-release/alchemesh-server /alchemesh-server
COPY --from=builder /src/target/static-release/alchemesh /alchemesh
ENV ALCHEMESH_BIND=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["/alchemesh-server"]
