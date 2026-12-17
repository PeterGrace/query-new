# query-new Helm chart

Deploys [Query](../../README.md) on Kubernetes: the app, migrations in an init
container, and optionally a small PostgreSQL for evaluation. It covers the same
ground as `selfhost/docker-compose.yml`; [docs/SELF_HOST.md](../../docs/SELF_HOST.md)
describes every environment variable and the security model.

The chart is versioned on its own (`version` in `Chart.yaml`), apart from the
app: `appVersion` is the app release `image.tag` defaults to. Chart changes need
a version bump, and each new version is published as an OCI chart.

## Install

You need a Kubernetes cluster (1.25 or later), Helm 3.8+ (for OCI charts), a
PostgreSQL database (or `postgresql.enabled=true` to try it out), and an
ingress controller that serves HTTPS if users are to reach it.

Generate the two secrets once and keep them: the chart never generates them,
because a generated value changes on every `helm template` or GitOps render,
and a changed `ENCRYPTION_SECRET` makes the stored org secrets undecryptable.

```sh
kubectl create namespace query
kubectl --namespace query create secret generic query-new-secrets \
  --from-literal=AUTH_SECRET="$(openssl rand -hex 32)" \
  --from-literal=ENCRYPTION_SECRET="$(openssl rand -hex 32)" \
  --from-literal=DATABASE_PASSWORD='<the database password>'
```

```yaml
# values.yaml
appUrl: https://query.example.com
secrets:
  existingSecret: query-new-secrets
database:
  host: db.example.internal
  user: querynew
  name: querynew
ingress:
  enabled: true
  className: nginx
  annotations:
    nginx.ingress.kubernetes.io/proxy-buffering: "off"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
  tls:
    - secretName: query-new-tls
      hosts:
        - query.example.com
```

```sh
# From the OCI registry (replace <owner> with the repository owner):
helm install query oci://ghcr.io/<owner>/charts/query-new --version <chart version> \
  --namespace query --values values.yaml
# Or from a checkout:
helm install query ./charts/query-new --namespace query --values values.yaml
```

The first start prints a one-time setup link in the app's log; open it to become
the install's owner:

```sh
kubectl --namespace query logs deploy/query-query-new -c app | grep setup
helm test query --namespace query     # GET /api/health?probe=ready through the Service
```

Rendering fails with an instruction when `appUrl`, `AUTH_SECRET`,
`ENCRYPTION_SECRET` or a database is missing. `appUrl` has no trailing slash;
it sets `APP_URL` and `AUTH_URL`, and the chart sets `AUTH_TRUST_HOST=true`.

## Database

**External (default).** Set `database.host`, `port`, `user`, `name`. The
password (`DATABASE_PASSWORD`) comes from the first of these that is set:

1. `database.existingSecret`, with `database.existingSecretPasswordKey` (default
   `password`, which fits a CloudNativePG `<cluster>-app` Secret and most
   operators);
2. `database.password`, kept in a Secret the chart owns, also when
   `secrets.existingSecret` holds the app secrets (the chart Secret then holds
   only `DATABASE_PASSWORD`);
3. the `secrets.keys.databasePassword` key of `secrets.existingSecret`.

Setting both `database.existingSecret` and `database.password` fails the render,
as does setting none of the three. TLS is on and the
server certificate is verified: point `database.sslCa` at a PEM bundle to trust
(the image ships `/app/certs/rds-global-bundle.pem` for RDS), or set
`database.ssl=false`. To give a full connection URL instead (it overrides the
discrete fields), put it in a Secret and set `database.urlSecret.name` and `.key`.

**Bundled, for evaluation only.** `postgresql.enabled=true` runs one
`postgres:16` pod (pinned by digest) on a PersistentVolumeClaim, with TLS off
inside the cluster. It has no replication, backups or major-version upgrades;
use a managed database or an operator for anything that matters. Set
`postgresql.auth.password`, or `postgresql.auth.existingSecret` (key
`postgresql.auth.existingSecretKey`, default `password`). Set either it or an
external database, not both.

```sh
helm install query ./charts/query-new --namespace query \
  --set appUrl=https://query.example.com \
  --set secrets.authSecret="$(openssl rand -hex 32)" \
  --set secrets.encryptionSecret="$(openssl rand -hex 32)" \
  --set postgresql.enabled=true --set postgresql.auth.password='<choose one>'
```

