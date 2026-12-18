import type { LoaderFunctionArgs } from "react-router";
import { getGitHubTokenFromCookie } from "~/lib/supabase.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const repo = url.searchParams.get("repo")?.trim();
  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return Response.json({ error: "Valid repo (owner/repo) is required." }, { status: 400 });
  }

  const token = getGitHubTokenFromCookie(request);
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
      { headers }
    );

    if (!res.ok) {
      const errText = await res.text();
      return Response.json(
        { error: `GitHub API error (${res.status}): ${errText.slice(0, 180)}` },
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
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load pull requests";
    return Response.json({ error: message }, { status: 500 });
  }
}
