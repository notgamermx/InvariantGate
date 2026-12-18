import fs from "node:fs";
import path from "node:path";

export interface ReviewerConfig {
  ignore: string[];
  customRules: string[];
  systemInvariants: Array<{
    id: string;
    rule: string;
    severity?: "CRITICAL" | "HIGH" | "MEDIUM";
  }>;
  ai?: {
    baseUrl?: string;
    model?: string;
    maxChunkChars?: number;
  };
}

export const DEFAULT_IGNORE_PATTERNS = [
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "*.lock",
  "dist/**",
  "build/**",
  ".next/**",
  "*.min.js",
  "*.min.css",
  "*.map",
  "*.generated.*",
  "__generated__/**",
];

export const DEFAULT_REVIEWER_CONFIG: ReviewerConfig = {
  ignore: [...DEFAULT_IGNORE_PATTERNS],
  customRules: [],
  systemInvariants: [],
  ai: {
    maxChunkChars: 12000,
  },
};

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__DOUBLE_STAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__DOUBLE_STAR__/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

export function shouldIgnoreFile(filePath: string, patterns: string[]): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const baseName = path.posix.basename(normalized);
  for (const pat of patterns) {
    const rx = globToRegex(pat.trim());
    if (rx.test(normalized) || rx.test(baseName)) {
      return true;
    }
  }
  return false;
}

/**
 * Lightweight zero-dependency parser for `.reviewer.yml` supporting:
 * - ignore: list of glob strings
 * - custom_rules: list of team rule strings
 * - system_invariants: list of system-wide invariant rules (strings or {id, rule, severity})
 * - ai: { base_url, model, max_chunk_chars }
 */
export function parseReviewerYaml(yamlText: string): ReviewerConfig {
  const config: ReviewerConfig = {
    ignore: [...DEFAULT_IGNORE_PATTERNS],
    customRules: [],
    systemInvariants: [],
    ai: { maxChunkChars: 12000 },
  };

  let section: "none" | "ignore" | "custom_rules" | "system_invariants" | "ai" = "none";
  let invCounter = 1;
  let pendingInv: { id: string; rule: string; severity?: "CRITICAL" | "HIGH" | "MEDIUM" } | null = null;

  const flushPendingInv = () => {
    if (pendingInv && pendingInv.rule) {
      config.systemInvariants.push(pendingInv);
    }
    pendingInv = null;
  };

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Top-level section headers
    if (/^ignore\s*:/i.test(rawLine)) {
      flushPendingInv();
      section = "ignore";
      continue;
    }
    if (/^custom_rules\s*:/i.test(rawLine)) {
      flushPendingInv();
      section = "custom_rules";
      continue;
    }
    if (/^system_invariants\s*:/i.test(rawLine)) {
      flushPendingInv();
      section = "system_invariants";
      continue;
    }
    if (/^ai\s*:/i.test(rawLine)) {
      flushPendingInv();
      section = "ai";
      continue;
    }

    const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");

    if (section === "ignore" && trimmed.startsWith("- ")) {
      const val = unquote(trimmed.slice(2));
      if (val && !config.ignore.includes(val)) config.ignore.push(val);
    } else if (section === "custom_rules" && trimmed.startsWith("- ")) {
      const val = unquote(trimmed.slice(2));
      if (val) config.customRules.push(val);
    } else if (section === "system_invariants") {
      if (trimmed.startsWith("- id:")) {
        flushPendingInv();
        pendingInv = { id: unquote(trimmed.slice(5)), rule: "" };
      } else if (trimmed.startsWith("- rule:")) {
        flushPendingInv();
        pendingInv = { id: `SYS-${invCounter++}`, rule: unquote(trimmed.slice(7)) };
      } else if (trimmed.startsWith("- ")) {
        flushPendingInv();
        config.systemInvariants.push({
          id: `SYS-${invCounter++}`,
          rule: unquote(trimmed.slice(2)),
          severity: "HIGH",
        });
      } else if (pendingInv && trimmed.startsWith("rule:")) {
        pendingInv.rule = unquote(trimmed.slice(5));
      } else if (pendingInv && trimmed.startsWith("severity:")) {
        const sev = unquote(trimmed.slice(9)).toUpperCase();
        if (sev === "CRITICAL" || sev === "HIGH" || sev === "MEDIUM") {
          pendingInv.severity = sev;
        }
      }
    } else if (section === "ai") {
      const kv = trimmed.match(/^([a-zA-Z0-9_]+)\s*:\s*(.+)$/);
      if (kv) {
        const key = kv[1].toLowerCase();
        const val = unquote(kv[2]);
        if (key === "base_url") config.ai!.baseUrl = val;
        if (key === "model") config.ai!.model = val;
        if (key === "max_chunk_chars") {
          const n = Number(val);
          if (!Number.isNaN(n) && n >= 1000) config.ai!.maxChunkChars = n;
        }
      }
    }
  }

  flushPendingInv();
  return config;
}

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

export function serializeReviewerYaml(config: ReviewerConfig): string {
  const lines: string[] = [
    "# InvariantGate Repository Configuration (.reviewer.yml)",
    "",
  ];

  if (config.ai) {
    lines.push("ai:");
    if (config.ai.baseUrl) lines.push(`  base_url: ${config.ai.baseUrl}`);
    if (config.ai.model) lines.push(`  model: ${config.ai.model}`);
    if (config.ai.maxChunkChars) lines.push(`  max_chunk_chars: ${config.ai.maxChunkChars}`);
    lines.push("");
  }

  lines.push("ignore:");
  for (const pat of config.ignore) {
    lines.push(`  - "${pat}"`);
  }
  lines.push("");

  lines.push("custom_rules:");
  if (config.customRules.length === 0) {
    lines.push("  # - \"Never leave debug console.log statements in production handlers\"");
  } else {
    for (const r of config.customRules) {
      lines.push(`  - "${r.replace(/"/g, '\\"')}"`);
    }
  }
  lines.push("");

  lines.push("system_invariants:");
  for (const inv of config.systemInvariants) {
    lines.push(`  - id: ${inv.id}`);
    lines.push(`    severity: ${inv.severity ?? "HIGH"}`);
    lines.push(`    rule: "${inv.rule.replace(/"/g, '\\"')}"`);
  }
  lines.push("");

  return lines.join("\n");
}

export function saveReviewerConfig(repoRoot: string, config: ReviewerConfig): string {
  const targetPath = path.join(repoRoot, ".reviewer.yml");
  fs.writeFileSync(targetPath, serializeReviewerYaml(config), "utf8");
  return targetPath;
}
