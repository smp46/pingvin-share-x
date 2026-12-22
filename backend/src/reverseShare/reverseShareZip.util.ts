import { Prisma } from "@prisma/client";
import * as moment from "moment";

export const zipShareInclude = {
  files: { select: { id: true, name: true } },
  security: {
    select: { password: true, maxViews: true, restrictToRecipients: true },
  },
} satisfies Prisma.ShareInclude;

type ZipShare = Prisma.ShareGetPayload<{ include: typeof zipShareInclude }>;

/**
 * Returns the translation keys of all reasons why a share can't be part of the
 * reverse share zip. The protections set by the uploader also apply to the
 * owner of the reverse share, so the zip must not bypass them.
 */
export const getZipSkipReasons = (share: ZipShare): string[] => {
  const reasons: string[] = [];
  const isExpired =
    moment(share.expiration).unix() !== 0 && moment().isAfter(share.expiration);

  if (!share.uploadLocked) reasons.push("reverseShare.zipSkippedUnfinished");
  if (isExpired) reasons.push("reverseShare.zipSkippedExpired");
  if (share.security?.password) reasons.push("reverseShare.zipSkippedPassword");
  if (share.security?.restrictToRecipients)
    reasons.push("reverseShare.zipSkippedRecipients");
  if (share.security?.maxViews) reasons.push("reverseShare.zipSkippedMaxViews");
  if (share.uploadLocked && share.files.length === 0)
    reasons.push("reverseShare.zipSkippedNoFiles");

  return reasons;
};

/**
 * File and share names are chosen by the uploader, so make sure that they can't
 * escape their folder or contain characters that are invalid on some systems.
 */
export const toSafeZipPath = (path: string): string =>
  path
    .split(/[\\/]/)
    .map((segment) =>
      segment
        // eslint-disable-next-line no-control-regex
        .replace(/[<>:"|?*\u0000-\u001f]/g, "-")
        .trim(),
    )
    .filter((segment) => !/^\.*$/.test(segment))
    .join("/") || "unnamed";

export const getZipFolderName = (share: { id: string; name?: string }) =>
  share.name
    ? `${toSafeZipPath(share.name.replace(/[\\/]/g, "-"))} - ${share.id}`
    : share.id;

/** Keeps names on a single line so that they can't fake entries in the list */
export const toSingleLine = (text: string) => text.replace(/\s+/g, " ").trim();
