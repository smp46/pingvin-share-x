import {
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  Group,
  Modal,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { TbExternalLink, TbInfoCircle } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import useTranslate from "../../hooks/useTranslate.hook";
import analyticsService, {
  AnalyticsStatus,
} from "../../services/analytics.service";
import toast from "../../utils/toast.util";

export const ANALYTICS_DOCS_URL =
  "https://smp46.github.io/pingvin-share-x/setup/analytics";

export function AnalyticsPreviewButton({
  variant = "subtle",
}: {
  variant?: string;
}) {
  const t = useTranslate();
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(false);
  const [json, setJson] = useState("");

  const open = async () => {
    setLoading(true);
    try {
      const preview = await analyticsService.getPreview();
      setJson(JSON.stringify(preview, null, 2));
      setOpened(true);
    } catch (e) {
      toast.axiosError(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title={<Title order={4}>{t("admin.analytics.preview.title")}</Title>}
        zIndex={1000}
        size="lg"
        centered
      >
        <Stack>
          <Text size="sm" color="dimmed">
            <FormattedMessage id="admin.analytics.preview.description" />
          </Text>
          <Code block style={{ maxHeight: 400, overflow: "auto" }}>
            {json}
          </Code>
        </Stack>
      </Modal>
      <Button variant={variant} loading={loading} onClick={open}>
        <FormattedMessage id="admin.analytics.card.preview" />
      </Button>
    </>
  );
}

export default function AnalyticsConsentCard({
  onDecided,
  onSavingChange,
}: {
  onDecided?: () => void | Promise<void>;
  onSavingChange?: (saving: boolean) => void;
}) {
  const t = useTranslate();
  const [status, setStatus] = useState<AnalyticsStatus | null>(null);
  const [submitting, setSubmitting] = useState<boolean | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const loadStatus = () => {
    setLoadingStatus(true);
    setLoadFailed(false);
    analyticsService
      .getStatus()
      .then(setStatus)
      .catch(() => setLoadFailed(true))
      .finally(() => setLoadingStatus(false));
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const choose = async (enabled: boolean) => {
    setSubmitting(enabled);
    onSavingChange?.(true);
    try {
      await analyticsService.setConsent(enabled);
      await onDecided?.();
    } catch (e) {
      toast.error(t("admin.analytics.card.error"));
    } finally {
      setSubmitting(null);
      onSavingChange?.(false);
    }
  };

  const isYaml = status?.configSource === "yaml";
  const showButtons = !!status && !isYaml && !status.disabledByEnv;

  return (
    <Stack spacing="xs">
      {status?.disabledByEnv && (
        <Group>
          <Badge color="gray">
            <FormattedMessage id="admin.analytics.card.disabledByEnv" />
          </Badge>
        </Group>
      )}
      <Text size="sm">
        <FormattedMessage id="admin.analytics.card.line1" />
      </Text>
      <Text size="sm">
        <FormattedMessage id="admin.analytics.card.line2" />
      </Text>
      <Text size="sm">
        <FormattedMessage id="admin.analytics.card.line3" />
      </Text>
      <Anchor
        href={ANALYTICS_DOCS_URL}
        target="_blank"
        rel="noopener noreferrer"
        size="sm"
      >
        <Group spacing={4}>
          <FormattedMessage id="admin.analytics.card.docs" />
          <TbExternalLink size={14} />
        </Group>
      </Anchor>
      {isYaml && (
        <Alert variant="light" icon={<TbInfoCircle />}>
          <FormattedMessage id="admin.analytics.card.yaml" />
        </Alert>
      )}
      {loadFailed && (
        <Group spacing="sm">
          <Text size="sm" color="red">
            <FormattedMessage id="admin.analytics.card.loadError" />
          </Text>
          <Button
            variant="default"
            size="xs"
            loading={loadingStatus}
            onClick={loadStatus}
          >
            <FormattedMessage id="admin.analytics.card.retry" />
          </Button>
        </Group>
      )}
      <Group mt="xs" spacing="sm">
        {showButtons && (
          <>
            <Button
              variant="default"
              w={120}
              loading={submitting === true}
              disabled={submitting === false}
              onClick={() => choose(true)}
            >
              <FormattedMessage id="admin.analytics.card.enable" />
            </Button>
            <Button
              variant="default"
              w={120}
              loading={submitting === false}
              disabled={submitting === true}
              onClick={() => choose(false)}
            >
              <FormattedMessage id="admin.analytics.card.decline" />
            </Button>
          </>
        )}
        <AnalyticsPreviewButton />
      </Group>
    </Stack>
  );
}
