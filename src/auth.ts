import type { Http } from "./http.js";
import type { Environment } from "./networks.js";

export type TenantScope = "payments" | "accounts:read" | "accounts:write";
export interface AuthContext {
  tenantId: string;
  tenantName?: string;
  scopes: TenantScope[];
  environment: Environment;
  credential: {
    id: string; tenantId: string; hint: string; label: string; scopes: TenantScope[];
    source: "issued" | "env"; createdAt: string; environment?: Environment;
    expiresAt?: string; lastUsedAt?: string; revokedAt?: string;
  } | null;
}

/** Inspect only the current tenant/credential. Keys are issued by the operator CLI. */
export class AuthApi {
  constructor(private readonly http: Http) {}
  context(): Promise<AuthContext> { return this.http.request("GET", "/v1/auth/context"); }
}
