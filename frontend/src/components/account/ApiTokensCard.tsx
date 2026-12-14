import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Code,
  CopyButton,
  Group,
  Modal,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { useEffect, useState } from "react";
import { TbAlertTriangle, TbCheck, TbCopy, TbKey, TbTrash } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import useTranslate from "../../hooks/useTranslate.hook";
import apiTokenService, { ApiToken } from "../../services/apiToken.service";
import toast from "../../utils/toast.util";

const ALL_SCOPES = ["shares:read", "shares:write", "admin"];

const formatDate = (value: string | null) =>
  value ? new Date(value).toLocaleString() : null;

export const ApiTokensCard = () => {
  const t = useTranslate();
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiToken | null>(null);

  const form = useForm({
    initialValues: {
      name: "",
      scopes: ["shares:read", "shares:write"] as string[],
      expiresInDays: "",
    },
  });

  const loadTokens = () =>
    apiTokenService
      .list()
      .then(setTokens)
      .catch(toast.axiosError);

  useEffect(() => {
    loadTokens();
  }, []);

  const createToken = form.onSubmit((values) => {
    const expiresAt = values.expiresInDays
      ? new Date(
          Date.now() + parseInt(values.expiresInDays) * 24 * 60 * 60 * 1000,
        ).toISOString()
      : undefined;

    apiTokenService
      .create({
        name: values.name,
        scopes: values.scopes,
        expiresAt,
      })
      .then((token) => {
        setCreatedSecret(token.secret);
        form.reset();
        loadTokens();
      })
      .catch(toast.axiosError);
  });

  const revokeToken = (token: ApiToken) =>
    apiTokenService
      .remove(token.id)
      .then(() => {
        toast.success(t("account.card.apiTokens.notify.revoked"));
        setRevokeTarget(null);
        loadTokens();
      })
      .catch(toast.axiosError);

  const closeCreateModal = () => {
    setCreateOpen(false);
    setCreatedSecret(null);
  };

  return (
    <>
      <Title order={5} mb="xs">
        <FormattedMessage id="account.card.apiTokens.title" />
      </Title>
      <Text size="sm" color="dimmed" mb="sm">
        <FormattedMessage id="account.card.apiTokens.description" />
      </Text>

      {tokens.length ? (
        <Table highlightOnHover verticalSpacing="xs">
          <thead>
            <tr>
              <th>
                <FormattedMessage id="account.card.apiTokens.table.name" />
              </th>
              <th>
                <FormattedMessage id="account.card.apiTokens.table.token" />
              </th>
              <th>
                <FormattedMessage id="account.card.apiTokens.table.scopes" />
              </th>
              <th>
                <FormattedMessage id="account.card.apiTokens.table.lastUsed" />
              </th>
              <th>
                <FormattedMessage id="account.card.apiTokens.table.expires" />
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tokens.map((token) => (
              <tr key={token.id}>
                <td>{token.name}</td>
                <td>
                  <Code>{token.prefix}…</Code>
                </td>
                <td>
                  <Group spacing={4}>
                    {token.scopes.split(",").map((scope) => (
                      <Badge
                        key={scope}
                        size="sm"
                        color={scope === "admin" ? "red" : "blue"}
                      >
                        {scope}
                      </Badge>
                    ))}
                  </Group>
                </td>
                <td>
                  <Text size="sm" style={{ whiteSpace: "nowrap" }}>
                    {formatDate(token.lastUsedAt) ?? (
                      <FormattedMessage id="account.card.apiTokens.never" />
                    )}
                  </Text>
                </td>
                <td>
                  <Text size="sm" style={{ whiteSpace: "nowrap" }}>
                    {formatDate(token.expiresAt) ?? (
                      <FormattedMessage id="account.card.apiTokens.never" />
                    )}
                  </Text>
                </td>
                <td>
                  <Tooltip label={t("account.card.apiTokens.revoke")}>
                    <ActionIcon
                      color="red"
                      variant="light"
                      onClick={() => setRevokeTarget(token)}
                    >
                      <TbTrash size={16} />
                    </ActionIcon>
                  </Tooltip>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Text size="sm" color="dimmed">
          <FormattedMessage id="account.card.apiTokens.none" />
        </Text>
      )}

      <Group position="right" mt="md">
        <Button
          variant="light"
          leftIcon={<TbKey size={16} />}
          onClick={() => setCreateOpen(true)}
        >
          <FormattedMessage id="account.card.apiTokens.create" />
        </Button>
      </Group>

      <Modal
        opened={createOpen}
        onClose={closeCreateModal}
        title={
          createdSecret ? (
            <FormattedMessage id="account.card.apiTokens.secret.title" />
          ) : (
            <FormattedMessage id="account.card.apiTokens.create" />
          )
        }
      >
        {createdSecret ? (
          <Stack>
            <Alert
              color="yellow"
              icon={<TbAlertTriangle size={18} />}
              title={t("account.card.apiTokens.secret.warningTitle")}
            >
              <FormattedMessage id="account.card.apiTokens.secret.warning" />
            </Alert>
            <Code block style={{ wordBreak: "break-all" }}>
              {createdSecret}
            </Code>
            <Group position="right">
              <CopyButton value={createdSecret}>
                {({ copied, copy }) => (
                  <Button
                    color={copied ? "teal" : "blue"}
                    leftIcon={copied ? <TbCheck size={16} /> : <TbCopy size={16} />}
                    onClick={copy}
                  >
                    {copied
                      ? t("account.card.apiTokens.secret.copied")
                      : t("account.card.apiTokens.secret.copy")}
                  </Button>
                )}
              </CopyButton>
              <Button variant="default" onClick={closeCreateModal}>
                <FormattedMessage id="common.button.done" />
              </Button>
            </Group>
          </Stack>
        ) : (
          <form onSubmit={createToken}>
            <Stack>
              <TextInput
                label={t("account.card.apiTokens.form.name")}
                placeholder={t("account.card.apiTokens.form.namePlaceholder")}
                required
                {...form.getInputProps("name")}
              />
              <Checkbox.Group
                label={t("account.card.apiTokens.form.scopes")}
                {...form.getInputProps("scopes")}
              >
                <Stack spacing={4} mt={4}>
                  {ALL_SCOPES.map((scope) => (
                    <Checkbox
                      key={scope}
                      value={scope}
                      label={t(`account.card.apiTokens.scope.${scope}`)}
                    />
                  ))}
                </Stack>
              </Checkbox.Group>
              <TextInput
                label={t("account.card.apiTokens.form.expiresInDays")}
                placeholder={t("account.card.apiTokens.form.expiresInDaysPlaceholder")}
                type="number"
                min={1}
                {...form.getInputProps("expiresInDays")}
              />
              <Group position="right">
                <Button type="submit">
                  <FormattedMessage id="common.button.create" />
                </Button>
              </Group>
            </Stack>
          </form>
        )}
      </Modal>

      <Modal
        opened={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        title={t("account.card.apiTokens.revokeConfirmTitle")}
      >
        <Stack>
          <Text size="sm">
            {t("account.card.apiTokens.revokeConfirmMessage", {
              name: revokeTarget?.name ?? "",
            })}
          </Text>
          <Group position="right">
            <Button variant="default" onClick={() => setRevokeTarget(null)}>
              <FormattedMessage id="common.button.cancel" />
            </Button>
            <Button
              color="red"
              onClick={() => revokeTarget && revokeToken(revokeTarget)}
            >
              <FormattedMessage id="account.card.apiTokens.revoke" />
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
};

export default ApiTokensCard;
