import {
  Button,
  Center,
  Group,
  Space,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useModals } from "@mantine/modals";
import { hideNotification } from "@mantine/notifications";
import { AxiosError } from "axios";
import moment from "moment";
import pLimit from "p-limit";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { TbShieldLock } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import Meta from "../../components/Meta";
import Dropzone from "../../components/upload/Dropzone";
import EasyUploadStatus from "../../components/upload/EasyUploadStatus";
import FileList from "../../components/upload/FileList";
import showCompletedUploadModal from "../../components/upload/modals/showCompletedUploadModal";
import showCreateUploadModal from "../../components/upload/modals/showCreateUploadModal";
import useConfig from "../../hooks/config.hook";
import useConfirmLeave from "../../hooks/confirm-leave.hook";
import useTranslate from "../../hooks/useTranslate.hook";
import useUser from "../../hooks/user.hook";
import shareService from "../../services/share.service";
import { FileUpload } from "../../types/File.type";
import { CreateShare, Share } from "../../types/share.type";
import toast from "../../utils/toast.util";
import { useRouter } from "next/router";
import {
  getNormalizedFileName,
  validateAndFilterFiles,
} from "../../utils/file.util";
import { consumeSharedFiles } from "../../utils/shareTarget.util";
import { byteToHumanSizeString } from "../../utils/fileSize.util";
import { generateAvailableLink } from "../../utils/share.util";
import usePasswordGeneratorConfig from "../../hooks/usePasswordGeneratorConfig.hook";

const promiseLimit = pLimit(3);
let errorToastShown = false;
let createdShare: Share;

