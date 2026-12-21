import React from "react";
import { useNavigate } from "react-router";
import type { MetaFunction } from "react-router";
import SettingsPage from "~/components/SettingsPage";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Settings — InvariantGate" }];

export default function SettingsRoute() {
  const {
    user,
    aiBaseUrl,
    setAiBaseUrl,
    aiModel,
    setAiModel,
    aiApiKey,
    setAiApiKey,
    externalPrMode,
    setExternalPrMode,
    externalPrDryRun,
    setExternalPrDryRun,
    externalGitHubToken,
    setExternalGitHubToken,
    scanning,
    handleScanLocalRepo,
    handleClearDb,
    setNotice,
  } = useAppLayout();
  const navigate = useNavigate();

  return (
    <SettingsPage
      userLogin={user?.login}
      aiBaseUrl={aiBaseUrl}
      aiModel={aiModel}
      aiApiKey={aiApiKey}
      onChangeBaseUrl={setAiBaseUrl}
      onChangeModel={setAiModel}
      onChangeApiKey={setAiApiKey}
      externalPrMode={externalPrMode}
      onChangeExternalPrMode={setExternalPrMode}
      externalPrDryRun={externalPrDryRun}
      onChangeExternalPrDryRun={setExternalPrDryRun}
      externalGitHubToken={externalGitHubToken}
      onChangeExternalGitHubToken={setExternalGitHubToken}
      onOpenExternalPr={() => {
        navigate("/?tab=check&mode=external");
      }}
      onSave={() => {
        setNotice({ kind: "info", text: `Saved settings (${aiModel})` });
        navigate(externalPrMode ? "/?tab=check&mode=external" : "/?tab=check");
      }}
      onScanRepo={handleScanLocalRepo}
      onClearDb={handleClearDb}
      scanning={scanning}
    />
  );
}
