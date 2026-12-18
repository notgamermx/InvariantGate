import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [reactRouter(), tsconfigPaths()],
  ssr: {
    external: ["@invariantgate/core", "web-tree-sitter", "tree-sitter-wasms", "node:sqlite"],
  },
  optimizeDeps: {
    exclude: ["@invariantgate/core", "web-tree-sitter", "tree-sitter-wasms"],
  },
});
