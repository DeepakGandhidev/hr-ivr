import { describe, expect, it, vi } from "vitest";

const rows = [
  { live: { id: "1", slug: "first-post", title: "First", excerpt: "One", category: "Hiring", readTime: "4 min", body: "x".repeat(60), status: "published", publishedAt: "2026-12-01T00:00:00.000Z" } },
  { live: { id: "2", slug: "a-draft", title: "Draft", excerpt: "", category: "Hiring", readTime: "", body: "", status: "draft" } },
  { live: { id: "3", slug: "soon", title: "Soon", excerpt: "", category: "AI", readTime: "", body: "", status: "coming_soon" } },
  { live: { id: "4", slug: "second-post", title: "Second", excerpt: "Two", category: "AI", readTime: "6 min", body: "y".repeat(60), status: "published" } },
  { live: null },
];

vi.mock("@pratibha/prisma", () => ({
  adminPrisma: { siteEntry: { findMany: async () => rows } },
}));

const { getPost, listPosts } = await import("@/lib/blog");

describe("the public blog API", () => {
  it("lists only published posts, in the admin panel's order", async () => {
    const { posts, total } = await listPosts({ limit: 20, offset: 0 });
    expect(posts.map((p) => p.slug)).toEqual(["first-post", "second-post"]);
    expect(total).toBe(2);
    expect(posts[0].url).toMatch(/\/blog\/first-post$/);
    expect(posts[0]).not.toHaveProperty("body");
  });

  it("filters by category, case ignored, and pages", async () => {
    expect((await listPosts({ category: "ai", limit: 20, offset: 0 })).posts.map((p) => p.slug)).toEqual(["second-post"]);
    expect((await listPosts({ limit: 1, offset: 1 })).posts.map((p) => p.slug)).toEqual(["second-post"]);
  });

  it("serves one published post with its article", async () => {
    const post = await getPost("first-post");
    expect(post?.body).toHaveLength(60);
    expect(post?.seoTitle).toBe("First");
  });

  it("never serves a draft or a coming-soon post", async () => {
    expect(await getPost("a-draft")).toBeNull();
    expect(await getPost("soon")).toBeNull();
    expect(await getPost("nope")).toBeNull();
  });
});
