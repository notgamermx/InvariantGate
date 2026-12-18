import { redirect, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import {
  clearGitHubTokenCookie,
  createSupabaseServerClient,
  type SupabaseEnv,
} from "~/lib/supabase.server";

async function handleLogout(request: Request, env: Env & SupabaseEnv) {
  const { supabase, headers } = createSupabaseServerClient(request, env);
  if (supabase) {
    await supabase.auth.signOut();
  }
  headers.append("Set-Cookie", clearGitHubTokenCookie(request.url));
  return redirect("/login", { headers });
}

export async function action({ request, context }: ActionFunctionArgs) {
  return handleLogout(request, context.cloudflare.env as Env & SupabaseEnv);
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  return handleLogout(request, context.cloudflare.env as Env & SupabaseEnv);
}