## Reverse proxy and ingress

These rules come from [docs/SELF_HOST.md](../../docs/SELF_HOST.md#reverse-proxy);
the chart's defaults assume them.

- **Serve HTTPS.** The workbench runs code in the browser with WebContainers,
  which need a secure, cross-origin-isolated page.
- **Pass the isolation headers through.** The app sets
  `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: credentialless`; don't strip them.
- **Stream, don't buffer.** Results arrive over server-sent events: with
  ingress-nginx set `proxy-buffering: "off"` and long `proxy-read-timeout` and
  `proxy-send-timeout` (see the example above).
- **`/mcp` and `/api/health` must not sit behind SSO.** MCP clients use bearer
  tokens and cannot follow a login redirect; probes carry no session.
- **`trustClientIpHeaders` (default `false`).** `true` reads the client IP from
  `X-Real-IP`, else `X-Forwarded-For`, for the per-IP sign-in limits and the MCP
  audit log. Inside a cluster other pods can reach the Service directly and
  forge both, so turn it on only behind an ingress that overwrites them on every
  request, ideally with `networkPolicy.enabled=true`. `helm install` warns when
  it is on without the policy.
- **`AUTH_TRUSTED_HEADER` hands identity to the proxy.** Set it (through `env`)
  only behind an auth proxy that sets the header itself and drops any copy from
  the client, and only with a matching `trusted-header` provider in the org config.

`networkPolicy.enabled=true` (needs a CNI that enforces NetworkPolicy) lets only
the peers in `networkPolicy.ingressFrom` (for example the ingress controller's
namespace) and the `helm test` pod reach the app, and only the app reach the
bundled PostgreSQL. It restricts ingress only; the app's egress (the database,
the LLM provider, your warehouses) is not limited.

## Your own packs

A pack ([docs/PACKS.md](../../docs/PACKS.md)) seeds the org config: sign-in,
connections, LLM, semantic layer and knowledge. The app reads it from disk when
it starts, and stops reading it once an admin saves in Settings.

### In your own image (recommended)

Build a thin image on top of the released one, with your packs copied in, and
point the chart at it. This works for packs of any size and with
subdirectories. Each pack change gets its own image tag, and a new tag rolls the
pods.

```dockerfile
FROM ghcr.io/stackblitz/query-new:0.1.0
COPY packs/ /app/org-packs/
```

```yaml
image:
  repository: registry.example.com/my-org/query
  tag: "0.1.0-packs.1"
packsDir: /app/org-packs   # QN_PACKS_DIR
orgConfigPack: my-org      # a directory under packsDir
```

