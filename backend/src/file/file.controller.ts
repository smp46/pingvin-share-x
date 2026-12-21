import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import * as contentDisposition from "content-disposition";
import { Request, Response } from "express";
import { stat } from "fs/promises";
import { pipeline, Readable, Transform } from "stream";
import { CreateShareGuard } from "src/share/guard/createShare.guard";
import { StrictShareOwnerGuard } from "src/share/guard/strictShareOwner.guard";
import { IdValidation } from "src/share/guard/shareIdValidation.guard";
import { FileService } from "./file.service";
import { FileSecurityGuard } from "./guard/fileSecurity.guard";
import * as mime from "mime-types";

const VALID_ID_REGEX = /^[a-zA-Z0-9-]*={0,2}$/;

function getValidRecipientId(recipientId?: string): string | undefined {
  if (!recipientId) return undefined;
  return VALID_ID_REGEX.test(recipientId) ? recipientId : undefined;
}

/**
 * Serves `source` through a byte counter and runs `notify` only after the
 * whole response has been written. Express emits "finish" once the last byte
 * is handed to the network and "close" without "finish" when the client
 * aborts. A read error, or a source that ends before `expectedBytes` (e.g. a
 * truncated file), can still end the response cleanly, so both suppress the
 * notification. HEAD requests send no body and are ignored.
 *
 * Returns the stream to serve instead of `source`.
 */
function trackDownload(
  res: Response,
  source: Readable | undefined,
  expectedBytes: number | undefined,
  notify: () => Promise<void>,
): Readable | undefined {
  if (!source || res.req.method !== "GET") return source;

  let bytesSent = 0;
  let failed = false;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytesSent += chunk.length;
      done(null, chunk);
    },
  });
  pipeline(source, counter, (err) => {
    if (err) failed = true;
  });

  res.once("finish", () => {
    const complete = expectedBytes === undefined || bytesSent === expectedBytes;
    if (!failed && complete) void notify();
  });

  return counter;
}

@Controller("shares/:shareId/files")
export class FileController {
  constructor(private fileService: FileService) {}

  @Post("upload-init")
  @SkipThrottle()
  @UseGuards(IdValidation, CreateShareGuard, StrictShareOwnerGuard)
  async uploadInit(
    @Body()
    body: {
      id?: string;
      name: string;
      totalChunks: number;
    },
    @Param("shareId") shareId: string,
  ) {
    return await this.fileService.createPreSignedUploadUrls(
      shareId,
      body.id,
      body.name,
      body.totalChunks,
    );
  }

  @Post("upload-complete")
  @SkipThrottle()
  @UseGuards(IdValidation, CreateShareGuard, StrictShareOwnerGuard)
  async uploadComplete(
    @Body()
    body: {
      id?: string;
      name: string;
      uploadId: string;
      parts: Array<{ ETag: string; PartNumber: number }>;
    },
    @Param("shareId") shareId: string,
  ) {
    return await this.fileService.completePreSignedUpload(
      shareId,
      body.id,
      body.name,
      body.uploadId,
      body.parts,
    );
  }

  @Post("upload-abort")
  @SkipThrottle()
  @UseGuards(IdValidation, CreateShareGuard, StrictShareOwnerGuard)
  async uploadAbort(
    @Body()
    body: {
      id?: string;
      name: string;
      uploadId: string;
    },
    @Param("shareId") shareId: string,
  ) {
    await this.fileService.abortPreSignedUpload(
      shareId,
      body.id,
      body.name,
      body.uploadId,
    );
  }

  @Post()
  @SkipThrottle()
  @UseGuards(IdValidation, CreateShareGuard, StrictShareOwnerGuard)
  async create(
    @Query()
    query: {
      id: string;
      name: string;
      chunkIndex: string;
      totalChunks: string;
    },
    @Body() body: string,
    @Param("shareId") shareId: string,
  ) {
    const { id, name, chunkIndex, totalChunks } = query;

    // Data can be empty if the file is empty
    return await this.fileService.create(
      body,
      { index: parseInt(chunkIndex), total: parseInt(totalChunks) },
      { id, name },
      shareId,
    );
  }

