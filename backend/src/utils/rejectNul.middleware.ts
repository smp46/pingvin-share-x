import {
  BadRequestException,
  Injectable,
  NestMiddleware,
} from "@nestjs/common";
import { NextFunction, Request, Response } from "express";

/**
 * PostgreSQL rejects \u0000 in TEXT columns (error 22021), which would surface
 * as a 500. Reject it up front, before any guard, pipe or DB access.
 *
 * Runs as Nest middleware: after body-parser and cookie-parser, before guards.
 */
@Injectable()
export class RejectNulMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    if (
      hasNul(safeDecode(req.originalUrl)) ||
      hasNul(req.query) ||
      hasNul(req.cookies) ||
      hasNul(req.body)
    ) {
      throw new BadRequestException("Invalid character in request");
    }
    next();
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hasNul(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return value.includes("\0");
  // Raw bodies (application/octet-stream chunks) are Buffers: skip.
  if (value === null || typeof value !== "object" || Buffer.isBuffer(value)) {
    return false;
  }
  if (depth > 100) return true;
  if (Array.isArray(value)) return value.some((v) => hasNul(v, depth + 1));
  return Object.entries(value).some(
    ([key, v]) => key.includes("\0") || hasNul(v, depth + 1),
  );
}
