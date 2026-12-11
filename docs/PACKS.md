# Org packs

A pack is one organization's configuration as files in a directory. An install
can start from a pack instead of being set up by hand in Settings, and the pack
can live in your own repository, outside this one.

A pack is optional. A new install with no pack is set up in Settings
([SELF_HOST.md](SELF_HOST.md#set-up)). You can also build a pack that way:
configure in the UI, then `GET /api/admin/org-config` as an admin returns the
contents of the four config files as JSON (`orgYaml`, `semanticYaml`,
`knowledgeMd`, `evalsYaml`) to write out as the pack's files.

This guide covers a pack named by its directory under the packs directory. A
pack can also be given to the app as a path; [SELF_HOST.md](SELF_HOST.md#set-up)
describes how that form differs.

## What is in a pack

```
my-org/
  org.yaml        required: sign-in, connections, LLM, integrations
  semantic.yaml   optional: cubes, metrics, routing rules, glossary
  knowledge.md    optional: plain-language notes the agent reads
  evals.yaml      optional: questions with expected answers, run from Settings
  roles.yaml      optional: the first owners and admins
  evals/          optional: TypeScript eval cases for `npm run eval`
```

The directory name is the pack name: lowercase letters, digits and dashes,
starting with a letter or digit.

| File | Reference |
|---|---|
| `org.yaml`, `semantic.yaml`, `knowledge.md` | [ORG_CONFIG.md](ORG_CONFIG.md) |
| `evals.yaml` | [EVALS_YAML.md](EVALS_YAML.md) |
| `roles.yaml` | `owners:` and `admins:`, each a list of email addresses the sign-in settings admit |
| `evals/` | [evals/README.md](../evals/README.md) |

Every section of `org.yaml` is optional, so an empty file is a valid pack. It
admits nobody, though: sign-in allows only the email domains the pack names.
The smallest pack that admits anyone is:

```yaml
org:
  displayName: My Company
  allowedEmailDomains: [example.com]
```

Three things to settle before an install others can reach uses a pack like
this:

- **Who becomes owner.** With no owner named, the first person on an allowed
  domain to sign in becomes owner. Name one in `roles.yaml` (`owners:`) or in
  `BOOTSTRAP_ADMIN_EMAIL` ([SELF_HOST.md](SELF_HOST.md#first-owner)).
- **How people sign in.** The domains decide who may sign in; a sign-in method
  decides how. This pack names none, so the methods are the deployment's
  `AUTH_*` variables (Google, Microsoft Entra ID, OIDC, or a trusted header
  behind a proxy that sets it). A production build with none of them has no
  way to sign in, and an install with a pack prints no setup link. The
  email-only dev login asks for no proof of identity: it is on by itself only
  in local development, and is not a method for an install others can reach
  ([SELF_HOST.md](SELF_HOST.md#sign-in)).
- **Where a listed provider's secret comes from.** A pack can list providers
  under `auth.providers` instead, and once the pack is stored the `AUTH_*`
  methods no longer apply. A provider whose client secret cannot be read is
  left out, and a `secret:NAME` value can only be saved in Settings after
  someone has signed in. So on a new install give the provider an `env:`
  reference (for `oidc` only `env:AUTH_OIDC_SECRET`, with the provider's
  issuer the deployment's `AUTH_OIDC_ISSUER`), or sign in through the `AUTH_*`
  methods first and add `auth.providers` once the secret is saved.

A pack is the deployment's own choice, so it is not asked the confirmations a
save in Settings is, such as the one for a consumer email domain
(`gmail.com`), which admits anyone with an address there.

From there, add a database under `connections` and a provider under `llm`.
[`examples/org-config/minimal/`](../examples/org-config/minimal/) is a filled-in
example of the fields. It is not a pack to start an install from as it is: its
sign-in provider reads a `secret:` reference, the case described above.

## Check a pack

```bash
npx tsx scripts/check-pack.ts path/to/my-org
```

Run it from the root of a checkout of this repository, after `npm install`; the
Docker image does not include it.

This validates the four config files and `roles.yaml` without a running app or
a database. A problem in a config file prints one line with its file, path and
line; a problem in `roles.yaml` names the file. It fails on:

- what stops the server from starting with the pack
- a host the app never connects to (`localhost` and other loopback, link-local
  and metadata addresses), which is refused before a pack is stored for the
  deployment's own org
- a `roles.yaml` the app could not seed from: an unknown key, or an owner or
  admin whose address `org.allowedEmailDomains` does not admit

It warns, without failing, about a directory name that is not a pack name, an
empty `org.allowedEmailDomains` (nobody can sign in), a consumer email domain
there, sign-in providers that all read a `secret:` reference, and an eval case
that names a connection `org.yaml` lacks or has disabled.

A pack that ships TypeScript connectors is checked against its own connector
settings, as a build with `CONNECTOR_PACK` naming that pack reads it; a build
with another `CONNECTOR_PACK` would refuse those `integrations` keys. For this
the script loads and runs the pack's `connectors/config.ts`, so check only a
pack whose code you trust. It does not build the connectors themselves.

It does not connect to anything, so it cannot tell you whether a host, a
credential or a table exists; Settings → Admin → Databases tests a connection
once the app is running.

## Use a pack

Point the app at the directory that holds your packs and name the one to load,
in the app's environment (`selfhost/.env` for the Compose install,
`.env.local` when running from source):

```sh
QN_PACKS_DIR=/path/to/your/packs   # default: packs/ in the app directory
ORG_CONFIG_PACK=my-org
```

`QN_PACKS_DIR` is how a pack stays in your own repository: check that
repository out next to the app, or mount it into the container
([SELF_HOST.md](SELF_HOST.md#set-up) shows the Compose volume).

When you run or build the app from source, or run `npm run eval`, with a packs
directory of your own, also set `CONNECTOR_PACK=none`. Connectors written in TypeScript are compiled
in from the pack `CONNECTOR_PACK` names, a separate setting from
`ORG_CONFIG_PACK`, and the build stops if that pack is not in the packs
directory. A pack of config files only, as described here, has none.

What the app does with the pack when it starts:

- **A missing pack, or one whose files don't validate, stops the start.**
- **An empty install is seeded from it.** The pack becomes version 1 of the
  stored org config, logged as `[org-config] Seeded org config version 1 from`
  and the pack. A pack that validates but cannot be stored (a refused host)
  does not stop the start: the app logs `[org-config] Pack bootstrap failed:`
  and serves with nothing stored.
- **A changed pack replaces its own earlier version.** Edit the files, restart,
  and the stored config follows.
- **An admin's save wins.** Once someone saves the config in Settings, the app
  stops following the pack, so pick one place to edit: the files or Settings.
- **Roles are seeded once**, while the install has no owner, from `roles.yaml`
  and `BOOTSTRAP_ADMIN_EMAIL`.

Secrets are never in a pack. The files name them (`secret:NAME` or `env:NAME`),
and the values are saved in Settings or set in the environment.
