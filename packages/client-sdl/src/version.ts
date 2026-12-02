import rootPkg from "../../../package.json";

export const METIS_VERSION: string = rootPkg.version;

/**
 * Converts a semver string (e.g. `"0.1.0-alpha"`) to a 4-part Windows PE version (`"0.1.0.0"`).
 */
export function toWindowsPeVersion(semver: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(semver.trim());
  if (!match) {
    throw new Error(`Cannot derive Windows PE version from "${semver}"`);
  }
  return `${match[1]}.${match[2]}.${match[3]}.0`;
}
