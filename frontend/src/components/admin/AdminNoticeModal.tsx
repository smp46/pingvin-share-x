import {
  Modal,
  Text,
  Checkbox,
  Button,
  Group,
  Anchor,
  Stack,
  Badge,
} from "@mantine/core";
import { useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import { TbAlertTriangle, TbExternalLink } from "react-icons/tb";
import analyticsService from "../../services/analytics.service";
import AnalyticsConsentCard from "./AnalyticsConsentCard";

export interface AdminNotice {
  id: string;
  title: string;
  message: string;
  actionLink?: string;
  component?: string;
}

interface Props {
  notice: AdminNotice | null;
  onDismiss: (id: string) => Promise<void>;
}

export default function AdminNoticeModal({ notice, onDismiss }: Props) {
  const intl = useIntl();
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!notice) return null;

  if (notice.component === "analytics-consent") {
    // Closing = "No thanks", except in YAML mode where consent is not editable.
    const handleClose = async () => {
      try {
        const status = await analyticsService.getStatus();
        if (status.configSource !== "yaml" && !status.disabledByEnv) {
          await analyticsService.setConsent(false);
        }
      } catch {
        // dismiss anyway
      }
      await onDismiss(notice.id);
    };

    return (
      <Modal
        opened
        onClose={handleClose}
        closeOnClickOutside={false}
        closeOnEscape={false}
        centered
        size="lg"
        title={
          <Text weight={700}>
            {intl.formatMessage({ id: "admin.analytics.card.title" })}
          </Text>
        }
      >
        <AnalyticsConsentCard onDecided={() => onDismiss(notice.id)} />
      </Modal>
    );
  }

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await onDismiss(notice.id);
      setConfirmed(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      opened={!!notice}
      onClose={() => {}}
      withCloseButton={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      title={
        <Group spacing="xs">
          <TbAlertTriangle color="red" size={24} />
          <Badge color="red" variant="filled">
            <FormattedMessage id="admin.notice.modal.headerTag" />
          </Badge>
        </Group>
      }
      centered
      size="lg"
    >
      <Stack spacing="md">
        <div>
          <Text weight={700} size="lg" mb={4}>
            {notice.title}
          </Text>
          <Text size="sm" color="dimmed">
            {notice.message}
          </Text>
        </div>

        {notice.actionLink && (
          <Anchor
            href={notice.actionLink}
            target="_blank"
            rel="noopener noreferrer"
            size="sm"
          >
            <Group spacing={4}>
              <FormattedMessage id="admin.notice.modal.docsLink" />
              <TbExternalLink size={14} />
            </Group>
          </Anchor>
        )}

        <Checkbox
          checked={confirmed}
          onChange={(e) => setConfirmed(e.currentTarget.checked)}
          label={intl.formatMessage({
            id: "admin.notice.modal.defaultCheckboxLabel",
          })}
          color="red"
        />

        <Text size="xs" color="dimmed" fs="italic">
          <FormattedMessage id="admin.notice.modal.globalNoticeFooter" />
        </Text>

        <Group position="right" mt="xs">
          <Button
            color="red"
            disabled={!confirmed}
            loading={submitting}
            onClick={handleConfirm}
          >
            {submitting ? (
              <FormattedMessage id="admin.notice.modal.button.acknowledging" />
            ) : (
              <FormattedMessage id="admin.notice.modal.button.acknowledge" />
            )}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
