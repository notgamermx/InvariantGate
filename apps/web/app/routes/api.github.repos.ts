import type { LoaderFunctionArgs } from "react-router";
import { getGitHubTokenFromCookie, type SupabaseEnv } from "~/lib/supabase.server";

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as Env & SupabaseEnv;
  const token = await getGitHubTokenFromCookie(request, env);
  if (!token) {
    return Response.json(
      { error: "Sign in with GitHub to list your repositories." },
      { status: 401 }
    );
  }

  try {
    const res = await fetch(
      "https://api.github.com/user/repos?sort=updated&per_page=60&affiliation=owner,collaborator,organization_member",
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "InvariantGate/0.1.0",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(15_000),
      }
    );

    if (!res.ok) {
      await res.text().catch(() => "");
      return Response.json(
        { error: `GitHub API error (HTTP ${res.status})` },
        { status: res.status }
      );
    }

    const raw = (await res.json()) as Array<{
      id: number;
      full_name: string;
      private: boolean;
      default_branch: string;
      updated_at: string;
    }>;

    return Response.json(
      {
        repos: raw.map((r) => ({
          id: r.id,
          fullName: r.full_name,
          isPrivate: r.private,
          defaultBranch: r.default_branch,
          updatedAt: r.updated_at,
        })),
      },
      { headers: { "Cache-Control": "private, max-age=60" } }
    );
  } catch {
    return Response.json({ error: "Failed to load repositories." }, { status: 500 });
  }
}
