import { NextRequest, NextResponse } from "next/server";
import { Action, NotFoundError } from "@pratibha/shared";
import { withTenantAuth } from "@/lib/authz";
import { handleApi } from "@/lib/api-errors";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface StoredFile {
  key?: unknown;
  filename?: unknown;
}

/**
 * One of the documents the application arrived with (cvParsed.files), by its
 * position in that list. PDFs open in the browser; Word files download, since
 * an inline document of another type could carry script into our origin.
 *
 * The key must sit under this workspace's own candidate-files folder: the list
 * is read from this tenant's row, and the prefix check is the second lock.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: { tenant: string; id: string; index: string } }
) {
  const { tenant, id, index } = params;
  return handleApi(async () => {
    const found = await withTenantAuth(tenant, Action.candidateRead, async (ctx, tx) => {
      const c = await tx.candidate.findUnique({ where: { id }, select: { cvParsed: true } });
      const files = ((c?.cvParsed as { files?: StoredFile[] } | null)?.files ?? []) as StoredFile[];
      const n = Number(index);
      const file = Number.isInteger(n) && n >= 0 ? files[n] : undefined;
      const key = typeof file?.key === "string" ? file.key : "";
      if (!key.startsWith(`${ctx.tenant.id}/candidate-files/`)) throw new NotFoundError("This file is not on record.");
      return { key, filename: typeof file?.filename === "string" ? file.filename : "document" };
    });

    const stored = await storage.get(found.key);
    if (!stored) throw new NotFoundError("This file is no longer stored.");
    const inline = stored.contentType === "application/pdf";
    // ASCII fallback plus the UTF-8 original, so a Hindi filename survives.
    const ascii = found.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    const disposition = `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(found.filename)}`;

    return new NextResponse(new Uint8Array(stored.body), {
      headers: {
        "Content-Type": stored.contentType,
        "Content-Disposition": disposition,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  });
}
