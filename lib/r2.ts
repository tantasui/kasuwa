/**
 * Product photo uploads to Cloudflare R2 (S3-compatible), signed with aws4fetch.
 * Off when any R2_* variable is missing: the chat then hides its upload button
 * and accepts image links instead.
 */
import { AwsClient } from "aws4fetch";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UPLOAD_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export type UploadType = keyof typeof UPLOAD_TYPES;

export const uploadsEnabled = () =>
  !!(
    process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET &&
    process.env.R2_PUBLIC_URL
  );

export const r2PublicBase = () => (process.env.R2_PUBLIC_URL ?? "").replace(/\/$/, "");

/** What the bytes really are, from their first few bytes (the browser's type can lie). */
export function sniffImage(b: Uint8Array): UploadType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const ascii = (i: number, n: number) => String.fromCharCode(...b.slice(i, i + n));
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

/** Check a file and return its real type, or a message for the seller. */
export function checkUpload(bytes: Uint8Array, declared: string): { type: UploadType } | { error: string } {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) return { error: "That photo is over 5 MB. Try a smaller one." };
  const type = sniffImage(bytes);
  if (!type || !(declared in UPLOAD_TYPES)) return { error: "Please send a JPEG, PNG or WebP photo." };
  return { type };
}

/** Upload and return the public URL. */
export async function putImage(bytes: Uint8Array, type: UploadType): Promise<string> {
  const client = new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    service: "s3",
    region: "auto",
  });
  const rand = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64url");
  const key = `products/${new Date().toISOString().slice(0, 7)}/${rand}.${UPLOAD_TYPES[type]}`;
  // Sign, then send the raw bytes ourselves. aws4fetch's own fetch wraps the body in a
  // Request, which Next.js's fetch re-streams as chunked for larger files; R2 needs a
  // Content-Length and answered 411 for every real phone photo.
  const body = new Uint8Array(bytes); // a plain ArrayBuffer-backed copy fetch can size
  const signed = await client.sign(
    `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${process.env.R2_BUCKET}/${key}`,
    { method: "PUT", body, headers: { "content-type": type, "cache-control": "public, max-age=31536000, immutable" } },
  );
  const res = await fetch(signed.url, { method: "PUT", headers: signed.headers, body, cache: "no-store" });
  if (!res.ok) throw new Error(`Upload failed (${res.status}).`);
  return `${r2PublicBase()}/${key}`;
}
