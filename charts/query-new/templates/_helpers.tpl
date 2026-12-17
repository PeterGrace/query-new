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
{{- define "query-new.postgresql.fullname" -}}
{{- printf "%s-postgresql" (include "query-new.fullname" .) | trunc 63 | trimSuffix "-" }}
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
{{- if not .Values.database.host }}
{{- fail "No database configured: set database.host (with database.user, database.name and a password), database.urlSecret, or postgresql.enabled=true for the bundled evaluation database." }}
{{- end }}
{{- if and (not .Values.database.password) (not .Values.secrets.existingSecret) }}
{{- fail "The database password is required: set database.password, or secrets.existingSecret holding the key named by secrets.keys.databasePassword." }}
{{- end }}
{{- end }}
{{- if and .Values.networkPolicy.enabled (not .Values.networkPolicy.ingressFrom) }}
{{- fail "networkPolicy.ingressFrom is required with networkPolicy.enabled=true: list the peers (for example the ingress controller's namespaceSelector) allowed to reach the app." }}
{{- end }}
{{- end }}
