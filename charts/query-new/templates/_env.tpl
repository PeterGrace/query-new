{{/*
The environment shared by the app and the migrate init container (same image,
same env: scripts/migrate.mjs reads the database settings the app does).
*/}}
{{- define "query-new.env" -}}
- name: APP_URL
  value: {{ .Values.appUrl | quote }}
# next-auth v5 rewrites every auth request's origin to AUTH_URL.
- name: AUTH_URL
  value: {{ .Values.appUrl | quote }}
- name: AUTH_TRUST_HOST
  value: "true"
- name: TRUST_CLIENT_IP_HEADERS
  value: {{ .Values.trustClientIpHeaders | quote }}
- name: AUTH_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "query-new.secretName" . }}
      key: {{ .Values.secrets.keys.authSecret }}
- name: ENCRYPTION_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "query-new.secretName" . }}
      key: {{ .Values.secrets.keys.encryptionSecret }}
{{- if or .Values.secrets.existingSecret .Values.secrets.encryptionSecretSecondary }}
- name: ENCRYPTION_SECRET_SECONDARY
  valueFrom:
    secretKeyRef:
      name: {{ include "query-new.secretName" . }}
      key: {{ .Values.secrets.keys.encryptionSecretSecondary }}
      optional: true
{{- end }}
{{- if .Values.postgresql.enabled }}
- name: DATABASE_HOST
  value: {{ include "query-new.postgresql.fullname" . | quote }}
- name: DATABASE_PORT
  value: "5432"
- name: DATABASE_USER
  value: {{ .Values.postgresql.auth.username | quote }}
- name: DATABASE_NAME
  value: {{ .Values.postgresql.auth.database | quote }}
{{- $ref := include "query-new.dbPasswordRef" . | fromYaml }}
- name: DATABASE_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ $ref.name }}
      key: {{ $ref.key }}
- name: DATABASE_SSL
  value: "false"
{{- else if .Values.database.urlSecret.name }}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.urlSecret.name }}
      key: {{ .Values.database.urlSecret.key }}
- name: DATABASE_SSL
  value: {{ .Values.database.ssl | quote }}
{{- else }}
- name: DATABASE_HOST
  value: {{ .Values.database.host | quote }}
- name: DATABASE_PORT
  value: {{ .Values.database.port | quote }}
- name: DATABASE_USER
  value: {{ .Values.database.user | quote }}
- name: DATABASE_NAME
  value: {{ .Values.database.name | quote }}
{{- $ref := include "query-new.dbPasswordRef" . | fromYaml }}
- name: DATABASE_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ $ref.name }}
      key: {{ $ref.key }}
- name: DATABASE_SSL
  value: {{ .Values.database.ssl | quote }}
{{- end }}
{{- if and (not .Values.postgresql.enabled) .Values.database.ssl }}
{{- if .Values.database.sslCa }}
- name: DATABASE_SSL_CA
  value: {{ .Values.database.sslCa | quote }}
{{- end }}
{{- if not .Values.database.sslRejectUnauthorized }}
- name: DATABASE_SSL_REJECT_UNAUTHORIZED
  value: "false"
{{- end }}
{{- end }}
{{- with .Values.bootstrapAdminEmail }}
- name: BOOTSTRAP_ADMIN_EMAIL
  value: {{ . | quote }}
{{- end }}
{{- with .Values.orgConfigPack }}
- name: ORG_CONFIG_PACK
  value: {{ . | quote }}
{{- end }}
{{- with .Values.packsDir }}
- name: QN_PACKS_DIR
  value: {{ . | quote }}
{{- end }}
{{- with .Values.orgDataKeys }}
- name: ORG_DATA_KEYS
  value: {{ . | quote }}
{{- end }}
{{- with .Values.dbPool.max }}
- name: DB_POOL_MAX
  value: {{ . | quote }}
{{- end }}
{{- with .Values.dbPool.lockMax }}
- name: DB_LOCK_POOL_MAX
  value: {{ . | quote }}
{{- end }}
{{- range $name, $value := .Values.env }}
- name: {{ $name }}
  value: {{ $value | quote }}
{{- end }}
{{- with .Values.extraEnv }}
{{ toYaml . }}
{{- end }}
{{- end }}
