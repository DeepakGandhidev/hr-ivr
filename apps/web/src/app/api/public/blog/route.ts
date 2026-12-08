import { NextRequest, NextResponse } from "next/server";
import { handleApi } from "@/lib/api-errors";
import { BLOG_HEADERS, listPosts } from "@/lib/blog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The published blog posts, in the admin panel's order.
 *
 *   GET /api/public/blog?category=Hiring&limit=10&offset=0
 *
 * Returns { posts: [summary...], total, categories }. Each summary has the
 * slug, title, excerpt, category, read time, image, author, dates and the
 * article's URL; GET /api/public/blog/{slug} returns one with its body.
 */
export async function GET(request: NextRequest) {
  return handleApi(async () => {
    const q = request.nextUrl.searchParams;
    const limit = Math.min(50, Math.max(1, Number(q.get("limit")) || 20));
    const offset = Math.max(0, Number(q.get("offset")) || 0);
    const result = await listPosts({ category: q.get("category"), limit, offset });
    return NextResponse.json({ ...result, limit, offset }, { headers: BLOG_HEADERS });
  });
}
