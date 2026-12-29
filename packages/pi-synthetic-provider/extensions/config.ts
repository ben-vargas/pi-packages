/**
 * Configuration constants for the Synthetic provider extension.
 * Single source of truth for API URLs, compat flags, and paths. The host-neutral ones live in `shared/`.
 */

export { SYNTHETIC_API_BASE_URL, SYNTHETIC_COMPAT, SYNTHETIC_MODELS_ENDPOINT } from "./shared/catalog.js";

export const SYNTHETIC_MODELS_FETCH_TIMEOUT_MS = 3000;
export const SYNTHETIC_COMMAND_FETCH_TIMEOUT_MS = 10_000;
export const SYNTHETIC_QUOTAS_ENDPOINT = "https://api.synthetic.new/v2/quotas";

export const AUTH_JSON_PATH = "~/.pi/agent/auth.json";
