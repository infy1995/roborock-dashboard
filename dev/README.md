# Development Home Assistant

A throwaway Home Assistant in Docker for trying the integration (on Windows,
run Docker inside WSL). Nothing is stored in the repository except `config/configuration.yaml`.

To look at the card alone, with made-up data and no account, the
[card demo](../CONTRIBUTING.md#card-demo) is quicker.

Run the commands in the repository root.

On Windows, WSL shuts itself down when nothing runs in it for a short while, and
Docker stops the container with it (`docker ps -a` shows `Exited (0)`, and the
browser says it cannot connect to Home Assistant). While you use the dev Home
Assistant, keep WSL alive, for example with `wsl -- sleep infinity` in a
terminal, or set `vmIdleTimeout=-1` under `[wsl2]` in `%UserProfile%\.wslconfig`.
Adding `restart: unless-stopped` to the service in your own copy of
`dev/compose.yaml` starts it again with Docker.

1. Build the dashboard card (otherwise the integration loads, but the card is
   missing): `(cd card && npm ci && npm run verify)`. This lint-checks, type-checks,
   tests and builds the card. In WSL,
   `bash -l scripts/wsl_card.sh` builds it outside the repository, after linting
   and testing it, and copies the bundle back.
2. Start it: `docker compose -f dev/compose.yaml up -d`, then open
   http://localhost:8123 and finish onboarding.
3. Add the core Roborock integration. This needs your own Roborock account;
   the credentials stay in `dev/config` and are never committed.
4. Add Roborock Dashboard.
5. Add the [card](../docs/card.md#adding-it) to a dashboard and choose the
   vacuum.
6. Stop it when done: `docker compose -f dev/compose.yaml down`.

The integration folder is bind-mounted into `/config/custom_components`, so
edits to the Python code show up after a Home Assistant restart. After building
the card again, reload the browser page bypassing its cache (Ctrl+F5, or turn
the cache off in the developer tools): the address of the card changes only with
the version of the integration.

Never commit `dev/config` contents (tokens, `.storage`). Everything there is
git-ignored except `configuration.yaml`.
