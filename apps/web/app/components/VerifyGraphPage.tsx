import React, { useEffect, useState } from "react";
import type { EntityType, FactStatus, TruthGraphSnapshot } from "@invariantgate/core";
import { FolderSearch, Plus, X } from "lucide-react";
import TruthGraphCanvas from "./TruthGraphCanvas";

interface VerifyGraphPageProps {
  snapshot: TruthGraphSnapshot;
  scanning: boolean;
  onScanRepo: () => void;
  onSnapshotUpdated: (next: TruthGraphSnapshot, msg: string) => void;
}

export default function VerifyGraphPage({
  snapshot,
  scanning,
  onScanRepo,
  onSnapshotUpdated,
}: VerifyGraphPageProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!showAdd) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAdd(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showAdd]);
  const [entityName, setEntityName] = useState("");
  const [entityType, setEntityType] = useState<EntityType>("service");
  const [ownerHandle, setOwnerHandle] = useState("");
  const [predicate, setPredicate] = useState("service_replicas");
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<FactStatus>("ACTIVE");
  const [sourceRef, setSourceRef] = useState("");
  const [notes, setNotes] = useState("");

  const handleAddFact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entityName.trim() || !predicate.trim() || !value.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/facts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityName,
          entityType,
          ownerHandle,
          predicate,
          value,
          status,
          sourceRef,
          notes,
        }),
      });
      const data = (await res.json()) as any;
      if (data.snapshot) {
        onSnapshotUpdated(
          data.snapshot,
          `Recorded ${entityName}.${predicate} = ${value} in System Truth Graph`
        );
        setEntityName("");
        setValue("");
        setSourceRef("");
        setNotes("");
        setShowAdd(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">System Truth Graph (C2)</h2>
          <p className="text-xs text-[#9A9AA3]">
            Record active system truths (replicas, auth classification, idempotency). Recording a
            new value automatically supersedes older facts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onScanRepo}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#2A2A32] bg-[#17171C] hover:border-[#42424E] text-xs text-[#E4E4E7] transition disabled:opacity-50"
          >
            <FolderSearch className="h-3.5 w-3.5" />
            {scanning ? "Scanning..." : "Scan Repo"}
          </button>
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Fact
          </button>
        </div>
      </div>

      {showAdd && (
        <form
          onSubmit={handleAddFact}
          className="rounded-xl border border-[#2C2C35] bg-[#16161B] p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">
              Add or Supersede System Truth Fact
            </span>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="text-[#8E8E98] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              placeholder="Entity (e.g. billing-api)"
              value={entityName}
              onChange={(e) => setEntityName(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none focus:border-[#52525E]"
            />
            <select
              value={entityType}
              onChange={(e) => setEntityType(e.target.value as EntityType)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white focus:outline-none"
            >
              <option value="service">service</option>
              <option value="endpoint">endpoint</option>
              <option value="cache">cache</option>
              <option value="external_service">external_service</option>
            </select>
            <select
              value={predicate}
              onChange={(e) => setPredicate(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none"
            >
              <option value="service_replicas">service_replicas</option>
              <option value="field_class">field_class</option>
              <option value="endpoint_idempotent">endpoint_idempotent</option>
              <option value="redis_invalidation_on_revoke">redis_invalidation_on_revoke</option>
            </select>
            <input
              type="text"
              placeholder="Value (e.g. 12, auth_critical, false)"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none focus:border-[#52525E]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              placeholder="Owner handle (e.g. @platform-team)"
              value={ownerHandle}
              onChange={(e) => setOwnerHandle(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none"
            />
            <input
              type="text"
              placeholder="Source ref (e.g. k8s/prod.yaml#L19)"
              value={sourceRef}
              onChange={(e) => setSourceRef(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none"
            />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as FactStatus)}
              className="h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] font-mono text-xs text-white focus:outline-none"
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="UNKNOWN">UNKNOWN (triggers C6)</option>
            </select>
          </div>

          <input
            type="text"
            placeholder="Optional note or architectural rationale"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full h-9 px-3 rounded-lg bg-[#0F0F12] border border-[#2A2A32] text-xs text-white focus:outline-none"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="h-8 px-4 rounded-lg bg-white hover:bg-neutral-200 text-[#0B0B0D] text-xs font-medium transition disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Fact"}
            </button>
          </div>
        </form>
      )}

      <TruthGraphCanvas snapshot={snapshot} />
    </div>
  );
}
