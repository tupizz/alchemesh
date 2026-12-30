# Headless Alchemesh HTTP microservice: two static programs in a scratch image
FROM rust:1.83-alpine AS builder
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY grammar ./grammar
# Musl links statically by default. Asking for it here would also reach serde's procedural macros,
# which cannot be static, and Cargo would refuse to build them.
RUN RUSTFLAGS="--remap-path-prefix=/root=/home -C force-frame-pointers=yes" \
    cargo build --locked --profile static-release -p alchemesh-server -p alchemesh-cli

FROM scratch
COPY --from=builder /src/target/static-release/alchemesh-server /alchemesh-server
COPY --from=builder /src/target/static-release/alchemesh /alchemesh
COPY assets/person /person
COPY assets/letters /letters
ENV ALCHEMESH_BIND=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["/alchemesh-server"]
