import {
  Button,
  Center,
  createStyles,
  getDefaultZIndex,
  Group,
  Text,
  useMantineColorScheme,
} from "@mantine/core";
import { Dropzone as MantineDropzone } from "@mantine/dropzone";
import { useModals } from "@mantine/modals";
import React, { ForwardedRef, useEffect, useRef, useState } from "react";
import { TbCloudUpload, TbFolder } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import useClipboardPaste from "../../hooks/useClipboardPaste.hook";
import { FileUpload } from "../../types/File.type";
import { byteToHumanSizeString } from "../../utils/fileSize.util";
import toast from "../../utils/toast.util";
import { getFilesFromEvent } from "../../utils/file.util";

const useStyles = createStyles((theme) => ({
  wrapper: {
    position: "relative",
    marginBottom: 30,
  },

  dropzone: {
    borderWidth: 1,
    paddingBottom: 50,
  },

  fullScreen: {
    position: "fixed",
    inset: 0,
    zIndex: getDefaultZIndex("modal") - 1,
    display: "grid",
    placeItems: "center",
    padding: theme.spacing.xl,
    borderWidth: 3,
    borderRadius: 0,
  },

  icon: {
    color:
      theme.colorScheme === "dark"
        ? theme.colors.dark[3]
        : theme.colors.gray[4],
  },

  control: {
    position: "absolute",
    bottom: -20,
  },

  mobileDescription: {
    display: "none",
    "@media (pointer: coarse)": {
      display: "inline",
    },
  },

  desktopDescription: {
    display: "inline",
    "@media (pointer: coarse)": {
      display: "none",
    },
  },
}));

