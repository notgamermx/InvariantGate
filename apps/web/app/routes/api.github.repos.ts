import type { LoaderFunctionArgs } from "react-router";
import { getGitHubTokenFromCookie } from "~/lib/supabase.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const token = getGitHubTokenFromCookie(request);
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
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      return Response.json(
        { error: `GitHub API error (${res.status}): ${errText.slice(0, 180)}` },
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
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load repositories";
    return Response.json({ error: message }, { status: 500 });
  }
}
