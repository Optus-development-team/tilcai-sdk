import type { Http } from "./http.js";
import type { Environment } from "./networks.js";

import type { AuthContext } from "tilcai-core/api";
export type { AuthContext, TenantScope } from "tilcai-core/api";

/** Inspect only the current tenant/credential. Keys are issued by the operator CLI. */
export class AuthApi {
  constructor(private readonly http: Http) {}
  context(): Promise<AuthContext> { return this.http.request("GET", "/v1/auth/context"); }
}
