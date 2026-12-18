import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
} from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  COOKIE_ENCRYPTION_KEY?: string;
}

export interface AuthUser {
  id: string;
  login: string;
  name: string;
  avatarUrl?: string;
  email?: string;
}

export const GITHUB_TOKEN_COOKIE = "ig_gh_token";
export const ANON_SCOPE_COOKIE = "ig_anon_id";

const UUID_V4_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function getCookieSecret(env: SupabaseEnv): string {
  return (env.COOKIE_ENCRYPTION_KEY ?? env.SUPABASE_ANON_KEY ?? "").trim();
}

async function encryptCookieValue(plaintext: string, secret: string): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(encrypted))}`;
}

async function decryptCookieValue(ciphertext: string, secret: string): Promise<string | undefined> {
  const parts = ciphertext.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return undefined;
  try {
    const iv = fromBase64Url(parts[1]);
    const data = fromBase64Url(parts[2]);
    if (iv.length !== 12 || data.length === 0) return undefined;
    const key = await deriveAesKey(secret);
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      data as BufferSource
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    return undefined;
  }
}

/**
 * Returns a strict tenant scope ID for the current request:
 * - Authenticated GitHub user -> `user:<supabase-uuid>`
 * - Guest visitor -> isolated per-browser HttpOnly cookie `anon:<random-uuid>`
 */
export async function resolveTenantScope(
  request: Request,
  env: SupabaseEnv
): Promise<{
  scopeId: string;
  user: AuthUser | null;
  headers: Headers;
}> {
  const { user, headers } = await getAuthUser(request, env);
  if (user) {
    return { scopeId: `user:${user.id}`, user, headers };
  }

  const parsed = parseCookieHeader(request.headers.get("Cookie") ?? "");
  const rawAnonId = parsed.find((c) => c.name === ANON_SCOPE_COOKIE)?.value?.trim();
  let anonId = rawAnonId && UUID_V4_RX.test(rawAnonId) ? rawAnonId : "";
  if (!anonId) {
    anonId = crypto.randomUUID();
    const isHttps = request.url.startsWith("https://");
    headers.append(
      "Set-Cookie",
      serializeCookieHeader(ANON_SCOPE_COOKIE, anonId, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: isHttps,
        maxAge: 60 * 60 * 24 * 30,
      })
    );
  }

  return { scopeId: `anon:${anonId}`, user: null, headers };
}

export function isSupabaseConfigured(env: SupabaseEnv): boolean {
  return Boolean(env.SUPABASE_URL?.trim() && env.SUPABASE_ANON_KEY?.trim());
}

export function createSupabaseServerClient(
  request: Request,
  env: SupabaseEnv
): { supabase: SupabaseClient | null; headers: Headers } {
  const headers = new Headers();
  const url = env.SUPABASE_URL?.trim();
  const anonKey = env.SUPABASE_ANON_KEY?.trim();

  if (!url || !anonKey) {
    return { supabase: null, headers };
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return parseCookieHeader(request.headers.get("Cookie") ?? "").map((c) => ({
          name: c.name,
          value: c.value ?? "",
        }));
      },
      setAll(
        cookiesToSet: Array<{ name: string; value: string; options?: Parameters<typeof serializeCookieHeader>[2] }>
      ) {
        for (const { name, value, options } of cookiesToSet) {
          headers.append("Set-Cookie", serializeCookieHeader(name, value, options ?? {}));
        }
      },
    },
  });

  return { supabase, headers };
}

export async function getAuthUser(
  request: Request,
  env: SupabaseEnv
): Promise<{ user: AuthUser | null; headers: Headers }> {
  const { supabase, headers } = createSupabaseServerClient(request, env);
  if (!supabase) return { user: null, headers };

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { user: null, headers };

  const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
  const login =
    String(meta.user_name ?? meta.preferred_username ?? data.user.email?.split("@")[0] ?? "user");
  const name = String(meta.full_name ?? meta.name ?? login);
  const avatarUrl = typeof meta.avatar_url === "string" ? meta.avatar_url : undefined;

  return {
    user: {
      id: data.user.id,
      login,
      name,
      avatarUrl,
      email: data.user.email,
    },
    headers,
  };
}

export async function getGitHubTokenFromCookie(
  request: Request,
  env: SupabaseEnv
): Promise<string | undefined> {
  const parsed = parseCookieHeader(request.headers.get("Cookie") ?? "");
  const raw = parsed.find((c) => c.name === GITHUB_TOKEN_COOKIE)?.value?.trim();
  if (!raw) return undefined;
  const secret = getCookieSecret(env);
  if (!secret || !raw.startsWith("v1.")) return undefined;
  const decrypted = await decryptCookieValue(raw, secret);
  return decrypted?.trim() || undefined;
}

export async function buildGitHubTokenCookie(
  token: string,
  requestUrl: string,
  env: SupabaseEnv
): Promise<string> {
  const secret = getCookieSecret(env);
  if (!secret) {
    throw new Error("Cookie encryption key is not configured.");
  }
  const encrypted = await encryptCookieValue(token, secret);
  const isHttps = requestUrl.startsWith("https://");
  return serializeCookieHeader(GITHUB_TOKEN_COOKIE, encrypted, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    maxAge: 60 * 60 * 2, // 2 hours
  });
}

export function clearGitHubTokenCookie(requestUrl: string): string {
  const isHttps = requestUrl.startsWith("https://");
  return serializeCookieHeader(GITHUB_TOKEN_COOKIE, "", {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    maxAge: 0,
  });
}
