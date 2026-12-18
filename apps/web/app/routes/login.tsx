import React, { useState } from "react";
import { Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect } from "react-router";
import { ArrowLeft, Github, ShieldCheck } from "lucide-react";
import {
  createSupabaseServerClient,
  getAuthUser,
  isSupabaseConfigured,
  type SupabaseEnv,
} from "~/lib/supabase.server";
import { verifyTurnstileToken, type TurnstileEnv } from "~/lib/turnstile.server";
import TurnstileWidget from "~/components/TurnstileWidget";

export const meta: MetaFunction = () => [
  { title: "Sign in — InvariantGate" },
];

type LoginEnv = Env & SupabaseEnv & TurnstileEnv;

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as LoginEnv;
  const { user, headers } = await getAuthUser(request, env);
  if (user) {
    return redirect("/", { headers });
  }

  return Response.json(
    {
      supabaseConfigured: isSupabaseConfigured(env),
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "",
      turnstileEnabled: Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY),
    },
    { headers }
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as LoginEnv;
  const formData = await request.formData();
  const cfToken = String(formData.get("cf-turnstile-response") ?? "");

  // 1. Canonical Cloudflare Turnstile Siteverify (action: github_login)
  const check = await verifyTurnstileToken({
    request,
    env,
    token: cfToken,
    expectedAction: "github_login",
  });

  if (!check.ok) {
    return Response.json({ error: check.error ?? "Bot verification failed." }, { status: 403 });
  }

  // 2. Start Supabase GitHub OAuth PKCE flow
  const { supabase, headers } = createSupabaseServerClient(request, env);
  if (!supabase) {
    return Response.json(
      {
        error:
          "Supabase Auth is not configured yet. Set SUPABASE_URL and SUPABASE_ANON_KEY in your Worker env/secrets.",
      },
      { status: 500 }
    );
  }

  const origin = new URL(request.url).origin;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "github",
    options: {
      redirectTo: `${origin}/auth/callback`,
      scopes: "read:user repo",
    },
  });

  if (error || !data.url) {
    return Response.json(
      { error: error?.message ?? "Failed to start GitHub OAuth login." },
      { status: 500, headers }
    );
  }

  return redirect(data.url, { headers });
}

export default function LoginRoute() {
  const { supabaseConfigured, turnstileSiteKey, turnstileEnabled } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<{ error?: string }>();
  const navigation = useNavigation();
  const submitting = navigation.state === "submitting";

  const [turnstileToken, setTurnstileToken] = useState("");
  const [resetSignal, setResetSignal] = useState(0);

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F4F4F5] flex flex-col items-center justify-center p-6">
      <div className="cr-dot-card w-full max-w-[440px] rounded-2xl border border-[#26262C] p-8 space-y-6 shadow-2xl shadow-black/50">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="h-11 w-11 rounded-xl bg-[#202027] border border-[#2F2F38] flex items-center justify-center">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path
                d="M4 13V5M9 13V8M14 13V5"
                stroke="#F97316"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <h1 className="text-base font-semibold text-white">Sign in to InvariantGate</h1>
          <p className="text-xs text-[#9A9AA3] leading-relaxed max-w-sm">
            Connect with GitHub via Supabase Auth to check private repositories, post inline PR
            reviews, and persist your team&apos;s System Truth Graph.
          </p>
        </div>

        {actionData?.error && (
          <div className="p-3 rounded-lg border border-[#E5484D]/40 bg-[#E5484D]/10 text-xs text-[#FF8A8E]">
            {actionData.error}
          </div>
        )}

        {!supabaseConfigured && (
          <div className="p-3 rounded-lg border border-[#F5A524]/30 bg-[#F5A524]/10 text-[11.5px] text-[#F8C568] space-y-1">
            <div className="font-medium">Supabase env vars not bound yet</div>
            <div className="text-[#D4D4D8]/80">
              Set <span className="font-mono">SUPABASE_URL</span> and{" "}
              <span className="font-mono">SUPABASE_ANON_KEY</span> in Cloudflare Workers to enable
              GitHub OAuth.
            </div>
          </div>
        )}

        <Form
          method="post"
          className="space-y-4"
          onSubmit={() => {
            if (turnstileSiteKey) {
              setTimeout(() => setResetSignal((n) => n + 1), 1500);
            }
          }}
        >
          <input type="hidden" name="cf-turnstile-response" value={turnstileToken} />

          {turnstileSiteKey && (
            <div className="space-y-1.5">
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                action="github_login"
                resetSignal={resetSignal}
                onToken={setTurnstileToken}
              />
              <div className="flex items-center justify-center gap-1.5 text-[10.5px] text-[#7E7E87]">
                <ShieldCheck className="h-3 w-3 text-[#30A46C]" />
                Protected by Cloudflare Turnstile
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !supabaseConfigured || (turnstileEnabled && !turnstileToken)}
            className="w-full h-10 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-[13px] font-medium inline-flex items-center justify-center gap-2 transition disabled:opacity-45"
          >
            <Github className="h-4 w-4" />
            {submitting ? "Redirecting to GitHub..." : "Continue with GitHub"}
          </button>
        </Form>

        <div className="pt-2 border-t border-[#222228] flex items-center justify-between text-xs text-[#8E8E98]">
          <Link to="/" className="inline-flex items-center gap-1.5 hover:text-white transition">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Workspace
          </Link>
          <span className="font-mono text-[10.5px] text-[#6E6E77]">Supabase Auth</span>
        </div>
      </div>
    </div>
  );
}
