{{/* Image par empreinte si elle est fournie, sinon par étiquette. */}}
{{- define "toron.image" -}}
{{- if .digest -}}
{{ .repository }}@{{ .digest }}
{{- else -}}
{{ .repository }}:{{ .tag }}
{{- end -}}
{{- end }}

{{/*
Variables lues dans le Secret existant, clé par clé : chaque service ne reçoit
que les siennes. Appel : dict "secret" <nom> "required" <liste> "optional" <liste>.
*/}}
{{- define "toron.secretEnv" -}}
{{- $secret := .secret -}}
{{- range .required }}
- name: {{ . }}
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: {{ . }}
{{- end }}
{{- range .optional }}
- name: {{ . }}
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: {{ . }}
      optional: true
{{- end }}
{{- end }}

{{- define "toron.podSecurity" -}}
automountServiceAccountToken: false
securityContext:
  runAsNonRoot: {{ .Values.podSecurityContext.runAsNonRoot }}
  runAsUser: {{ .Values.podSecurityContext.runAsUser }}
  fsGroup: {{ .Values.podSecurityContext.fsGroup }}
  seccompProfile:
    type: RuntimeDefault
{{- end }}
