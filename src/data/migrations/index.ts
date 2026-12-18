import { v1ToV2 } from "./v1-to-v2";
import { v2ToV3 } from "./v2-to-v3";
import { v3ToV4 } from "./v3-to-v4";
import { v4ToV5 } from "./v4-to-v5";

/**
 * Ordered migrations: index i migrates a backup's `data` from schema v(i+1) to v(i+2).
 */
export type Migration = (data: unknown) => unknown;
export const migrations: Migration[] = [v1ToV2, v2ToV3, v3ToV4, v4ToV5];
