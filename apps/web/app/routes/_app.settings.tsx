import React from "react";
import { useNavigate } from "react-router";
import type { MetaFunction } from "react-router";
import SettingsPage from "~/components/SettingsPage";
import { useAppLayout } from "./_app";

export const meta: MetaFunction = () => [{ title: "Settings — InvariantGate" }];

export default function SettingsRoute() {
  const {
    aiBaseUrl,
    setAiBaseUrl,
    aiModel,
    setAiModel,
    aiApiKey,
    setAiApiKey,
    scanning,
    handleScanLocalRepo,
    handleClearDb,
    setNotice,
  } = useAppLayout();
  const navigate = useNavigate();

  return (
    <SettingsPage
      aiBaseUrl={aiBaseUrl}
      aiModel={aiModel}
      aiApiKey={aiApiKey}
      onChangeBaseUrl={setAiBaseUrl}
      onChangeModel={setAiModel}
      onChangeApiKey={setAiApiKey}
      onSave={() => {
        setNotice({ kind: "info", text: `Saved AI provider settings (${aiModel})` });
        navigate("/?tab=check");
      }}
      onScanRepo={handleScanLocalRepo}
      onClearDb={handleClearDb}
      scanning={scanning}
    />
  );
}
