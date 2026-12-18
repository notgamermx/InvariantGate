import type { LoaderFunctionArgs } from "react-router";
import { getGitHubTokenFromCookie, type SupabaseEnv } from "~/lib/supabase.server";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const url = new URL(request.url);
  const repo = url.searchParams.get("repo")?.trim();
  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return Response.json({ error: "Valid repo (owner/repo) is required." }, { status: 400 });
  }

  const token = await getGitHubTokenFromCookie(request, env);
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "InvariantGate/0.1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=30`,
      { headers, signal: AbortSignal.timeout(15_000) }
    );

    if (!res.ok) {
      await res.text().catch(() => "");
      return Response.json(
        { error: `GitHub API error (HTTP ${res.status})` },
        { status: res.status }
      );
    }

    const raw = (await res.json()) as Array<{
      number: number;
      title: string;
      state: string;
      draft?: boolean;
      user?: { login: string };
      updated_at: string;
    }>;

    return Response.json(
      {
        pulls: raw.map((p) => ({
          number: p.number,
          title: p.title,
          state: p.state,
          draft: Boolean(p.draft),
          author: p.user?.login ?? "unknown",
          updatedAt: p.updated_at,
        })),
      },
      { headers: { "Cache-Control": "private, max-age=30" } }
    );
  } catch {
    return Response.json({ error: "Failed to load pull requests." }, { status: 500 });
  }
}
