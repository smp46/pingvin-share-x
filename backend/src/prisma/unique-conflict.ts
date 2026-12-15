import { PrismaClientKnownRequestError } from "./prisma.service";

// Prisma runs upsert as select-then-insert, so concurrent first writes on
// PostgreSQL can conflict; retry takes the update path on the second run.
export async function retryOnUniqueConflict<T>(
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PrismaClientKnownRequestError && e.code === "P2002") {
      return await fn();
    }
    throw e;
  }
}
