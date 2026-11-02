# Implementación de la rama: feat/third-party-credentials

> **Documento exclusivo de esta rama. No integrar este archivo en `main`.** Antes de completar un merge o squash, eliminarlo del resultado o excluir este archivo al seleccionar los cambios; revisar el diff final contra `main`. Eliminar el archivo en la rama de destino no elimina su existencia histórica en commits de un merge.

## Qué se implementó y cómo

La rama añade `tilcai.auth.context()` para consultar tenant, scopes, entorno y metadatos de la credencial propia. `apiKeyProvider` acepta un callback síncrono o asíncrono que se resuelve antes de cada solicitud o reintento; tiene prioridad sobre la clave estática. Un fallo del proveedor impide enviar la solicitud y sus detalles se redactan. Las solicitudes autenticadas y streams rechazan redirecciones.

## Validación y pendientes

Evidencia previa: 85 tests, typecheck, build ESM/CJS y comprobaciones del paquete. El backend debe disponer de `/v1/auth/context` y migración 7 antes de usar introspección. La rotación de claves corresponde al operador; publicar esta rama no acredita una versión publicada en npm ni despliegue de backend.
