# AnchorSandbox: a fake SEP anchor for wallet testing. Stellar testnet only, unaudited.
#   docker build -t anchor-sandbox .
#   docker run --rm -p 8000:8000 -v anchor-sandbox:/data anchor-sandbox            # testnet
#   docker run --rm -p 8000:8000 anchor-sandbox start --offline                      # no network

# 1. Contracts, built the supported way: `stellar contract build` for wasm32v1-none.
FROM rust:1.100-slim-bookworm AS contracts
# The Stellar CLI binary links against libdbus and libudev.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates libdbus-1-3 libudev1 \
  && rm -rf /var/lib/apt/lists/*
RUN curl -sSfL https://github.com/stellar/stellar-cli/releases/download/v30.1.0/stellar-cli-30.1.0-x86_64-unknown-linux-gnu.tar.gz \
  | tar xz -C /usr/local/bin stellar
WORKDIR /src
COPY rust-toolchain.toml Cargo.toml Cargo.lock ./
COPY contracts ./contracts
RUN stellar contract build

# 2. Web app and CLI bundle, packed exactly as npm users get it.
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /src
COPY . .
COPY --from=contracts /src/target/wasm32v1-none/release/*.wasm ./target/wasm32v1-none/release/
RUN pnpm install --frozen-lockfile
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @anchor-sandbox/web build && pnpm --filter anchor-sandbox build
RUN mkdir /out && cd packages/cli && npm pack --pack-destination /out

# 3. Runtime: the published package and nothing else.
FROM node:22-bookworm-slim
COPY --from=build /out/anchor-sandbox-*.tgz /tmp/
RUN npm install -g /tmp/anchor-sandbox-*.tgz && rm /tmp/anchor-sandbox-*.tgz && npm cache clean --force \
  && mkdir /data && chown node:node /data
USER node
ENV ANCHOR_SANDBOX_HOST=0.0.0.0 \
    ANCHOR_SANDBOX_DATA_DIR=/data \
    NODE_ENV=production
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["anchor-sandbox"]
CMD ["start"]
