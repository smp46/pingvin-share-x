import api from "./api.service";

export type AnalyticsStatus = {
  enabled: boolean;
  decided: boolean;
  disabledByEnv: boolean;
  logOnly: boolean;
  configSource: "ui" | "yaml";
  lastSentAt: string | null;
};

const getStatus = async (): Promise<AnalyticsStatus> => {
  return (await api.get("/analytics/status")).data;
};

const getPreview = async (): Promise<unknown> => {
  return (await api.get("/analytics/preview")).data;
};

const setConsent = async (enabled: boolean): Promise<void> => {
  await api.post("/analytics/consent", { enabled });
};

export default {
  getStatus,
  getPreview,
  setConsent,
};
