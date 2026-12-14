import api from "./api.service";

export interface ApiToken {
  id: string;
  createdAt: string;
  name: string;
  prefix: string;
  scopes: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
}

export interface CreateApiToken {
  name: string;
  scopes?: string[];
  expiresAt?: string;
}

const list = async (): Promise<ApiToken[]> => {
  return (await api.get("/users/me/tokens")).data;
};

const create = async (
  data: CreateApiToken,
): Promise<ApiToken & { secret: string }> => {
  return (await api.post("/users/me/tokens", data)).data;
};

const remove = async (id: string) => {
  await api.delete(`/users/me/tokens/${id}`);
};

export default { list, create, remove };
