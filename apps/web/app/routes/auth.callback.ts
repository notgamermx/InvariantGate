import { redirect, type LoaderFunctionArgs } from "react-router";
import {
  buildGitHubTokenCookie,
  createSupabaseServerClient,
  type SupabaseEnv,
} from "~/lib/supabase.server";

function safeRedirectPath(raw: string | null, origin: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return "/";
  }
  try {
    const resolved = new URL(raw, origin);
    if (resolved.origin !== origin) return "/";
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return "/";
  }
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeRedirectPath(url.searchParams.get("next"), url.origin);

  if (!code) {
    return redirect("/login?error=missing_code");
  }

  const { supabase, headers } = createSupabaseServerClient(request, env);
  if (!supabase) {
    return redirect("/login?error=supabase_not_configured");
  }

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return redirect(`/login?error=${encodeURIComponent(error.message)}`, { headers });
  }

  // Persist GitHub OAuth provider_token in an AES-GCM encrypted HttpOnly cookie
  if (data.session?.provider_token) {
    headers.append(
      "Set-Cookie",
      await buildGitHubTokenCookie(data.session.provider_token, request.url, env)
    );
  }

  return redirect(next, { headers });
}