const Upload = ({
  maxShareSize,
  isReverseShare = false,
  simplified,
  easyUploadToken,
}: {
  maxShareSize?: number;
  isReverseShare: boolean;
  simplified: boolean;
  /** Token of the reverse share if it uses the easy upload */
  easyUploadToken?: string;
}) => {
  const isEasyUpload = !!easyUploadToken;
  const modals = useModals();
  const router = useRouter();
  const t = useTranslate();

  const { user } = useUser();
  const config = useConfig();
  const passwordGeneratorConfig = usePasswordGeneratorConfig();
  const [files, setFiles] = useState<FileUpload[]>([]);
  const [isUploading, setisUploading] = useState(false);
  const [sentFilesCount, setSentFilesCount] = useState(0);
  const [canUploadMore, setCanUploadMore] = useState(true);

  const filesRef = useRef<FileUpload[]>(files);
  const completingRef = useRef(false);
  filesRef.current = files;

  useConfirmLeave({
    message: t("upload.notify.confirm-leave"),
    enabled: isUploading,
  });

  const chunkSize = useRef(parseInt(config.get("share.chunkSize")));
  const preFillPasswordEnabled = config.get(
    "security.prefillGeneratedPassword",
  ) as boolean;

  maxShareSize ??= user?.shareSizeLimit
    ? parseInt(user.shareSizeLimit)
    : parseInt(config.get("share.maxSize"));

  const currentFilesSize = useMemo(() => {
    return files.reduce((acc, file) => acc + file.size, 0);
  }, [files]);

  const autoOpenCreateUploadModal = config.get("share.autoOpenShareModal");

  const uploadFiles = async (share: CreateShare, files: FileUpload[]) => {
    setisUploading(true);

    try {
      const isReverseShare = router.pathname != "/upload";
      const totalSize = files.reduce((acc, file) => acc + file.size, 0);
      createdShare = await shareService.create(
        { ...share, size: totalSize },
        isReverseShare,
      );
    } catch (e) {
      toast.axiosError(e);
      setisUploading(false);
      // There is no share button to try again with the same files
      if (isEasyUpload) setFiles([]);
      return;
    }

    if (filesRef.current.length === 0) {
      shareService.remove(createdShare.id).catch(() => {});
      setisUploading(false);
      return;
    }

    const fileUploadPromises = files.map(async (file) =>
      // Limit the number of concurrent uploads to 3
      promiseLimit(async () => {
        if (!filesRef.current.includes(file)) return;

        let fileId;

        const setFileProgress = (progress: number) => {
          file.uploadingProgress = progress;
          setFiles((files) => [...files]);
        };

        setFileProgress(1);

        let chunks = Math.ceil(file.size / chunkSize.current);

        // If the file is 0 bytes, we still need to upload 1 chunk
        if (chunks == 0) chunks++;

        for (let chunkIndex = 0; chunkIndex < chunks; chunkIndex++) {
          const from = chunkIndex * chunkSize.current;
          const to = from + chunkSize.current;
          const blob = file.slice(from, to);
          try {
            await shareService
              .uploadFile(
                createdShare.id,
                blob,
                {
                  id: fileId,
                  name: getNormalizedFileName(file),
                },
                chunkIndex,
                chunks,
                (progressEvent) => {
                  if (progressEvent.total && file.size > 0) {
                    const chunkProgress =
                      progressEvent.loaded / progressEvent.total;
                    const uploadedBytesBeforeThisChunk =
                      chunkIndex * chunkSize.current;
                    const uploadedBytesInThisChunk = blob.size * chunkProgress;
                    const totalUploaded =
                      uploadedBytesBeforeThisChunk + uploadedBytesInThisChunk;
                    const overallPercent = (totalUploaded / file.size) * 100;
                    setFileProgress(
                      Math.max(Math.min(overallPercent, 99.9), 1),
                    );
                  }
                },
              )
              .then((response) => {
                fileId = response.id;
              });

            setFileProgress(((chunkIndex + 1) / chunks) * 100);
          } catch (e) {
            if (
              e instanceof AxiosError &&
              e.response?.data.error == "unexpected_chunk_index"
            ) {
              // Retry with the expected chunk index
              chunkIndex = e.response!.data!.expectedChunkIndex - 1;
              continue;
            } else if (
              isEasyUpload &&
              e instanceof AxiosError &&
              e.response?.status === 413
            ) {
              // The file exceeds the size limit or the quota, so retrying would
              // never succeed. Continue without it.
              toast.axiosError(e);
              dropRejectedFile(file);
              return;
            } else {
              setFileProgress(-1);
              // Retry after 5 seconds
              await new Promise((resolve) => setTimeout(resolve, 5000));
              chunkIndex = -1;

              continue;
            }
          }
        }
      }),
    );

    Promise.all(fileUploadPromises);
  };

  const dropRejectedFile = (file: FileUpload) => {
    filesRef.current = filesRef.current.filter((f) => f !== file);
    setFiles(filesRef.current);

    // If other files are left, the share gets completed with them. Guests can't
    // delete shares, theirs get removed by the cleanup of unfinished shares.
    if (filesRef.current.length === 0) {
      shareService.remove(createdShare.id).catch(() => {});
      setisUploading(false);
    }
  };

  const startEasyUpload = async (files: FileUpload[]) => {
    setisUploading(true);

    let id: string;
    try {
      id = await generateAvailableLink(config.get("share.shareIdLength"));
    } catch (e) {
      toast.axiosError(e);
      setisUploading(false);
      setFiles([]);
      return;
    }

    await uploadFiles(
      {
        id,
        name: moment().locale("en").format("YYYY-MM-DD HH:mm"),
        expiration: "never",
        recipients: [],
        security: {},
      },
      files,
    );
  };

  const finishEasyUpload = async (token: string, filesCount: number) => {
    // Completing a share removes the reverse share token. Set it again for the
    // next files, which fails if the link has no uses left.
    const canUploadMore = await shareService
      .setReverseShare(token)
      .then(() => true)
      .catch(() => false);

    setCanUploadMore(canUploadMore);
    setSentFilesCount((count) => count + filesCount);
    setFiles([]);
    setisUploading(false);
  };

  const showCreateUploadModalCallback = (files: FileUpload[]) => {
    showCreateUploadModal(
      modals,
      {
        isUserSignedIn: user ? true : false,
        isReverseShare,
        appUrl: config.get("general.appUrl"),
        defaultAppUrl: config.get("general.appUrl", true),
        allowUnauthenticatedShares: config.get(
          "security.allowUnauthenticatedShares",
        ),
        enableEmailRecepients: config.get("share.enableShareEmailRecipients"),
        enableUserRecipients: config.get("share.enableUserRecipients"),
        maxExpiration: user?.isAdmin
          ? { value: 0, unit: "days" }
          : config.get("share.maxExpiration"),
        defaultExpiration: config.get("share.defaultExpiration"),
        shareIdLength: config.get("share.shareIdLength"),
        simplified,
        password: passwordGeneratorConfig,
        preFillPasswordEnabled,
      },
      files,
      uploadFiles,
    );
  };

  const handleDropzoneFilesChanged = useCallback(
    (newFiles: FileUpload[]) => {
      // The previous files of an easy upload are still being sent
      if (isEasyUpload && filesRef.current.length > 0) return;

      const uploadsDirectly = isEasyUpload || autoOpenCreateUploadModal;
      const baseFiles = uploadsDirectly ? [] : filesRef.current;

      const filtered = validateAndFilterFiles(
        newFiles,
        baseFiles,
        maxShareSize!,
        (normalizedName) =>
          toast.error(
            t("upload.notify.duplicate-skipped", { name: normalizedName }),
          ),
        () =>
          toast.error(
            t("upload.dropzone.notify.file-too-big", {
              maxSize: byteToHumanSizeString(maxShareSize!),
            }),
          ),
      );
      if (filtered.length === 0) return;

      if (uploadsDirectly) {
        filesRef.current = filtered;
        setFiles(filtered);
        if (isEasyUpload) void startEasyUpload(filtered);
        else showCreateUploadModalCallback(filtered);
      } else {
        const nextFiles = [...filesRef.current, ...filtered];
        filesRef.current = nextFiles;
        setFiles(nextFiles);
      }
    },
    [
      maxShareSize,
      autoOpenCreateUploadModal,
      isEasyUpload,
      t,
      showCreateUploadModalCallback,
      startEasyUpload,
    ],
  );

  useEffect(() => {
    if (isReverseShare) return;
    const shared = router.query.shared;
    if (shared !== undefined)
      router.replace("/upload", undefined, { shallow: true });
    const notifyFailed = () => toast.error(t("upload.shared.notify.failed"));
    if (shared === "error") notifyFailed();

    consumeSharedFiles()
      .then((sharedFiles) => {
        if (shared !== "1" || sharedFiles.length === 0) return;
        modals.openConfirmModal({
          title: t("upload.shared.title"),
          children: (
            <Stack spacing="xs">
              <Text size="sm">
                <FormattedMessage
                  id="upload.shared.description"
                  values={{ count: sharedFiles.length }}
                />
              </Text>
              <Stack spacing={0} mah={200} sx={{ overflowY: "auto" }}>
                {sharedFiles.map((file, index) => (
                  <Text key={index} size="sm" weight={500}>
                    {file.name} ({byteToHumanSizeString(file.size)})
                  </Text>
                ))}
              </Stack>
            </Stack>
          ),
          labels: {
            confirm: t("upload.shared.add"),
            cancel: t("common.button.cancel"),
          },
          onConfirm: () => handleDropzoneFilesChanged(sharedFiles),
        });
      })
      .catch((e) => {
        console.error("Failed to read shared files", e);
        if (shared === "1") notifyFailed();
      });
  }, []);

  useEffect(() => {
    // Check if there are any files that failed to upload
    const fileErrorCount = files.filter(
      (file) => file.uploadingProgress == -1,
    ).length;

    if (fileErrorCount > 0) {
      if (!errorToastShown) {
        toast.error(
          t("upload.notify.count-failed", { count: fileErrorCount }),
          {
            id: "upload-failed",
            withCloseButton: false,
            autoClose: false,
          },
        );
      }
      errorToastShown = true;
    } else {
      if (errorToastShown) {
        hideNotification("upload-failed");
      }
      errorToastShown = false;
    }

    // Complete share
    if (
      files.length > 0 &&
      files.every((file) => file.uploadingProgress >= 100) &&
      fileErrorCount == 0 &&
      !completingRef.current
    ) {
      completingRef.current = true;
      shareService
        .completeShare(createdShare.id)
        .then((share) => {
          if (easyUploadToken)
            return finishEasyUpload(easyUploadToken, files.length);

          setisUploading(false);
          showCompletedUploadModal(
            modals,
            share,
            config.get("general.appUrl"),
            config.get("general.appUrl", true),
          );
          setFiles([]);
        })
        .catch(() => {
          toast.error(t("upload.notify.generic-error"));
          if (isEasyUpload) {
            setFiles([]);
            setisUploading(false);
          }
        })
        .finally(() => {
          completingRef.current = false;
        });
    }
  }, [files]);

  if (user && user.allowShare === false && !isReverseShare) {
    return (
      <>
        <Meta title={t("upload.title")} />
        <Center style={{ height: "70vh" }}>
          <Stack align="center" spacing={10}>
            <TbShieldLock size={48} color="gray" />
            <Title order={3}>
              <FormattedMessage id="upload.error.not-allowed.title" />
            </Title>
            <Text color="dimmed" align="center">
              <FormattedMessage id="upload.error.not-allowed.description" />
            </Text>
            <Space h={5} />
            <Button component={Link} href="/account/shares" variant="light">
              <FormattedMessage id="account.shares.title" />
            </Button>
          </Stack>
        </Center>
      </>
    );
  }

  if (isEasyUpload) {
    return (
      <>
        <Meta title={t("upload.title")} />
        <EasyUploadStatus
          isUploading={isUploading}
          sentFilesCount={sentFilesCount}
          canUploadMore={canUploadMore}
        />
        {!isUploading && canUploadMore && (
          <Dropzone
            title={t(
              sentFilesCount > 0
                ? "upload.easy.dropzone.title.more"
                : "upload.easy.dropzone.title",
            )}
            maxShareSize={maxShareSize}
            onFilesChanged={handleDropzoneFilesChanged}
            isUploading={isUploading}
            allowFolders={false}
          />
        )}
        {files.length > 0 && (
          <FileList<FileUpload>
            files={files}
            setFiles={setFiles}
            uploading={isUploading}
          />
        )}
      </>
    );
  }

  return (
    <>
      <Meta title={t("upload.title")} />
      <Group position="right" mb={20}>
        <Button
          loading={isUploading}
          disabled={files.length <= 0}
          onClick={() => showCreateUploadModalCallback(files)}
        >
          <FormattedMessage id="common.button.share" />
        </Button>
      </Group>
      <Dropzone
        title={
          !autoOpenCreateUploadModal && files.length > 0
            ? t("share.edit.append-upload")
            : undefined
        }
        maxShareSize={maxShareSize}
        currentFilesSize={currentFilesSize}
        onFilesChanged={handleDropzoneFilesChanged}
        isUploading={isUploading}
      />
      {files.length > 0 && (
        <FileList<FileUpload>
          files={files}
          setFiles={setFiles}
          uploading={isUploading}
        />
      )}
    </>
  );
};
export default Upload;
