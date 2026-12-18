import React from "react";
import type { MetaFunction } from "react-router";
import McpConsolePage from "~/components/McpConsolePage";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "MCP Agent — InvariantGate" }];

const MCP_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      invariantgate: {
        command: "node",
        args: ["packages/mcp-server/dist/index.js"],
      },
    },
  },
  null,
  2
);

export default function McpRoute() {
  const { snapshot, dbPath } = useAppLayout();

  return <McpConsolePage snapshot={snapshot} dbPath={dbPath} mcpSnippet={MCP_SNIPPET} />;
}
