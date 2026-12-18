import React from "react";
import type { MetaFunction } from "react-router";
import SecureRulesStudio from "~/components/SecureRulesStudio";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Secure — Rules Studio — InvariantGate" }];

export default function SecureRoute() {
  const { snapshot, setSnapshot, reviewerConfig, setReviewerConfig, setNotice } = useAppLayout();

  return (
    <SecureRulesStudio
      snapshot={snapshot}
      reviewerConfig={reviewerConfig}
      onUpdated={(nextSnap, nextCfg, msg) => {
        setSnapshot(nextSnap);
        if (nextCfg) setReviewerConfig(nextCfg);
        if (msg) setNotice({ kind: "info", text: msg });
      }}
    />
  );
}
