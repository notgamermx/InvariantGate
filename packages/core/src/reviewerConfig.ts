import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_REVIEWER_CONFIG,
  parseReviewerYaml,
  serializeReviewerYaml,
  type ReviewerConfig,
} from "./reviewerConfigPure.js";

export * from "./reviewerConfigPure.js";

export function loadReviewerConfig(repoRoot: string): {
  config: ReviewerConfig;
  sourcePath?: string;
} {
  const candidates = [
    path.join(repoRoot, ".reviewer.yml"),
    path.join(repoRoot, ".reviewer.yaml"),
    path.join(repoRoot, ".github", "reviewer.yml"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const text = fs.readFileSync(p, "utf8");
      return { config: parseReviewerYaml(text), sourcePath: p };
    }
  }
  return { config: { ...DEFAULT_REVIEWER_CONFIG } };
}

export function saveReviewerConfig(repoRoot: string, config: ReviewerConfig): string {
  const targetPath = path.join(repoRoot, ".reviewer.yml");
  fs.writeFileSync(targetPath, serializeReviewerYaml(config), "utf8");
  return targetPath;
}
