{{/* Chart name, truncated to the 63 characters a DNS label allows. */}}
{{- define "query-new.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/* Fully qualified app name: the release name, unless it already contains the chart name. */}}
{{- define "query-new.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "query-new.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "query-new.labels" -}}
helm.sh/chart: {{ include "query-new.chart" . }}
{{ include "query-new.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "query-new.selectorLabels" -}}
app.kubernetes.io/name: {{ include "query-new.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: app
{{- end }}

{{- define "query-new.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "query-new.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/* Image reference; the tag defaults to the chart's appVersion. */}}
{{- define "query-new.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) }}
{{- end }}

{{/* Name of the Secret the app reads its secrets from. */}}
{{- define "query-new.secretName" -}}
{{- default (include "query-new.fullname" .) .Values.secrets.existingSecret }}
{{- end }}

{{/* Bundled PostgreSQL names. */}}
{{/*
A name derived from the full name plus a suffix, within the 63 characters a
Service name allows: the base is truncated to leave room for the suffix, so a
long fullnameOverride never erases it.
*/}}
{{- define "query-new.suffixedName" -}}
{{- $base := include "query-new.fullname" .ctx }}
{{- printf "%s%s" ($base | trunc (int (sub 63 (len .suffix))) | trimSuffix "-") .suffix }}
{{- end }}

{{- define "query-new.postgresql.fullname" -}}
{{- include "query-new.suffixedName" (dict "ctx" . "suffix" "-postgresql") }}
{{- end }}

{{- define "query-new.postgresql.headlessName" -}}
{{- include "query-new.suffixedName" (dict "ctx" . "suffix" "-postgresql-headless") }}
{{- end }}

{{- define "query-new.testName" -}}
{{- include "query-new.suffixedName" (dict "ctx" . "suffix" "-test-health") }}
{{- end }}

{{- define "query-new.postgresql.selectorLabels" -}}
app.kubernetes.io/name: {{ include "query-new.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: postgresql
{{- end }}

{{- define "query-new.postgresql.labels" -}}
helm.sh/chart: {{ include "query-new.chart" . }}
{{ include "query-new.postgresql.selectorLabels" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "query-new.postgresql.image" -}}
{{- with .Values.postgresql.image }}
{{- if .digest }}{{ printf "%s:%s@%s" .repository .tag .digest }}{{ else }}{{ printf "%s:%s" .repository .tag }}{{ end }}
{{- end }}
{{- end }}

{{/* Secret and key holding the bundled PostgreSQL password. */}}
{{- define "query-new.postgresql.secretName" -}}
{{- default (include "query-new.postgresql.fullname" .) .Values.postgresql.auth.existingSecret }}
{{- end }}

{{- define "query-new.postgresql.secretKey" -}}
{{- default "password" .Values.postgresql.auth.existingSecretKey }}
{{- end }}

{{/*
Where the app reads DATABASE_PASSWORD from, as "name key" (used with `fromYaml`
output by query-new.dbPasswordRef). In order: the bundled PostgreSQL's secret;
database.existingSecret; the chart-owned Secret holding the inline
database.password; secrets.existingSecret under secrets.keys.databasePassword.
*/}}
{{- define "query-new.dbPasswordRef" -}}
{{- if .Values.postgresql.enabled }}
name: {{ include "query-new.postgresql.secretName" . }}
key: {{ include "query-new.postgresql.secretKey" . }}
{{- else if .Values.database.existingSecret }}
name: {{ .Values.database.existingSecret }}
key: {{ .Values.database.existingSecretPasswordKey }}
{{- else if .Values.database.password }}
name: {{ include "query-new.fullname" . }}
key: {{ .Values.secrets.keys.databasePassword }}
{{- else }}
name: {{ .Values.secrets.existingSecret }}
key: {{ .Values.secrets.keys.databasePassword }}
{{- end }}
{{- end }}

{{/*
Fails the render with an instruction when a required value is missing. Included
by the Deployment, so every install path hits it.
*/}}
{{- define "query-new.validate" -}}
{{- if not .Values.appUrl }}
{{- fail "appUrl is required: the public https URL users reach Query at, without a trailing slash (for example https://query.example.com). It sets APP_URL and AUTH_URL." }}
{{- end }}
{{- if not .Values.secrets.existingSecret }}
{{- if not .Values.secrets.authSecret }}
{{- fail "AUTH_SECRET is required: set secrets.authSecret (generate one with `openssl rand -hex 32`) or secrets.existingSecret. The chart never generates it." }}
{{- end }}
{{- if not .Values.secrets.encryptionSecret }}
{{- fail "ENCRYPTION_SECRET is required: set secrets.encryptionSecret (generate one with `openssl rand -hex 32`) or secrets.existingSecret. The chart never generates it, because a changed value makes stored org secrets undecryptable." }}
{{- end }}
{{- end }}
{{- if .Values.postgresql.enabled }}
{{- if or .Values.database.host .Values.database.urlSecret.name }}
{{- fail "Set either postgresql.enabled=true (bundled PostgreSQL) or an external database (database.host / database.urlSecret), not both." }}
{{- end }}
{{- if and (not .Values.postgresql.auth.password) (not .Values.postgresql.auth.existingSecret) }}
{{- fail "postgresql.auth.password or postgresql.auth.existingSecret is required with postgresql.enabled=true. The chart never generates it." }}
{{- end }}
{{- else if not .Values.database.urlSecret.name }}
{{- if and .Values.database.existingSecret .Values.database.password }}
{{- fail "Set either database.existingSecret or database.password, not both: each says where DATABASE_PASSWORD comes from." }}
{{- end }}
{{- if not .Values.database.host }}
{{- fail "No database configured: set database.host (with database.user, database.name and a password), database.urlSecret, or postgresql.enabled=true for the bundled evaluation database." }}
{{- end }}
{{- if and (not .Values.database.password) (not .Values.database.existingSecret) (not .Values.secrets.existingSecret) }}
{{- fail "The database password is required: set database.password (kept in a Secret the chart owns), database.existingSecret (with database.existingSecretPasswordKey), or secrets.existingSecret holding the key named by secrets.keys.databasePassword." }}
{{- end }}
{{- end }}
{{- if and .Values.networkPolicy.enabled (not .Values.networkPolicy.ingressFrom) }}
{{- fail "networkPolicy.ingressFrom is required with networkPolicy.enabled=true: list the peers (for example the ingress controller's namespaceSelector) allowed to reach the app." }}
{{- end }}
{{- end }}
