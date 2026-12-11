#!/bin/sh
# Self-host start (selfhost/docker-compose.yml): apply pending migrations, then
# run the server. Opt-in through the compose `command`: the image's default CMD
# stays `node server.js` because a Kubernetes deployment migrates in an init
# container. migrate.mjs takes an advisory lock, so several
# replicas starting at once is safe.
set -e
node scripts/migrate.mjs
exec node server.js
