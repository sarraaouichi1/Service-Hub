{{/* Names: every object is "<release>-<part>", e.g. service-hub-api. */}}
{{- define "sh.fullname" -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}

{{- define "sh.labels" -}}
app.kubernetes.io/name: service-hub
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.image.tag | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "sh.selector" -}}
app.kubernetes.io/name: service-hub
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "sh.secretName" -}}
{{- if .Values.secrets.existingSecret -}}
{{- .Values.secrets.existingSecret -}}
{{- else -}}
{{- include "sh.fullname" . }}-secrets
{{- end -}}
{{- end -}}

{{- define "sh.image" -}}
{{- $root := index . 0 -}}{{- $repo := index . 1 -}}
{{- required "image.registry is required" $root.Values.image.registry }}/{{ $repo }}:{{ required "image.tag is required (the commit)" $root.Values.image.tag }}
{{- end -}}


{{/* Pod-level hardening shared by every pod of the chart. */}}
{{- define "sh.podSecurity" -}}
securityContext:
  runAsNonRoot: true
  seccompProfile:
    type: RuntimeDefault
{{- end -}}

{{- define "sh.containerSecurity" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: {{ .Values.security.readOnlyRootFilesystem }}
  capabilities:
    drop: ["ALL"]
{{- end -}}

{{/* Pull secrets for the app's own images, when they come from a private registry. */}}
{{- define "sh.pullSecrets" -}}
{{- with .Values.image.pullSecrets }}
imagePullSecrets:
{{- range . }}
  - name: {{ . }}
{{- end }}
{{- end }}
{{- end -}}
