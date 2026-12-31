import zlib from "node:zlib";
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { OPENFLUX_LINK_PREFIX } from "./openfluxConstants.js";
import type {
  OpenFluxCarrierType,
  OpenFluxShareConfig,
  OpenFluxTransport,
} from "./openfluxTypes.js";

const MAX_PAYLOAD = 16 * 1024; // 16 KB matching OpenFlux maxPayload

/**
 * Validates OpenFluxShareConfig according to upstream OpenFlux share.go specs.
 */
export function validateOpenFluxConfig(config: OpenFluxShareConfig): void {
  if (!config || !Array.isArray(config.transports) || config.transports.length === 0) {
    throw new Error("share: no transports");
  }
  if (config.transports.length > 1 && !config.negotiate) {
    throw new Error("share: several transports need a negotiated session");
  }
  if (config.secret && config.secret.length < 16) {
    throw new Error("share: the secret must be at least 16 characters");
  }
  if (config.codec && config.codec !== "batched" && config.codec !== "legacy") {
    throw new Error(`share: unknown codec "${config.codec}"`);
  }
  for (const t of config.transports) {
    if (!t.type) {
      throw new Error("share: transport missing type");
    }
    if (t.type === "direct") {
      if (!t.dial) {
        throw new Error("share: direct needs the exit's address");
      }
      if (!config.negotiate) {
        throw new Error("share: direct only works in a negotiated session");
      }
    }
  }
}

/**
 * Encodes an OpenFluxShareConfig into a canonical openflux://v1/<base64url> link.
 */
export function encodeOpenFluxLink(config: OpenFluxShareConfig): string {
  validateOpenFluxConfig(config);
  const rawJson = JSON.stringify(config);
  const deflated = zlib.deflateRawSync(Buffer.from(rawJson, "utf8"), { level: 9 });
  const b64 = deflated.toString("base64url");
  return `${OPENFLUX_LINK_PREFIX}${b64}`;
}

/**
 * Decodes and validates an openflux://v1/<base64url> link into an OpenFluxShareConfig.
 */
export function decodeOpenFluxLink(link: string): OpenFluxShareConfig {
  const trimmed = link.trim();
  if (!trimmed.startsWith(OPENFLUX_LINK_PREFIX)) {
    if (trimmed.toLowerCase().startsWith("openflux://") && !trimmed.startsWith("openflux://")) {
      throw new Error("share: the link's letters changed case on the way");
    }
    if (trimmed.startsWith("openflux://")) {
      throw new Error("share: unsupported link version; update OpenFlux");
    }
    throw new Error("share: not an openflux:// link");
  }

  let body = trimmed.slice(OPENFLUX_LINK_PREFIX.length);
  // Normalize whitespace, alt chars, padding
  body = body.replace(/[\s\t\r\n\u00a0\u200b]/g, "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  let compressed: Buffer;
  try {
    compressed = Buffer.from(body, "base64url");
  } catch (err) {
    throw new Error(`share: bad link encoding: ${err instanceof Error ? err.message : String(err)}`);
  }

  let decompressed: Buffer;
  try {
    decompressed = zlib.inflateRawSync(compressed);
  } catch (err) {
    throw new Error(`share: bad link payload (not raw DEFLATE): ${err instanceof Error ? err.message : String(err)}`);
  }

  if (decompressed.length > MAX_PAYLOAD) {
    throw new Error("share: link payload too large");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decompressed.toString("utf8"));
  } catch (err) {
    throw new Error(`share: bad link payload (invalid JSON): ${err instanceof Error ? err.message : String(err)}`);
  }

  const cfg = parsed as OpenFluxShareConfig;
  validateOpenFluxConfig(cfg);
  return cfg;
}

/**
 * Generates an SVG string QR code for an OpenFlux link.
 * Uses margin: 4 (standard quiet zone) and errorCorrectionLevel: 'L'
 * so that high-entropy openflux links remain low-density and instantly scannable by cameras.
 */
export async function generateOpenFluxQrSvg(link: string): Promise<string> {
  return QRCode.toString(link, {
    type: "svg",
    margin: 4,
    errorCorrectionLevel: "L",
    color: {
      dark: "#000000",
      light: "#ffffff",
    },
  });
}

/**
 * Generates a PNG Buffer QR code for an OpenFlux link.
 */
export async function generateOpenFluxQrPng(link: string): Promise<Buffer> {
  return QRCode.toBuffer(link, {
    type: "png",
    margin: 4,
    errorCorrectionLevel: "L",
    width: 640,
    color: {
      dark: "#000000",
      light: "#ffffff",
    },
  });
}

/**
 * Generates 4 random room IDs for Cups.online, encoded as base64url JSON array of strings.
 */
export function generateCupsRooms(count = 4): string {
  const rooms: string[] = [];
  for (let i = 0; i < count; i++) {
    // Cups.online expects UUID strings (with dashes), same as the node binary.
    rooms.push(randomUUID());
  }
  const json = JSON.stringify(rooms);
  return Buffer.from(json, "utf8").toString("base64url");
}

/**
 * Builds the canonical OpenFluxShareConfig for a deployed channel.
 */
export function buildOpenFluxConfig(params: {
  name?: string;
  host: string;
  directPort: number;
  carrierType: OpenFluxCarrierType;
  carrierUrl: string;
  secret: string;
}): OpenFluxShareConfig {
  const carrierPriority =
    params.carrierType === "vyandex" ? 100 : params.carrierType === "mailru" ? 90 : 70;
  const transports: OpenFluxTransport[] = [
    {
      type: params.carrierType,
      name: params.carrierType,
      priority: carrierPriority,
      url: params.carrierUrl,
    },
    {
      type: "direct",
      name: "direct",
      priority: 50,
      dial: `${params.host}:${params.directPort}`,
    },
  ];

  return {
    name: params.name || "OpenFlux Rescue",
    negotiate: true,
    codec: "batched",
    secret: params.secret,
    context: params.carrierType === "cupsonline" ? "http://#" : params.carrierUrl,
    transports,
  };
}