Packs made of config files (`org.yaml`, `semantic.yaml`, `knowledge.md`,
`evals.yaml`, `roles.yaml`) need nothing more. Every built-in SQL engine is
configured in `org.yaml`. A pack's `evals/` TypeScript runs only under
`npm run eval`, never in this deployment. Only a pack with TypeScript
**connectors** (`connectors/`, for data sources that aren't SQL) needs more:
those are compiled in, so build the image from source with
`--build-arg CONNECTOR_PACK=<pack name>` (and `PACKS_DIR` if your packs live
outside `packs/`; see the root `Dockerfile`).

### From a ConfigMap (no image build)

For a small pack of config files, mount a ConfigMap and point `orgConfigPack`
at the mount path:

```sh
kubectl --namespace query create configmap my-org-pack --from-file=packs/my-org/
```

```yaml
orgConfigPack: /packs/my-org
extraVolumes:
  - name: pack
    configMap:
      name: my-org-pack
extraVolumeMounts:
  - name: pack
    mountPath: /packs/my-org
    readOnly: true
```

Limits of this route:

- **Subdirectories.** A ConfigMap mounts flat, and `--from-file` on a directory
  skips its subdirectories. For a pack with, say, `demo/`, add those files to
  the ConfigMap under flat keys and map them back with `items`:

  ```yaml
  extraVolumes:
    - name: pack
      configMap:
        name: my-org-pack
        items:
          - { key: org.yaml, path: org.yaml }
          - { key: knowledge.md, path: knowledge.md }
          - { key: demo-org.yaml, path: demo/org.yaml }
          - { key: demo-roles.yaml, path: demo/roles.yaml }
  ```

  With `items`, only the listed keys are mounted.
- **Size.** A ConfigMap holds at most 1 MiB. Use the image route for a large
  semantic layer or knowledge file.
- **Changes don't restart the app.** The pack is read at start, and editing the
  ConfigMap doesn't roll the pods: run
  `kubectl --namespace query rollout restart deploy/query-query-new` (the name
  `helm install` printed in its notes)
  (or add a checksum of your ConfigMap to `podAnnotations`).
- **No connectors.** A pack with TypeScript connectors needs the image route.

## Other settings

`ANTHROPIC_API_KEY`, integration credentials and any other variable go in `env`
(plain values), `extraEnv` (`valueFrom`) or `envFrom` (a whole Secret). The init
container gets the same environment as the app.

## Values

Every value is commented in [values.yaml](values.yaml) and checked by
[values.schema.json](values.schema.json), which rejects unknown keys.

| Value | Default | Meaning |
|---|---|---|
| `appUrl` | required | Public URL, no trailing slash; `APP_URL` and `AUTH_URL` |
| `image.repository`, `image.tag` | `ghcr.io/stackblitz/query-new`, the chart's `appVersion` | App image |
| `replicaCount` | `1` | Replicas; migrations and scheduled jobs take advisory locks |
| `secrets.authSecret`, `secrets.encryptionSecret` | required unless `existingSecret` | Inline secrets, rendered into the chart's Secret |
| `secrets.encryptionSecretSecondary` | empty | The old `ENCRYPTION_SECRET`, only while rotating |
| `secrets.existingSecret`, `secrets.keys.*` | empty | A Secret you manage, and its key names |
| `trustClientIpHeaders` | `false` | See above |
| `bootstrapAdminEmail`, `orgConfigPack`, `packsDir`, `orgDataKeys` | empty | `BOOTSTRAP_ADMIN_EMAIL`, `ORG_CONFIG_PACK`, `QN_PACKS_DIR`, `ORG_DATA_KEYS` |
| `dbPool.max`, `dbPool.lockMax` | unset | `DB_POOL_MAX`, `DB_LOCK_POOL_MAX` |
| `database.*` | host empty | External database; `password` or `existingSecret` + `existingSecretPasswordKey`, `ssl`, `sslCa`, `sslRejectUnauthorized`, `urlSecret` |
| `postgresql.*` | `enabled: false` | Bundled evaluation PostgreSQL |
| `env`, `extraEnv`, `envFrom` | empty | More environment |
| `extraVolumes`, `extraVolumeMounts` | empty | More volumes, mounted in both containers |
| `service.*` | ClusterIP, port 80 | The Service |
| `ingress.*` | disabled | Host comes from `appUrl` unless `ingress.host` is set |
| `networkPolicy.*` | disabled | See above; `ingressFrom` is required when enabled |
| `serviceAccount.*` | created, no token mounted | |
| `podSecurityContext`, `securityContext` | non-root uid 1001, read-only root filesystem, no capabilities | `/tmp` and `/app/.next/cache` are emptyDirs |
| `probes.*` | startup up to 5 minutes | Liveness never touches the database; readiness does |
| `resources`, `nodeSelector`, `tolerations`, `affinity`, `podAnnotations`, `podLabels`, `imagePullSecrets` | empty | Scheduling and metadata |

## Upgrades

Migrations run in the `migrate` init container (`node scripts/migrate.mjs`) on
every rollout, before the app starts. `helm upgrade` with a new `image.tag` (or
chart `appVersion`) rolls the pods; a failed migration keeps the old ReplicaSet
serving. Changing inline secrets rolls the pods too. Back up the database
before upgrading across app versions.

## Development

```sh
helm lint charts/query-new -f charts/query-new/ci/external-db-values.yaml
helm unittest charts/query-new         # helm plugin install https://github.com/helm-unittest/helm-unittest
helm template ci charts/query-new -f charts/query-new/ci/bundled-db-values.yaml | kubeconform -strict -
```

Each `ci/*-values.yaml` is exercised by `.github/workflows/chart.yml`. Bump
`version` in `Chart.yaml` in every PR that changes the chart; merging publishes it.
