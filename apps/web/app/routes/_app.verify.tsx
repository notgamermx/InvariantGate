import React from "react";
import type { MetaFunction } from "react-router";
import VerifyGraphPage from "~/components/VerifyGraphPage";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Verify — System Truth Graph — InvariantGate" }];

export default function VerifyRoute() {
  const { snapshot, setSnapshot, scanning, handleScanLocalRepo, setNotice } = useAppLayout();

  return (
    <VerifyGraphPage
      snapshot={snapshot}
      scanning={scanning}
      onScanRepo={handleScanLocalRepo}
      onSnapshotUpdated={(next, msg) => {
        setSnapshot(next);
        setNotice({ kind: "info", text: msg });
      }}
    />
  );
}
