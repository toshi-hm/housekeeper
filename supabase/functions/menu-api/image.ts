/**
 * menu-api のレシピ画像入力（docs/specs/features/agent-menu.md §3.2 / §4.6）。
 *
 * エージェントが生成した画像を「そのまま」受け取る。受け付ける形は 2 つ:
 * - 本文がそのまま画像（`Content-Type: image/jpeg | image/png | image/webp`）
 * - JSON `{ "data": "<base64>" }`（`data:image/png;base64,...` 形式の data URL も可）
 *
 * 形式は宣言された Content-Type ではなく **先頭バイト（マジックナンバー）** で判定する。
 * 再エンコードはしない（Edge Function に画像処理ライブラリを入れない）。サイズ上限はバケットと同じ 5MB。
 * URL を渡して取りに行かせる形は SSRF の口になるため受け付けない。
 */

/** menu-images バケットの file_size_limit と同じ */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * JSON（base64）で送る場合の本文上限。base64 は 4/3 倍、MIME 形式の改行（76 文字ごとの CRLF。
 * JSON 文字列では `\r\n` の 4 バイト）でさらに 80/76 倍になるので、その最悪値に余裕を足す。
 * 実際の上限はデコード後の MAX_IMAGE_BYTES で判定する。
 */
export const MAX_IMAGE_JSON_BODY_BYTES =
  Math.ceil(((MAX_IMAGE_BYTES * 4) / 3) * (80 / 76)) + 64 * 1024;

export type ImageExtension = "jpg" | "png" | "webp";

export interface DetectedImage {
  contentType: "image/jpeg" | "image/png" | "image/webp";
  extension: ImageExtension;
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte);

/** 先頭バイトから JPEG / PNG / WebP を判定する。それ以外は null。 */
export const detectImageType = (bytes: Uint8Array): DetectedImage | null => {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { contentType: "image/png", extension: "png" };
  }
  // RIFF....WEBP
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { contentType: "image/webp", extension: "webp" };
  }
  return null;
};

const DATA_URL_PATTERN = /^data:([a-z0-9.+/-]+)?(;[a-z0-9=._-]+)*;base64,/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/_-]*={0,2}$/;

/**
 * base64（標準 / URL-safe、data URL 可、空白・改行は無視）をバイト列にする。
 * 形式が不正なら null。
 */
export const decodeBase64Image = (input: string): Uint8Array | null => {
  const withoutPrefix = input.trim().replace(DATA_URL_PATTERN, "");
  const compact = withoutPrefix.replace(/\s+/g, "");
  if (compact.length === 0 || !BASE64_PATTERN.test(compact)) return null;
  const standard = compact.replace(/-/g, "+").replace(/_/g, "/");
  const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
};

export type ImageInputResult =
  | { ok: true; bytes: Uint8Array; image: DetectedImage }
  | { ok: false; status: 400 | 413 | 415; error: string };

const RAW_IMAGE_CONTENT_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

const mediaType = (contentType: string | null): string =>
  (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

/** 本文をストリームで読み、上限を超えた時点で打ち切る（Content-Length を信用しない）。 */
const readLimitedBytes = async (req: Request, limit: number): Promise<Uint8Array | null> => {
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

const validateBytes = (bytes: Uint8Array): ImageInputResult => {
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: "Image is empty" };
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, status: 413, error: "Image is too large (max 5MB)" };
  }
  const image = detectImageType(bytes);
  if (!image) {
    return { ok: false, status: 415, error: "Unsupported image format (jpeg, png, webp only)" };
  }
  return { ok: true, bytes, image };
};

/** `PUT /recipes/{id}/image` の本文を読み、画像バイト列と形式を返す。 */
export const readImageInput = async (req: Request): Promise<ImageInputResult> => {
  const type = mediaType(req.headers.get("Content-Type"));

  if (RAW_IMAGE_CONTENT_TYPES.includes(type) || type === "application/octet-stream") {
    const bytes = await readLimitedBytes(req, MAX_IMAGE_BYTES);
    if (!bytes) return { ok: false, status: 413, error: "Image is too large (max 5MB)" };
    return validateBytes(bytes);
  }

  if (type === "application/json") {
    const raw = await readLimitedBytes(req, MAX_IMAGE_JSON_BODY_BYTES);
    if (!raw) return { ok: false, status: 413, error: "Image is too large (max 5MB)" };
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return { ok: false, status: 400, error: "Invalid JSON body" };
    }
    const data =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).data
        : undefined;
    if (typeof data !== "string") {
      return { ok: false, status: 400, error: "`data` (base64 image) is required" };
    }
    const bytes = decodeBase64Image(data);
    if (!bytes) return { ok: false, status: 400, error: "`data` is not valid base64" };
    return validateBytes(bytes);
  }

  return {
    ok: false,
    status: 415,
    error: "Content-Type must be image/jpeg, image/png, image/webp or application/json",
  };
};