  @Get("zip")
  @UseGuards(FileSecurityGuard)
  async getZip(
    @Res({ passthrough: true }) res: Response,
    @Param("shareId") shareId: string,
    @Query("recipient") recipientId?: string,
  ) {
    // Only trust the file size once the archive has been fully written,
    // otherwise a partial size could be sent while the zip is still building.
    const zipReady = await this.fileService.isZipReady(shareId);
    let zipStream = await this.fileService.getZip(shareId);

    // Local storage serves a pre-built archive.zip, so its size is known.
    // Sending it lets browsers show download progress.
    const zipPath = (zipStream as { path?: unknown }).path;
    const length =
      zipReady && typeof zipPath === "string"
        ? await stat(zipPath)
            .then((s) => s.size)
            .catch(() => undefined)
        : undefined;

    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(`${shareId}.zip`),
      // Ask nginx-based proxies not to buffer the download, so progress
      // reaches the client directly instead of waiting in the proxy.
      "X-Accel-Buffering": "no",
    });

    // When the size is known, only notify if exactly that many bytes were sent.
    zipStream = trackDownload(res, zipStream, length, () =>
      this.fileService.notifyRecipientDownload(
        shareId,
        `${shareId}.zip`,
        getValidRecipientId(recipientId),
      ),
    );

    return new StreamableFile(zipStream, { length });
  }

  @Throttle({
    default: {
      limit: 1200,
      ttl: 60 * 1000,
    },
  })
  @Get(":fileId")
  @UseGuards(FileSecurityGuard)
  async getFile(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("shareId") shareId: string,
    @Param("fileId") fileId: string,
    @Query("download") download = "true",
    @Query("recipient") recipientId?: string,
  ) {
    const isDownload = download === "true";
    const storageProvider = await this.fileService.getStorageProvider(shareId);

    if (storageProvider === "S3") {
      const url = await this.fileService.getPreSignedDownloadUrl(
        shareId,
        fileId,
        isDownload,
      );
      const fileName = await this.fileService.getFileName(shareId, fileId);
      if (isDownload) {
        void this.fileService.notifyRecipientDownload(
          shareId,
          fileName,
          getValidRecipientId(recipientId),
        );
      }
      if (!isDownload) {
        res.setHeader("Cache-Control", "no-store");
      }
      res.status(302).setHeader("Location", url);
      return;
    }

    const file = await this.fileService.get(shareId, fileId, req.headers.range);

    const totalSize = parseInt(file.metaData.size, 10);

    if (file.isRangeNotSatisfiable) {
      res.status(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE);
      res.set({
        "Content-Range": `bytes */${totalSize}`,
        "Accept-Ranges": "bytes",
      });
      return;
    }

    const mimeType =
      mime?.lookup?.(file.metaData.name) || "application/octet-stream";

    const isPassiveMedia =
      mimeType.startsWith("video/") ||
      mimeType.startsWith("audio/") ||
      (mimeType.startsWith("image/") && mimeType !== "image/svg+xml") ||
      mimeType === "text/plain";

    const headers: Record<string, string | number> = {
      "Content-Type": mimeType,
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": contentDisposition(
        file.metaData.name,
        isDownload ? undefined : { type: "inline" },
      ),
    };

    if (file.range) {
      res.status(HttpStatus.PARTIAL_CONTENT);
      headers["Content-Range"] =
        `bytes ${file.range.start}-${file.range.end}/${totalSize}`;
    }

    const contentLength = file.range
      ? file.range.end - file.range.start + 1
      : totalSize;
    headers["Content-Length"] = contentLength;

    if (!isPassiveMedia) {
      headers["Content-Security-Policy"] = "sandbox";
    }

    if (!isDownload) {
      headers["Cache-Control"] = "private, max-age=300";
    } else {
      // Ask nginx-based proxies not to buffer the download, so progress
      // reaches the client directly instead of waiting in the proxy.
      headers["X-Accel-Buffering"] = "no";
    }

    res.set(headers);

    // Only a response that carries the whole file counts as a completed
    // download. A range request only proves that this part was sent (e.g.
    // the tail of a resumed download), not that the earlier bytes were ever
    // fetched, so it never notifies unless it covers the entire file.
    const isWholeFile =
      !file.range ||
      (file.range.start === 0 && file.range.end >= totalSize - 1);
    let body = file.file;
    if (isDownload && isWholeFile) {
      // Only notify when exactly the announced number of bytes was sent.
      body = trackDownload(res, body, contentLength, () =>
        this.fileService.notifyRecipientDownload(
          shareId,
          file.metaData.name,
          getValidRecipientId(recipientId),
        ),
      );
    }

    return new StreamableFile(body);
  }

  @Delete(":fileId")
  @SkipThrottle()
  @UseGuards(IdValidation, CreateShareGuard, StrictShareOwnerGuard)
  async remove(
    @Param("fileId") fileId: string,
    @Param("shareId") shareId: string,
  ) {
    await this.fileService.remove(shareId, fileId);
  }
}
