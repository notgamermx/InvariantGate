import React, { useState } from "react";
import type { Entity, Fact, TruthGraphSnapshot } from "@invariantgate/core";

interface TruthGraphCanvasProps {
  snapshot: TruthGraphSnapshot;
}

function getEntityStatus(facts: Fact[]): "ACTIVE" | "UNKNOWN" | "NONE" {
  if (facts.some((f) => f.status === "UNKNOWN")) return "UNKNOWN";
  if (facts.some((f) => f.status === "ACTIVE")) return "ACTIVE";
  return "NONE";
}

export default function TruthGraphCanvas({ snapshot }: TruthGraphCanvasProps) {
  const [selectedId, setSelectedId] = useState<string>(snapshot.entities[0]?.id ?? "");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "SUPERSEDED" | "UNKNOWN">("ALL");

  const selectedEntity: Entity | undefined =
    snapshot.entities.find((e) => e.id === selectedId) ?? snapshot.entities[0];
  const selectedFacts = snapshot.facts.filter(
    (f) =>
      f.entityId === selectedEntity?.id &&
      (statusFilter === "ALL" || f.status === statusFilter)
  );

  const positions = new Map<string, { x: number; y: number }>();
  const cols = 3;
  snapshot.entities.forEach((entity, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    positions.set(entity.id, {
      x: 140 + col * 270,
      y: 95 + row * 125,
    });
  });

  const rowsCount = Math.max(2, Math.ceil(snapshot.entities.length / cols));
  const svgHeight = Math.max(380, rowsCount * 125 + 60);

  const entityIds = new Set(snapshot.entities.map((e) => e.id));
  const structuralEdges = snapshot.edges.filter(
    (e) => entityIds.has(e.fromId) && entityIds.has(e.toId)
  );

  if (snapshot.entities.length === 0) {
    return (
      <div className="border border-[#222222] rounded-md bg-[#0D0D0D] p-12 text-center space-y-2">
        <div className="text-sm font-medium text-white">System Truth Graph is empty</div>
        <p className="text-xs text-[#888888] max-w-md mx-auto">
          Run <span className="font-mono text-[#CCCCCC]">node packages/cli/dist/index.js scan --repo .</span> or check
          a GitHub PR to populate real entities, replicas, CODEOWNERS, and ADR facts.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 border border-[#222222] rounded-md overflow-hidden bg-[#0D0D0D] min-h-[540px]">
      <div className="lg:col-span-8 relative bg-[#0A0A0A] border-b lg:border-b-0 lg:border-r border-[#222222] flex flex-col">
        <div className="h-10 px-4 border-b border-[#222222] bg-[#111111] flex items-center justify-between text-xs">
          <span className="font-medium text-[#EDEDED]">System Topology & Fact Graph</span>
          <div className="flex items-center gap-4 text-[11px] text-[#888888]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#30A46C]" /> Active Truth
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#F5A524]" /> Unknown (C6)
            </span>
          </div>
        </div>

        <div className="flex-1 relative overflow-auto p-4 flex items-center justify-center">
          <svg
            viewBox={`0 0 840 ${svgHeight}`}
            className="w-full max-w-[840px] h-auto select-none"
            role="img"
            aria-label="System Truth Graph"
          >
            <defs>
              <pattern id="dotGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="1" cy="1" r="1" fill="#1F1F1F" />
              </pattern>
              <marker
                id="arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#444444" />
              </marker>
            </defs>

            <rect width="840" height={svgHeight} fill="url(#dotGrid)" />

            {structuralEdges.map((edge) => {
              const from = positions.get(edge.fromId);
              const to = positions.get(edge.toId);
              if (!from || !to) return null;
              const mx = (from.x + to.x) / 2;
              const my = (from.y + to.y) / 2 - 14;
              return (
                <path
                  key={edge.id}
                  d={`M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`}
                  fill="none"
                  stroke="#333333"
                  strokeWidth="1.25"
                  markerEnd="url(#arrow)"
                />
              );
            })}

            {snapshot.entities.map((entity) => {
              const pos = positions.get(entity.id)!;
              const facts = snapshot.facts.filter((f) => f.entityId === entity.id);
              const status = getEntityStatus(facts);
              const supersededCount = facts.filter((f) => f.status === "SUPERSEDED").length;
              const isSelected = entity.id === selectedEntity?.id;
              const dotColor =
                status === "UNKNOWN" ? "#F5A524" : status === "ACTIVE" ? "#30A46C" : "#525252";

              return (
                <g
                  key={entity.id}
                  transform={`translate(${pos.x - 105}, ${pos.y - 34})`}
                  onClick={() => setSelectedId(entity.id)}
                  className="cursor-pointer"
                >
                  <rect
                    width="210"
                    height="68"
                    rx="6"
                    fill={isSelected ? "#181818" : "#111111"}
                    stroke={isSelected ? "#EDEDED" : status === "UNKNOWN" ? "#F5A524" : "#262626"}
                    strokeWidth={isSelected ? "1.5" : "1"}
                    strokeDasharray={status === "UNKNOWN" && !isSelected ? "4 3" : undefined}
                  />
                  <circle cx="16" cy="20" r="3.5" fill={dotColor} />
                  <text x="27" y="23" className="fill-[#737373] text-[9.5px] font-mono uppercase">
                    {entity.type.replace("_", " ")}
                  </text>
                  <text x="12" y="42" className="fill-[#EDEDED] text-[11.5px] font-mono font-medium">
                    {entity.name.length > 24 ? entity.name.slice(0, 23) + "…" : entity.name}
                  </text>
                  <text x="12" y="57" className="fill-[#666666] text-[10px] font-mono">
                    {facts.filter((f) => f.status === "ACTIVE").length} active
                    {supersededCount > 0 ? ` · ${supersededCount} stale` : ""}
                    {status === "UNKNOWN" ? " · 1 unknown" : ""}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className="lg:col-span-4 flex flex-col bg-[#0D0D0D]">
        <div className="p-4 border-b border-[#222222] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#737373]">
              {selectedEntity?.type}
            </span>
            {selectedEntity?.ownerHandle && (
              <span className="text-[11px] font-mono text-[#A3A3A3]">
                {selectedEntity.ownerHandle}
              </span>
            )}
          </div>
          <h3 className="font-mono text-sm font-semibold text-white">{selectedEntity?.name}</h3>
          <p className="text-xs text-[#888888] leading-relaxed">{selectedEntity?.description}</p>

          <div className="flex items-center gap-1 pt-2">
            {(["ALL", "ACTIVE", "SUPERSEDED", "UNKNOWN"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setStatusFilter(f)}
                className={`px-2 py-1 text-[10px] font-mono rounded transition ${
                  statusFilter === f
                    ? "bg-[#222222] text-white"
                    : "text-[#737373] hover:text-[#CCCCCC]"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {selectedFacts.length === 0 ? (
            <div className="text-xs text-[#666666] py-8 text-center">
              No facts matching filter for this entity.
            </div>
          ) : (
            selectedFacts.map((fact) => (
              <div
                key={fact.id}
                className={`p-3 rounded border text-xs space-y-1.5 ${
                  fact.status === "SUPERSEDED"
                    ? "border-[#1C1C1C] bg-[#0A0A0A] opacity-65"
                    : fact.status === "UNKNOWN"
                    ? "border-[#F5A524]/40 bg-[#F5A524]/[0.04]"
                    : "border-[#262626] bg-[#121212]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-mono font-medium ${
                      fact.status === "SUPERSEDED"
                        ? "line-through text-[#737373]"
                        : "text-[#EDEDED]"
                    }`}
                  >
                    {fact.predicate} = {fact.value}
                  </span>
                  <span
                    className={`text-[10px] font-mono ${
                      fact.status === "ACTIVE"
                        ? "text-[#30A46C]"
                        : fact.status === "UNKNOWN"
                        ? "text-[#F5A524]"
                        : "text-[#666666]"
                    }`}
                  >
                    {fact.status}
                  </span>
                </div>
                {fact.notes && (
                  <p className="text-[11px] text-[#999999] leading-relaxed">{fact.notes}</p>
                )}
                <div className="text-[10.5px] font-mono text-[#666666] pt-1 border-t border-[#1E1E1E] truncate">
                  {fact.sourceRef}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
