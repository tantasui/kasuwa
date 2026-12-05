/** Product photo upload for the seller chat → R2. JPEG/PNG/WebP, max 5 MB. */
import { SID_COOKIE, clientIp, isHuman, limitMessage, readCookie, takeUpload } from "@/lib/chat-guard";
import { MAX_UPLOAD_BYTES, checkUpload, putImage, uploadsEnabled } from "@/lib/r2";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!uploadsEnabled()) return Response.json({ error: "Photo uploads are off. Paste a link to the photo instead." }, { status: 503 });
  if (!(await isHuman(readCookie(req, SID_COOKIE)))) return Response.json(limitMessage("verify"), { status: 403 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 64 * 1024) {
    return Response.json({ error: "That photo is over 5 MB. Try a smaller one." }, { status: 413 });
  }
  if (!(await takeUpload(clientIp(req)))) return Response.json(limitMessage("uploads"), { status: 429 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No photo received." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkUpload(bytes, file.type);
  if ("error" in checked) return Response.json({ error: checked.error }, { status: 400 });
  try {
    const url = await putImage(bytes, checked.type);
    return Response.json({ url, mediaType: checked.type });
  } catch (e) {
    console.warn("[upload]", (e as Error).message);
    return Response.json({ error: "Couldn’t save the photo just now. Try again, or paste a link to it." }, { status: 502 });
  }
}
