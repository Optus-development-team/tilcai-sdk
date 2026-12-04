# Changelog

## 0.3.0 (unreleased)

- Add `tilcai.auth.context()` for own tenant/scopes/environment/credential metadata.
- Add sync/async `apiKeyProvider` for secret-manager rotation without client replacement.
- Redact provider failures and reject redirects for API calls and event streams.
- Preserve static API keys and existing payments/accounts/QR methods.
- Refresh vulnerable transitive dependencies within the existing dependency ranges.

## 0.2.0 — 2026-10-15

- `tilcai.qr`: cobros con QR bancario (`/v1/qr`). `create` emite con el proveedor principal de la instancia y cae a los de respaldo (Banco Económico → Red Enlace ATC QR Simple → QR MLD); `get`, `list`, `cancel`, `providers` y `waitForPayment`. `QrApi.image()` devuelve el PNG.
- `provider` en `create`: fuerza un proveedor sin fallback; solo para desarrollo, la instancia lo rechaza en mainnet.
- `TilcaiError.attempts`: los proveedores probados cuando ningún proveedor pudo emitir (`ALL_PROVIDERS_FAILED`).
- `Health.qr`: modo y orden de proveedores de la pasarela de QR.
- Requiere una instancia de tilcai-infrastructure con la pasarela de QR (rama `feat/qr-providers-fallback`).

## 0.1.0 — 2026-10-13

Primera versión.

- Cliente de la API v1 de TilcAI (`Tilcai`): `health`, `routes`, `verifyEnvironment`, reintentos con `Idempotency-Key`, errores tipados con el envelope `tilcai-shared-v1`.
- Pagos crosschain USDC desde Avalanche (Fuji y C-Chain) y Monad Testnet hacia Stellar (CCTP V2): modos `gasless`, `account` y `external`; `pay()` de extremo a extremo con comprobación de lo que se firma, `wait()` con incertidumbre explícita.
- Emisión de cuentas inteligentes (SCA) con passkey (EVM y Stellar) o Ed25519 (Stellar); utilidades para claves públicas WebAuthn (SPKI, COSE, punto crudo) y aserciones.
- x402 v2 `exact` en Avalanche, Monad y Stellar: cliente del facilitador, payloads EVM (EIP-3009) y Stellar (auth entry Soroban), `x402Fetch` para comprar y `Paywall` (Express y Web Fetch) para vender.
- Vault de desembolsos, eventos y recursos del monitor (con flujo SSE reanudable) y estado del relayer.
- `tilcai-sdk/core`: contratos de `tilcai-core` (IDs, estados, errores, política, intents, mandates, aprobaciones).
- `EvmRelayer`: envía llamadas a contratos por un relayer EVM de TilcAI (la cuenta del relayer es `msg.sender` y paga el gas), con espera de confirmación y errores tipados; para contratos que autentican por una firma en el calldata.
- `SoftwarePasskey`: passkey en memoria para agentes y pruebas, con aserciones que la cuenta acepta igual que las de un navegador.
- Verificado en testnet con fondos reales (`npm run live`, `npm run e2e:wallet`, `npm run e2e:sca`) y con servidores simulados (`npm test`).

## 0.4.0 — integración local de Core

Dependencia compilada Core 0.1.0, contratos compartidos y eliminación de espejos del SDK cuando corresponde. Distribución por registro pendiente; la publicación se bloquea mientras se usen dependencias file.

## 0.5.0 — vault por tenant (SDK-01)

**Cambio incompatible.** `tilcai.vault` pasa a un cliente exclusivo de vault por tenant EVM (Avalanche, Monad): identidad (`vaultId`/versión/activo/dirección), red y activo explícitos en cada llamada. Se retira el vault global/legacy y el soporte de Stellar en esta beta (futuro hito propio).

- `vault.status(network)` exige una red EVM explícita (CAIP-2 o alias) y devuelve `{ vault, policy, snapshot }` en vez de los campos sueltos de antes.
- `vault.disburse()` usa `amountAtomic`/`externalRef` (contrato `tilcai-core/vault` v0.3.0) y **exige** `idempotencyKey`: ya no genera una por defecto, para que un timeout nunca cree un segundo desembolso de la misma compra.
- Detección de capacidad: si la instancia no reporta `health().vault === "tenant-registry"` (incluida una instancia anterior que reporta `"on"`), `tilcai.vault.*` lanza `CAPABILITY_UNAVAILABLE` en vez de servirse por un fallback legacy/global.
- `Health.vault` cambia de `"on"|"off"` a `"tenant-registry"|"off"`; `Health.vaultStellar` se retira a favor de `Health.stellarSupported`.
- Dependencia `tilcai-core` fijada a `0.3.0`: `tilcai-sdk/core` migra de `tilcai-core/legacy-sdk` (retirado en 0.3.0) a la raíz del paquete; `tilcai-shared-v1` pasa a `tilcai-shared-v2`; se retira `budgetResolution` (sin reemplazo en Core 0.3.0).
