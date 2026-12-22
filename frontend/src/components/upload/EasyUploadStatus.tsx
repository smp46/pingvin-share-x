import { Alert, Stack, Text, Title } from "@mantine/core";
import { TbCheck, TbCloudUpload } from "react-icons/tb";
import { FormattedMessage } from "react-intl";

const EasyUploadStatus = ({
  isUploading,
  sentFilesCount,
  canUploadMore,
}: {
  isUploading: boolean;
  sentFilesCount: number;
  canUploadMore: boolean;
}) => {
  if (isUploading) {
    return (
      <Alert
        mb="xl"
        icon={<TbCloudUpload size={20} />}
        title={<FormattedMessage id="upload.easy.uploading.title" />}
      >
        <FormattedMessage id="upload.easy.uploading.description" />
      </Alert>
    );
  }

  if (sentFilesCount === 0) return null;

  if (!canUploadMore) {
    return (
      <Stack align="center" justify="center" spacing="xs" mih="50vh">
        <TbCheck size={48} color="green" />
        <Title order={3} align="center">
          <FormattedMessage id="upload.easy.finished.title" />
        </Title>
        <Text color="dimmed" align="center">
          <FormattedMessage
            id="upload.easy.finished.description"
            values={{ count: sentFilesCount }}
          />
        </Text>
      </Stack>
    );
  }

  return (
    <Alert
      mb="xl"
      color="green"
      icon={<TbCheck size={20} />}
      title={<FormattedMessage id="upload.easy.sent.title" />}
    >
      <FormattedMessage
        id="upload.easy.sent.description"
        values={{ count: sentFilesCount }}
      />
    </Alert>
  );
};

export default EasyUploadStatus;
