import { SetMetadata } from "@nestjs/common";

export const SCOPES_KEY = "***";

/**
 * Declares the API token scopes required to reach a route.
 * Ignored for cookie (web session) authentication.
 */
export const Scopes = (...scopes: string[]) => SetMetadata(SCOPES_KEY, scopes);