const Dropzone = ({
  title,
  isUploading,
  maxShareSize,
  currentFilesSize = 0,
  fullScreenOnDrag = false,
  onFilesChanged,
}: {
  title?: string;
  isUploading: boolean;
  maxShareSize: number;
  currentFilesSize?: number;
  fullScreenOnDrag?: boolean;
  onFilesChanged: (files: FileUpload[]) => void;
}) => {
  const { classes, cx } = useStyles();
  const { modals } = useModals();
  const fullScreenEnabled =
    fullScreenOnDrag && !isUploading && modals.length === 0;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [dragWrapperHeight, setDragWrapperHeight] = useState<number>();
  const wrapperMinHeight = fullScreenEnabled ? dragWrapperHeight : undefined;
  const showFullScreen = wrapperMinHeight !== undefined;

  useEffect(() => {
    if (!fullScreenEnabled) {
      setDragWrapperHeight(undefined);
      return;
    }

    let dragDepth = 0;
    let dragTimeout: ReturnType<typeof setTimeout> | undefined;
    const resetDrag = () => {
      clearTimeout(dragTimeout);
      dragTimeout = undefined;
      dragDepth = 0;
      setDragWrapperHeight(undefined);
    };
    const refreshDrag = () => {
      if (dragTimeout === undefined) {
        // Keep the wrapper in the document flow when the dropzone becomes fixed.
        setDragWrapperHeight(
          wrapperRef.current?.getBoundingClientRect().height,
        );
      }
      clearTimeout(dragTimeout);
      // Some canceled external drags do not emit a final dragleave event.
      dragTimeout = setTimeout(resetDrag, 1000);
    };
    const handleDragEnter = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      dragDepth++;
      refreshDrag();
    };
    const handleDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      if (dragDepth === 0) dragDepth = 1;
      refreshDrag();
    };
    const handleDragLeave = () => {
      if (dragDepth === 0) return;
      dragDepth--;
      if (dragDepth === 0) resetDrag();
    };

    // Entering a child element also triggers dragenter/dragleave events.
    window.addEventListener("dragenter", handleDragEnter, true);
    window.addEventListener("dragover", handleDragOver, true);
    window.addEventListener("dragleave", handleDragLeave, true);
    window.addEventListener("drop", resetDrag, true);
    window.addEventListener("dragend", resetDrag, true);
    window.addEventListener("blur", resetDrag);

    return () => {
      clearTimeout(dragTimeout);
      window.removeEventListener("dragenter", handleDragEnter, true);
      window.removeEventListener("dragover", handleDragOver, true);
      window.removeEventListener("dragleave", handleDragLeave, true);
      window.removeEventListener("drop", resetDrag, true);
      window.removeEventListener("dragend", resetDrag, true);
      window.removeEventListener("blur", resetDrag);
    };
  }, [fullScreenEnabled]);

  useClipboardPaste({
    onFiles: onFilesChanged,
    disabled: isUploading,
  });
  const openRef = useRef<() => void>();
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const [isFirefox, setIsFirefox] = useState(false);
  const { colorScheme } = useMantineColorScheme();
  const dark = colorScheme === "dark";

  useEffect(() => {
    setIsMounted(true);
    setIsMac(/Macintosh|Mac OS X/.test(navigator.userAgent));
    setIsFirefox(/Firefox/.test(navigator.userAgent));
  }, []);

  const isFolderUploadSupported =
    isMounted &&
    typeof HTMLInputElement !== "undefined" &&
    "webkitdirectory" in HTMLInputElement.prototype;

  const handleFolderSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const filesList = event.target.files;
    if (!filesList) return;
    const filesArray = Array.from(filesList) as FileUpload[];

    const files = filesArray.map((newFile) => {
      newFile.uploadingProgress = 0;
      return newFile;
    });

    onFilesChanged(files);
    event.target.value = "";
  };

  function dropzoneMessageId(mobile: boolean) {
    if (mobile) {
      return !isFolderUploadSupported
        ? "upload.dropzone.description.mobile.no-folder"
        : "upload.dropzone.description.mobile";
    } else if (isFirefox) {
      return !isFolderUploadSupported
        ? "upload.dropzone.description.desktop.firefox.no-folder"
        : "upload.dropzone.description.desktop.firefox";
    }
    return !isFolderUploadSupported
      ? "upload.dropzone.description.desktop.no-folder"
      : "upload.dropzone.description.desktop";
  }

  return (
    <div
      className={classes.wrapper}
      ref={wrapperRef}
      style={{ minHeight: wrapperMinHeight }}
    >
      <input
        type="file"
        ref={folderInputRef}
        style={{ display: "none" }}
        {...({
          webkitdirectory: "",
          directory: "",
        } as any)}
        multiple
        onChange={handleFolderSelect}
      />
      <MantineDropzone
        onReject={(e) => {
          toast.error(e[0].errors[0].message);
        }}
        disabled={isUploading}
        openRef={openRef as ForwardedRef<() => void>}
        getFilesFromEvent={getFilesFromEvent}
        onDrop={(files: FileUpload[]) => {
          files = files.map((newFile) => {
            newFile.uploadingProgress = 0;
            return newFile;
          });
          onFilesChanged(files);
        }}
        className={cx(classes.dropzone, {
          [classes.fullScreen]: showFullScreen,
        })}
        radius="md"
      >
        <div style={{ pointerEvents: "none" }}>
          <Group position="center">
            <TbCloudUpload size={50} />
          </Group>
          <Text align="center" weight={700} size="lg" mt="xl">
            {title || <FormattedMessage id="upload.dropzone.title" />}
          </Text>
          <Text
            align="center"
            size="sm"
            mt="xs"
            color="dimmed"
            display={showFullScreen ? "none" : undefined}
          >
            <span className={classes.mobileDescription}>
              <FormattedMessage
                id={
                  isMounted
                    ? dropzoneMessageId(true)
                    : "upload.dropzone.description.mobile"
                }
                values={{
                  maxSize: byteToHumanSizeString(maxShareSize),
                }}
              />
            </span>
            <span className={classes.desktopDescription}>
              <FormattedMessage
                id={
                  isMounted
                    ? dropzoneMessageId(false)
                    : "upload.dropzone.description.desktop"
                }
                values={{
                  maxSize: byteToHumanSizeString(maxShareSize),
                  shortcut: isMac ? "⌘+V" : "Ctrl+V",
                }}
              />
            </span>
          </Text>
        </div>
      </MantineDropzone>
      <Center>
        {isFolderUploadSupported && (
          <Button
            className={classes.control}
            variant={dark ? "filled" : "light"}
            size="sm"
            radius="xl"
            disabled={isUploading}
            onClick={() => folderInputRef.current?.click()}
          >
            <TbFolder style={{ marginRight: 6 }} />
            <FormattedMessage
              id={
                currentFilesSize > 0
                  ? "upload.button.folder.append"
                  : "upload.button.folder"
              }
            />
          </Button>
        )}
      </Center>
    </div>
  );
};
export default Dropzone;
