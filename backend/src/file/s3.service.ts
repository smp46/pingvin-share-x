import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Logger,
} from "@nestjs/common";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
  UploadPartCommand,
  UploadPartCommandOutput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as contentDisposition from "content-disposition";
import { PrismaService } from "src/prisma/prisma.service";
import { ConfigService } from "src/config/config.service";
import { I18nService } from "nestjs-i18n";
import * as crypto from "crypto";
import * as mime from "mime-types";
import { byteToHumanSizeString } from "src/utils/fileSize.util";
import { getUserActiveStorageUsage } from "src/utils/storageQuota.util";
import { File } from "./file.service";
import { Readable } from "stream";
import { validate as isValidUUID } from "uuid";
import * as archiver from "archiver";

@Injectable()
export class S3FileService {
  private readonly logger = new Logger(S3FileService.name);

  private multipartUploads: Record<
    string,
    {
      uploadId: string;
      parts: Array<{ ETag: string | undefined; PartNumber: number }>;
      uploadedBytes: number;
    }
  > = {};

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private readonly i18n: I18nService,
  ) {}

  async create(
    data: string,
    chunk: { index: number; total: number },
    file: { id?: string; name: string },
    shareId: string,
  ) {
    if (!file.id) {
      file.id = crypto.randomUUID();
    } else if (!isValidUUID(file.id)) {
      throw new BadRequestException(this.i18n.t("file.invalidIdFormat"));
    }

    const buffer = Buffer.from(data, "base64");
    const bucketName = this.config.get("s3.bucketName");
    const s3Instance = this.getS3Instance();
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
      include: {
        files: true,
        creator: true,
        reverseShare: { include: { creator: true } },
      },
    });
    const key = this.objectKey(
      shareId,
      { id: file.id, name: file.name },
      share?.legacyS3Keys ?? false,
    );

    try {
      // Initialize multipart upload if it's the first chunk
      if (chunk.index === 0) {
        const multipartInitResponse = await s3Instance.send(
          new CreateMultipartUploadCommand({
            Bucket: bucketName,
            Key: key,
          }),
        );

        const uploadId = multipartInitResponse.UploadId;
        if (!uploadId) {
          throw new Error(this.i18n.t("file.s3UploadInitError"));
        }

        // Store the uploadId and parts list in memory
        this.multipartUploads[file.id] = {
          uploadId,
          parts: [],
          uploadedBytes: 0,
        };
      }

      // Get the ongoing multipart upload
      const multipartUpload = this.multipartUploads[file.id];
      if (!multipartUpload) {
        throw new InternalServerErrorException(
          this.i18n.t("file.s3SessionNotFound"),
        );
      }

      if (share) {
        const fileSizeSum = share.files.reduce(
          (n, { size }) => n + parseInt(size),
          0,
        );
        if (
          fileSizeSum + multipartUpload.uploadedBytes + buffer.byteLength >
          this.effectiveLimit(share)
        ) {
          throw new HttpException(
            this.i18n.t("file.maxSizeExceeded"),
            HttpStatus.PAYLOAD_TOO_LARGE,
          );
        }
      }

      const quotaOwner = share?.reverseShare
        ? share.reverseShare.creator
        : share?.creator;
      const quotaOwnerId = share?.reverseShare
        ? share.reverseShare.creatorId
        : share?.creatorId;

      if (quotaOwnerId && quotaOwner?.storageQuotaLimit) {
        const quotaLimit = parseInt(quotaOwner.storageQuotaLimit);
        const activeStorageUsage = await getUserActiveStorageUsage(
          this.prisma,
          quotaOwnerId,
        );
        const projectedUsage =
          activeStorageUsage +
          multipartUpload.uploadedBytes +
          buffer.byteLength;

        if (projectedUsage > quotaLimit) {
          const exceededBytes = projectedUsage - quotaLimit;
          const exceededSize = byteToHumanSizeString(exceededBytes);
          throw new HttpException(
            share?.reverseShare
              ? this.i18n.t("file.reverseShareQuotaExceeded", {
                  args: { exceededSize },
                })
              : this.i18n.t("file.storageQuotaExceeded", {
                  args: { exceededSize },
                }),
            HttpStatus.PAYLOAD_TOO_LARGE,
          );
        }
      }

      const uploadId = multipartUpload.uploadId;

      // Upload the current chunk
      const partNumber = chunk.index + 1; // Part numbers start from 1

      const uploadPartResponse: UploadPartCommandOutput = await s3Instance.send(
        new UploadPartCommand({
          Bucket: bucketName,
          Key: key,
          PartNumber: partNumber,
          UploadId: uploadId,
          Body: buffer,
        }),
      );

      // Store the ETag and PartNumber for later completion
      multipartUpload.parts.push({
        ETag: uploadPartResponse.ETag,
        PartNumber: partNumber,
      });
      multipartUpload.uploadedBytes += buffer.byteLength;

      // Complete the multipart upload if it's the last chunk
      if (chunk.index === chunk.total - 1) {
        await s3Instance.send(
          new CompleteMultipartUploadCommand({
            Bucket: bucketName,
            Key: key,
            UploadId: uploadId,
            MultipartUpload: {
              Parts: multipartUpload.parts,
            },
          }),
        );

        // Remove the completed upload from memory
        delete this.multipartUploads[file.id];
      }
    } catch (error) {
      // Abort the multipart upload if it fails
      const multipartUpload = this.multipartUploads[file.id];
      if (multipartUpload) {
        try {
          await s3Instance.send(
            new AbortMultipartUploadCommand({
              Bucket: bucketName,
              Key: key,
              UploadId: multipartUpload.uploadId,
            }),
          );
        } catch (abortError) {
          console.error("Error aborting multipart upload:", abortError);
        }
        delete this.multipartUploads[file.id];
      }
      this.logger.error(error);
      if (error instanceof HttpException) throw error;
      throw new Error(this.i18n.t("file.s3UploadFailed"));
    }

    const isLastChunk = chunk.index == chunk.total - 1;
    if (isLastChunk) {
      const fileSize: number = await this.getFileSize(key);

      await this.prisma.file.create({
        data: {
          id: file.id,
          name: file.name,
          size: fileSize.toString(),
          share: { connect: { id: shareId } },
        },
      });
    }

    return file;
  }

  async get(
    shareId: string,
    fileId: string,
    range?: { start: number; end?: number } | string,
  ): Promise<File> {
    const file = await this.prisma.file.findFirst({
      where: { id: fileId, shareId },
    });

    if (!file) throw new NotFoundException(this.i18n.t("file.notFound"));

    const fileName = file.name;

    let rangeString: string | undefined;
    if (typeof range === "string") {
      rangeString = range;
    } else if (range && typeof range === "object") {
      rangeString = `bytes=${range.start}-${range.end ?? ""}`;
    }

    const s3Instance = this.getS3Instance();
    const key = this.objectKey(
      shareId,
      file,
      await this.usesLegacyKeys(shareId),
    );
    const response = await s3Instance.send(
      new GetObjectCommand({
        Bucket: this.config.get("s3.bucketName"),
        Key: key,
        Range: rangeString,
      }),
    );

    return {
      metaData: {
        id: fileId,
        size: response.ContentLength?.toString() || "0",
        name: fileName,
        shareId: shareId,
        createdAt: response.LastModified || new Date(),
        mimeType:
          mime.contentType(fileId.split(".").pop()) ||
          "application/octet-stream",
      },
      file: response.Body as Readable,
    } as File;
  }

  async remove(shareId: string, fileId: string) {
    const fileMetaData = await this.prisma.file.findFirst({
      where: { id: fileId, shareId },
    });

    if (!fileMetaData)
      throw new NotFoundException(this.i18n.t("file.notFound"));

    const key = this.objectKey(
      shareId,
      fileMetaData,
      await this.usesLegacyKeys(shareId),
    );
    const s3Instance = this.getS3Instance();

    try {
      await s3Instance.send(
        new DeleteObjectCommand({
          Bucket: this.config.get("s3.bucketName"),
          Key: key,
        }),
      );
    } catch {
      throw new Error(this.i18n.t("file.s3DeleteError"));
    }

    await this.prisma.file.delete({ where: { id: fileId } });
  }

  async deleteAllFiles(shareId: string) {
    const prefix = `${this.getS3Path()}${shareId}/`;
    const s3Instance = this.getS3Instance();
    const bucketName = this.config.get("s3.bucketName");

    const fallbackDeleteByDb = async (reason: string) => {
      const files = await this.prisma.file.findMany({
        where: { shareId },
        select: { id: true, name: true },
      });
      const legacy = await this.usesLegacyKeys(shareId);
      void reason;

      for (const f of files) {
        const key = this.objectKey(shareId, f, legacy);
        try {
          await s3Instance.send(
            new DeleteObjectCommand({
              Bucket: bucketName,
              Key: key,
            }),
          );
        } catch {
          // ignore per-object failure
        }
      }
    };

    try {
      // List all objects under the given prefix
      const listResponse = await s3Instance.send(
        new ListObjectsV2Command({
          Bucket: bucketName,
          Prefix: prefix,
        }),
      );

      if (!listResponse.Contents || listResponse.Contents.length === 0) {
        return;
      }

      // Extract the keys of the files to be deleted
      const objectsToDelete = listResponse.Contents.map((file) => ({
        Key: file.Key!,
      }));

      // Delete all files in a single request (up to 1000 objects at once)
      await s3Instance.send(
        new DeleteObjectsCommand({
          Bucket: bucketName,
          Delete: {
            Objects: objectsToDelete,
          },
        }),
      );
    } catch (error) {
      // try deleting by known file names from DB instead.
      await fallbackDeleteByDb("list_or_bulk_delete_failed");
      void error;
    }
  }

  async getFileSize(key: string): Promise<number> {
    const s3Instance = this.getS3Instance();

    try {
      // Get metadata of the file using HeadObjectCommand
      const headObjectResponse = await s3Instance.send(
        new HeadObjectCommand({
          Bucket: this.config.get("s3.bucketName"),
          Key: key,
        }),
      );

      // Return ContentLength which is the file size in bytes
      return headObjectResponse.ContentLength ?? 0;
    } catch {
      throw new Error(this.i18n.t("file.s3SizeError"));
    }
  }

  getS3Instance(): S3Client {
    const checksumCalculation =
      this.config.get("s3.useChecksum") === true ? null : "WHEN_REQUIRED";

    return new S3Client({
      endpoint: this.config.get("s3.endpoint"),
      region: this.config.get("s3.region"),
      credentials: {
        accessKeyId: this.config.get("s3.key"),
        secretAccessKey: this.config.get("s3.secret"),
      },
      forcePathStyle: true,
      requestChecksumCalculation: checksumCalculation,
      responseChecksumValidation: checksumCalculation,
    });
  }

  async getZip(shareId: string) {
    const files = await this.prisma.file.findMany({
      where: { shareId },
    });

    if (files.length === 0) {
      throw new NotFoundException(`No files found for share ${shareId}`);
    }

    const s3Instance = this.getS3Instance();
    const bucketName = this.config.get("s3.bucketName");
    const compressionLevel = this.config.get("share.zipCompressionLevel");
    const legacy = await this.usesLegacyKeys(shareId);

    const archive = archiver("zip", {
      zlib: { level: parseInt(compressionLevel) },
    });

    archive.on("error", (err) => {
      this.logger.error("Archive error", err);
    });

    // When the client aborts, the archive is destroyed. Close the S3 body
    // that is currently being read so its socket is released, and stop
    // fetching the remaining files.
    let aborted = false;
    let currentBody: Readable | undefined;
    archive.once("close", () => {
      aborted = true;
      currentBody?.destroy();
    });

    const processFiles = async () => {
      for (const file of files) {
        if (aborted) return;
        const key = this.objectKey(shareId, file, legacy);
        try {
          const response = await s3Instance.send(
            new GetObjectCommand({
              Bucket: bucketName,
              Key: key,
            }),
          );

          if (response.Body instanceof Readable) {
            const body = response.Body as Readable;
            if (aborted) {
              body.destroy();
              return;
            }
            currentBody = body;
            archive.append(body, { name: file.name });
            // Wait for this file to be fully appended before moving to the next one to avoid overwhelming memory/connections
            await new Promise((resolve, reject) => {
              body.on("end", resolve);
              body.on("error", reject);
              // Destroyed after an abort: "close" fires without "end"
              body.on("close", resolve);
            });
            currentBody = undefined;
          }
        } catch (error) {
          this.logger.error(`Error processing file ${file.name}`, error);
        }
      }
      if (!aborted) archive.finalize();
    };

    processFiles();

    return archive;
  }

  async createPreSignedUploadUrls(
    shareId: string,
    fileId: string | undefined,
    fileName: string,
    totalChunks: number,
  ): Promise<{ uploadId: string; key: string; urls: string[] }> {
    const legacy = await this.usesLegacyKeys(shareId);
    if (!legacy && (!fileId || !isValidUUID(fileId))) {
      throw new BadRequestException(this.i18n.t("file.invalidIdFormat"));
    }
    const key = this.objectKey(
      shareId,
      { id: fileId ?? "", name: fileName },
      legacy,
    );
    const bucketName = this.config.get("s3.bucketName");
    const s3Instance = this.getS3Instance();

    try {
      const multipartInitResponse = await s3Instance.send(
        new CreateMultipartUploadCommand({
          Bucket: bucketName,
          Key: key,
        }),
      );

      const uploadId = multipartInitResponse.UploadId;
      if (!uploadId) {
        throw new InternalServerErrorException(
          this.i18n.t("file.s3UploadInitError"),
        );
      }

      const urls: string[] = [];
      for (let i = 0; i < totalChunks; i++) {
        const partNumber = i + 1;
        const command = new UploadPartCommand({
          Bucket: bucketName,
          Key: key,
          PartNumber: partNumber,
          UploadId: uploadId,
        });
        const url = await getSignedUrl(s3Instance, command, {
          expiresIn: 3600,
        });
        urls.push(url);
      }

      return { uploadId, key, urls };
    } catch (error) {
      this.logger.error(error);
      throw new InternalServerErrorException(
        this.i18n.t("file.s3UploadInitError"),
      );
    }
  }

  private async deleteObjectQuietly(key: string): Promise<void> {
    try {
      await this.getS3Instance().send(
        new DeleteObjectCommand({
          Bucket: this.config.get("s3.bucketName"),
          Key: key,
        }),
      );
    } catch (error) {
      this.logger.error(error);
    }
  }

  private effectiveLimit(share: {
    reverseShare?: { maxShareSize?: string | null } | null;
    creator?: { shareSizeLimit?: string | null } | null;
  }): number {
    let limit = parseInt(this.config.get("share.maxSize"));
    if (share.reverseShare?.maxShareSize) {
      limit = parseInt(share.reverseShare.maxShareSize);
    } else if (share.creator?.shareSizeLimit) {
      limit = parseInt(share.creator.shareSizeLimit);
    }
    return limit;
  }

  private async assertWithinLimits(shareId: string, fileSize: number) {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
      include: {
        files: true,
        creator: true,
        reverseShare: { include: { creator: true } },
      },
    });
    if (!share) {
      throw new NotFoundException(this.i18n.t("file.notFound"));
    }

    const fileSizeSum = share.files.reduce((n, f) => n + parseInt(f.size), 0);
    const limit = this.effectiveLimit(share);
    if (fileSizeSum + fileSize > limit) {
      throw new HttpException(
        this.i18n.t("file.maxSizeExceeded"),
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    const quotaOwner = share.reverseShare
      ? share.reverseShare.creator
      : share.creator;
    const quotaOwnerId = share.reverseShare
      ? share.reverseShare.creatorId
      : share.creatorId;

    if (quotaOwnerId && quotaOwner?.storageQuotaLimit) {
      const quotaLimit = parseInt(quotaOwner.storageQuotaLimit);
      const activeStorageUsage = await getUserActiveStorageUsage(
        this.prisma,
        quotaOwnerId,
      );
      const projectedUsage = activeStorageUsage + fileSize;
      if (projectedUsage > quotaLimit) {
        const exceededBytes = projectedUsage - quotaLimit;
        const exceededSize = byteToHumanSizeString(exceededBytes);
        throw new HttpException(
          share.reverseShare
            ? this.i18n.t("file.reverseShareQuotaExceeded", {
                args: { exceededSize },
              })
            : this.i18n.t("file.storageQuotaExceeded", {
                args: { exceededSize },
              }),
          HttpStatus.PAYLOAD_TOO_LARGE,
        );
      }
    }
  }

  async completePreSignedUpload(
    shareId: string,
    fileId: string,
    fileName: string,
    uploadId: string,
    parts: Array<{ ETag: string; PartNumber: number }>,
  ): Promise<{ id: string; name: string }> {
    const legacy = await this.usesLegacyKeys(shareId);
    if (!fileId) {
      if (!legacy) {
        throw new BadRequestException(this.i18n.t("file.invalidIdFormat"));
      }
      fileId = crypto.randomUUID();
    } else if (!isValidUUID(fileId)) {
      throw new BadRequestException(this.i18n.t("file.invalidIdFormat"));
    }

    const key = this.objectKey(shareId, { id: fileId, name: fileName }, legacy);
    const bucketName = this.config.get("s3.bucketName");
    const s3Instance = this.getS3Instance();

    const sortedParts = [...parts].sort((a, b) => a.PartNumber - b.PartNumber);

    try {
      await s3Instance.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucketName,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: sortedParts,
          },
        }),
      );
    } catch (error) {
      this.logger.error("Failed to complete S3 multipart upload:", error);
      throw new BadRequestException(this.i18n.t("file.s3UploadFailed"));
    }

    try {
      const fileSize = await this.getFileSize(key);

      const existingFile = await this.prisma.file.findUnique({
        where: { id: fileId },
      });

      if (existingFile) {
        if (
          existingFile.shareId === shareId &&
          parseInt(existingFile.size) === fileSize
        ) {
          return { id: fileId, name: fileName };
        }
        await this.deleteObjectQuietly(key);
        if (existingFile.shareId === shareId) {
          await this.prisma.file.delete({ where: { id: fileId } });
        }
        throw new BadRequestException(this.i18n.t("file.s3UploadFailed"));
      }

      try {
        await this.assertWithinLimits(shareId, fileSize);
      } catch (limitError) {
        await this.deleteObjectQuietly(key);
        throw limitError;
      }
      await this.prisma.file.create({
        data: {
          id: fileId,
          name: fileName,
          size: fileSize.toString(),
          share: { connect: { id: shareId } },
        },
      });

      return { id: fileId, name: fileName };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        "Error creating database record after S3 upload completion:",
        error,
      );
      throw new InternalServerErrorException(
        this.i18n.t("file.s3UploadFailed"),
      );
    }
  }

  async abortPreSignedUpload(
    shareId: string,
    fileId: string | undefined,
    fileName: string,
    uploadId: string,
  ): Promise<void> {
    const legacy = await this.usesLegacyKeys(shareId);
    if (!legacy && (!fileId || !isValidUUID(fileId))) {
      throw new BadRequestException(this.i18n.t("file.invalidIdFormat"));
    }
    const key = this.objectKey(
      shareId,
      { id: fileId ?? "", name: fileName },
      legacy,
    );
    const bucketName = this.config.get("s3.bucketName");
    const s3Instance = this.getS3Instance();

    try {
      await s3Instance.send(
        new AbortMultipartUploadCommand({
          Bucket: bucketName,
          Key: key,
          UploadId: uploadId,
        }),
      );
    } catch (error) {
      this.logger.error("Error aborting multipart upload:", error);
    }
  }

  async getPreSignedDownloadUrl(
    shareId: string,
    fileId: string,
    isDownload: boolean,
  ): Promise<string> {
    const fileRecord = await this.prisma.file.findFirst({
      where: { id: fileId, shareId },
    });
    if (!fileRecord) {
      throw new NotFoundException(this.i18n.t("file.notFound"));
    }

    const key = this.objectKey(
      shareId,
      fileRecord,
      await this.usesLegacyKeys(shareId),
    );
    const bucketName = this.config.get("s3.bucketName");
    const s3Instance = this.getS3Instance();

    const getObjectCommand = new GetObjectCommand({
      Bucket: bucketName,
      Key: key,
      ResponseContentDisposition: contentDisposition(
        fileRecord.name,
        isDownload ? undefined : { type: "inline" },
      ),
      ResponseCacheControl: isDownload ? undefined : "private, max-age=300",
    });

    return await getSignedUrl(s3Instance, getObjectCommand, { expiresIn: 300 });
  }

  private async usesLegacyKeys(shareId: string): Promise<boolean> {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
      select: { legacyS3Keys: true },
    });
    return share?.legacyS3Keys ?? false;
  }

  private objectKey(
    shareId: string,
    file: { id: string; name: string },
    legacy: boolean,
  ): string {
    return `${this.getS3Path()}${shareId}/${legacy ? file.name : file.id}`;
  }

  getS3Path(): string {
    const configS3Path = this.config.get("s3.bucketPath");
    if (!configS3Path) return "";
    const normalized = `${configS3Path}`.replace(/^\/+|\/+$/g, "");
    return normalized ? `${normalized}/` : "";
  }
}
