import { redirect, type ActionFunctionArgs } from "react-router";
import {
  clearGitHubTokenCookie,
  createSupabaseServerClient,
  type SupabaseEnv,
} from "~/lib/supabase.server";

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const { supabase, headers } = createSupabaseServerClient(request, env);
  if (supabase) {
    await supabase.auth.signOut();
  }
  headers.append("Set-Cookie", clearGitHubTokenCookie(request.url));
  return redirect("/login", { headers });
}
