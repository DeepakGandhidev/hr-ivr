import { NextRequest, NextResponse } from "next/server";
import { NotFoundError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { BLOG_HEADERS, getPost } from "@/lib/blog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One published blog post, with its article (Markdown) and SEO fields. */
export async function GET(_request: NextRequest, { params }: { params: { slug: string } }) {
  return handleApi(async () => {
    const post = await getPost(params.slug);
    if (!post) throw new NotFoundError("There is no published post at that address.");
    return NextResponse.json({ post }, { headers: BLOG_HEADERS });
  });
}
