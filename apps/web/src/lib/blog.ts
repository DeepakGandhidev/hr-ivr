import { adminPrisma } from "@pratibha/prisma";
import { appUrl } from "@/lib/app-url";

/**
 * The blog, as published from the admin panel's Website section.
 *
 * Each post is a site_entries row (kind "post") with a draft and a live copy;
 * only the live copy is ever served, and only when it is marked published, so
 * a draft or a "coming soon" post never leaks out through this API. The order
 * is the one set in the admin panel, the same order the website's blog uses.
 */

interface LivePost {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  readTime: string;
  image?: string | null;
  body: string;
  status: string;
  publishedAt?: string;
  updatedAt?: string;
  author?: string;
  seoTitle?: string;
  seoDescription?: string;
}

export interface BlogSummary {
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  readTime: string;
  image: string | null;
  author: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  /** The article on pratibha.tech. */
  url: string;
}

export interface BlogPost extends BlogSummary {
  /** The article itself, in Markdown, as written in the admin panel. */
  body: string;
  seoTitle: string;
  seoDescription: string;
}

function isLivePost(v: unknown): v is LivePost {
  const p = v as LivePost | null;
  return Boolean(p && typeof p.slug === "string" && typeof p.title === "string" && p.status === "published");
}

/** Headers for every public blog response: readable from anywhere, cached a minute. */
export const BLOG_HEADERS = {
  "Cache-Control": "public, max-age=60",
  "Access-Control-Allow-Origin": "*",
};

const siteUrl = () => appUrl("https://pratibha.tech").replace(/\/$/, "");

function summary(p: LivePost): BlogSummary {
  return {
    slug: p.slug,
    title: p.title,
    excerpt: p.excerpt ?? "",
    category: p.category ?? "",
    readTime: p.readTime ?? "",
    image: p.image || null,
    author: p.author ?? null,
    publishedAt: p.publishedAt ?? null,
    updatedAt: p.updatedAt ?? null,
    url: `${siteUrl()}/blog/${p.slug}`,
  };
}

async function livePosts(): Promise<LivePost[]> {
  const rows = await adminPrisma.siteEntry.findMany({
    where: { kind: "post", live: { not: undefined } },
    orderBy: [{ position: "asc" }, { publishedAt: "desc" }],
    select: { live: true },
  });
  return rows.map((r) => r.live as unknown).filter(isLivePost);
}

/** Published posts, optionally one category, a page at a time. */
export async function listPosts(opts: { category?: string | null; limit: number; offset: number }) {
  const all = await livePosts();
  const category = opts.category?.trim().toLowerCase();
  const matching = category ? all.filter((p) => (p.category ?? "").toLowerCase() === category) : all;
  return {
    posts: matching.slice(opts.offset, opts.offset + opts.limit).map(summary),
    total: matching.length,
    categories: Array.from(new Set(all.map((p) => p.category).filter(Boolean))),
  };
}

/** One published post by its URL slug, with the article. Null when there is none. */
export async function getPost(slug: string): Promise<BlogPost | null> {
  const post = (await livePosts()).find((p) => p.slug === slug);
  if (!post) return null;
  return {
    ...summary(post),
    body: post.body,
    seoTitle: post.seoTitle ?? post.title,
    seoDescription: post.seoDescription ?? post.excerpt ?? "",
  };
}
