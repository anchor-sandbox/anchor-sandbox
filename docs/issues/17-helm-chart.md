# Helm chart

**Complexity:** Medium

## Context

Teams that run their own copy of the hosted demo on Kubernetes need a chart.

## Current behaviour

There is a Dockerfile and `docs/DEPLOYMENT.md`, but no Kubernetes manifests.

## What done looks like

- `deploy/helm/anchor-sandbox` with values for the public URL, secrets (as Kubernetes secrets), PostgreSQL connection, resources and a health probe on `/health`.
- `ANCHOR_SANDBOX_TRUST_PROXY_HOPS` set to match the ingress.
- CI lints the chart and installs it in kind.
- Tests added, documentation and `/docs` updated, `CHANGELOG.md` entry under Unreleased.
- Testnet only; no secrets or real personal data.

## Files to look at

- `Dockerfile`
- `docs/DEPLOYMENT.md`
- `.env.example`

## How to test it

`helm lint` and an install in kind in CI, followed by a request to `/health`.

Run the full checks from `CONTRIBUTING.md` before opening the pull request.
