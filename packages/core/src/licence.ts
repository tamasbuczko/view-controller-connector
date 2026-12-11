/** Offline Site licence — soft-fail to demo mode (A3). No secrets / online check. */

export type LicenceSku = "site" | "event" | "isv" | "demo";

export interface VccLicenceFile {
  schemaVersion: 1;
  sku: LicenceSku;
  siteKey: string;
  issuedAt?: string;
  expiresAt?: string | null;
  org?: string;
}

export type LicenceMode = "licensed" | "demo";

export interface LicenceStatus {
  mode: LicenceMode;
  valid: boolean;
  warnings: string[];
  licence: VccLicenceFile | null;
}

const SITE_KEY_RE = /^SITE-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseLicenceFile(data: unknown): {
  licence: VccLicenceFile | null;
  errors: string[];
} {
  const errors: string[] = [];
  if (data === undefined || data === null) {
    return { licence: null, errors: ["licence file missing"] };
  }
  if (!isRecord(data)) {
    return { licence: null, errors: ["licence must be a JSON object"] };
  }
  if (data.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1");
  }
  const sku = data.sku;
  if (
    sku !== "site" &&
    sku !== "event" &&
    sku !== "isv" &&
    sku !== "demo"
  ) {
    errors.push("invalid or missing sku");
  }
  const siteKeyRaw = data.siteKey;
  if (typeof siteKeyRaw !== "string" || !SITE_KEY_RE.test(siteKeyRaw)) {
    errors.push("siteKey must match SITE-XXXX-XXXX (dummy format)");
  }
  if (errors.length) {
    return { licence: null, errors };
  }
  const siteKey = siteKeyRaw as string;
  return {
    licence: {
      schemaVersion: 1,
      sku: sku as LicenceSku,
      siteKey,
      issuedAt:
        typeof data.issuedAt === "string" ? data.issuedAt : undefined,
      expiresAt:
        data.expiresAt === null
          ? null
          : typeof data.expiresAt === "string"
            ? data.expiresAt
            : undefined,
      org: typeof data.org === "string" ? data.org : undefined,
    },
    errors: [],
  };
}

export function evaluateLicence(
  licence: VccLicenceFile | null,
  opts?: { now?: number },
): LicenceStatus {
  const now = opts?.now ?? Date.now();
  const warnings: string[] = [];

  if (!licence) {
    return {
      mode: "demo",
      valid: false,
      warnings: ["no valid licence — demo mode"],
      licence: null,
    };
  }

  if (licence.sku === "demo") {
    warnings.push("licence sku is demo");
    return { mode: "demo", valid: true, warnings, licence };
  }

  if (licence.expiresAt) {
    const exp = Date.parse(licence.expiresAt);
    if (!Number.isNaN(exp) && exp < now) {
      warnings.push(`licence expired at ${licence.expiresAt}`);
      return { mode: "demo", valid: false, warnings, licence };
    }
  }

  return { mode: "licensed", valid: true, warnings, licence };
}

/** Parse + evaluate; always soft-fail (never throws). */
export function resolveLicence(data: unknown, opts?: { now?: number }): LicenceStatus {
  const { licence, errors } = parseLicenceFile(data);
  if (errors.length) {
    return {
      mode: "demo",
      valid: false,
      warnings: [...errors, "demo mode"],
      licence: null,
    };
  }
  const status = evaluateLicence(licence, opts);
  if (status.warnings.length === 0 && status.mode === "licensed") {
    return status;
  }
  if (status.mode === "demo" && !status.warnings.includes("demo mode")) {
    status.warnings.push("demo mode");
  }
  return status;
}

export function warnLicenceStatus(status: LicenceStatus): void {
  const tag = status.mode === "licensed" ? "licensed" : "demo";
  const lines = status.warnings.length
    ? status.warnings
    : [status.mode === "licensed" ? "licence ok" : "demo mode"];
  for (const line of lines) {
    console.warn(`[vcc/licence:${tag}] ${line}`);
  }
}