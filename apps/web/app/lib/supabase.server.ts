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
}

export interface AuthUser {
  id: string;
  login: string;
  name: string;
  avatarUrl?: string;
  email?: string;
}

export const GITHUB_TOKEN_COOKIE = "ig_gh_token";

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

export function getGitHubTokenFromCookie(request: Request): string | undefined {
  const parsed = parseCookieHeader(request.headers.get("Cookie") ?? "");
  const found = parsed.find((c) => c.name === GITHUB_TOKEN_COOKIE);
  return found?.value?.trim() || undefined;
}

export function buildGitHubTokenCookie(token: string, requestUrl: string): string {
  const isHttps = requestUrl.startsWith("https://");
  return serializeCookieHeader(GITHUB_TOKEN_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    maxAge: 60 * 60 * 8, // 8 hours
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
