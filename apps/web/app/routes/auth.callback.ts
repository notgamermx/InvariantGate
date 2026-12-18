import { redirect, type LoaderFunctionArgs } from "react-router";
import {
  buildGitHubTokenCookie,
  createSupabaseServerClient,
  type SupabaseEnv,
} from "~/lib/supabase.server";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") || "/";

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

  // Persist GitHub OAuth provider_token in an HttpOnly cookie so the user can review private PRs automatically
  if (data.session?.provider_token) {
    headers.append(
      "Set-Cookie",
      buildGitHubTokenCookie(data.session.provider_token, request.url)
    );
  }

  return redirect(next.startsWith("/") ? next : "/", { headers });
}
