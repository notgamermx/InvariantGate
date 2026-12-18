import React from "react";
import { useNavigate } from "react-router";
import type { MetaFunction } from "react-router";
import AutomationsPage from "~/components/AutomationsPage";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Automations — InvariantGate" }];

export default function AutomationsRoute() {
  const {
    workflowExists,
    reviewerConfigExists,
    scanning,
    evaluations,
    setSelectedEvalId,
    handleScanLocalRepo,
    workflowYaml,
  } = useAppLayout();
  const navigate = useNavigate();

  return (
    <AutomationsPage
      workflowExists={workflowExists}
      reviewerConfigExists={reviewerConfigExists}
      scanning={scanning}
      evaluations={evaluations}
      onScanRepo={handleScanLocalRepo}
      onOpenCheckPr={() => navigate("/?tab=check")}
      onInspectEvaluation={(id) => {
        setSelectedEvalId(id);
        navigate("/");
      }}
      workflowYaml={workflowYaml}
    />
  );
}
