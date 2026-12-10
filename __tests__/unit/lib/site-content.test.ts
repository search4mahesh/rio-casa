import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * B-53 — `Testimonial`, `BlogPost` and `GalleryImage` were defined in the
 * schema and read by nothing, while the site served hardcoded copies that
 * drifted from them. (`Package` was the fourth; the property does not sell
 * packages, so that reader and its page are gone.)
 *
 * What these pin is the filtering. Each reader answers "what should be shown",
 * so a draft post or an unapproved testimonial cannot reach a visitor by
 * someone forgetting a `where` at the call site.
 */

vi.mock("@/lib/prisma", () => ({
  prisma: {
    testimonial: { findMany: vi.fn() },
    blogPost: { findMany: vi.fn(), findFirst: vi.fn() },
    galleryImage: { findMany: vi.fn() },
  },
}));

import {
  getTestimonials,
  getBlogPosts,
  getBlogPost,
  getGalleryImages,
} from "@/lib/site-content";
import { prisma } from "@/lib/prisma";

const db = prisma as unknown as {
  testimonial: { findMany: ReturnType<typeof vi.fn> };
  blogPost: { findMany: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn> };
  galleryImage: { findMany: ReturnType<typeof vi.fn> };
};

beforeEach(() => vi.clearAllMocks());

describe("getTestimonials", () => {
  beforeEach(() => db.testimonial.findMany.mockResolvedValue([]));

  // `isApproved` defaults to false and implied a workflow with no panel to
  // approve through and no page that would read an approved one.
  it("returns approved testimonials only", async () => {
    await getTestimonials();
    expect(db.testimonial.findMany.mock.calls[0][0].where).toEqual({ isApproved: true });
  });

  it("shows the most recent stay first", async () => {
    await getTestimonials();
    expect(db.testimonial.findMany.mock.calls[0][0].orderBy).toEqual([
      { stayDate: "desc" },
      { createdAt: "desc" },
    ]);
  });

  /**
   * B-78. `getTestimonials` is wrapped in `cachedRead`, and Next's data cache
   * stores what it is handed as JSON — so a `Date` put in comes back out as a
   * string on every cache hit. The interface said `Date`, the home page
   * believed it and called `toLocaleDateString`, and `/` died at prerender
   * with "toLocaleDateString is not a function".
   *
   * Pinned here rather than at the call site because both of `cachedRead`'s
   * paths have to agree: a page reads through the cache, while
   * `perf-queries.ts` and the `verify-*.ts` scripts read straight through. A
   * conversion in the page would have left those two returning different types
   * for the same field.
   */
  it("returns stayDate as a string, because the cache cannot hold a Date", async () => {
    db.testimonial.findMany.mockResolvedValue([
      {
        id: "t1",
        guestName: "A",
        location: null,
        review: "r",
        rating: 5,
        stayDate: new Date("2026-03-01T00:00:00.000Z"),
      },
    ]);

    const [first] = await getTestimonials();
    expect(typeof first.stayDate).toBe("string");
    // Survives the round trip the cache actually performs.
    expect(JSON.parse(JSON.stringify(first)).stayDate).toBe(first.stayDate);
  });

  it("leaves a missing stay date null rather than inventing one", async () => {
    db.testimonial.findMany.mockResolvedValue([
      { id: "t1", guestName: "A", location: null, review: "r", rating: 5, stayDate: null },
    ]);

    const [first] = await getTestimonials();
    expect(first.stayDate).toBeNull();
  });

  it("applies a limit when given one, and none otherwise", async () => {
    await getTestimonials(6);
    expect(db.testimonial.findMany.mock.calls[0][0].take).toBe(6);

    await getTestimonials();
    expect(db.testimonial.findMany.mock.calls[1][0].take).toBeUndefined();
  });
});

describe("getBlogPosts / getBlogPost", () => {
  const row = {
    slug: "monsoon-guide",
    titleEn: "Why Monsoon is Best",
    bodyEn: "First paragraph.\n\nSecond paragraph.",
    excerpt: "A short summary.",
    category: "Season Guide",
    coverImage: null,
    publishedAt: new Date("2026-04-22T00:00:00Z"),
  };

  it("returns published posts only", async () => {
    db.blogPost.findMany.mockResolvedValue([]);
    await getBlogPosts();
    expect(db.blogPost.findMany.mock.calls[0][0].where).toEqual({ isPublished: true });
  });

  // A draft must not be readable by anyone who guesses its URL just because
  // the index does not link it.
  it("filters a single post on isPublished as well as the slug", async () => {
    db.blogPost.findFirst.mockResolvedValue(null);
    await getBlogPost("some-draft");

    expect(db.blogPost.findFirst.mock.calls[0][0].where).toEqual({
      slug: "some-draft",
      isPublished: true,
    });
  });

  it("returns null for a post that is missing or unpublished", async () => {
    db.blogPost.findFirst.mockResolvedValue(null);
    expect(await getBlogPost("nope")).toBeNull();
  });

  it("splits the stored body back into paragraphs", async () => {
    db.blogPost.findFirst.mockResolvedValue(row);
    const post = await getBlogPost("monsoon-guide");

    expect(post!.body).toEqual(["First paragraph.", "Second paragraph."]);
  });

  it("derives read time from the body rather than storing it", async () => {
    db.blogPost.findFirst.mockResolvedValue({ ...row, bodyEn: Array(400).fill("word").join(" ") });

    expect((await getBlogPost("monsoon-guide"))!.readTime).toBe("2 min read");
  });

  it("never reports less than a minute", async () => {
    db.blogPost.findFirst.mockResolvedValue({ ...row, bodyEn: "Three words here." });
    expect((await getBlogPost("monsoon-guide"))!.readTime).toBe("1 min read");
  });

  it("falls back to the opening paragraph when there is no excerpt", async () => {
    db.blogPost.findFirst.mockResolvedValue({ ...row, excerpt: null });
    expect((await getBlogPost("monsoon-guide"))!.excerpt).toBe("First paragraph.");
  });

  it("falls back to a category rather than rendering an empty chip", async () => {
    db.blogPost.findFirst.mockResolvedValue({ ...row, category: null });
    expect((await getBlogPost("monsoon-guide"))!.category).toBe("Journal");
  });
});

describe("getGalleryImages", () => {
  // Category first put "amenities" — staircases and corridors — at the top of
  // "All Photos" purely by the alphabet. The curated order is the order.
  it("orders by the curated sort order, not by category", async () => {
    db.galleryImage.findMany.mockResolvedValue([]);
    await getGalleryImages();

    expect(db.galleryImage.findMany.mock.calls[0][0].orderBy).toEqual([
      { sortOrder: "asc" },
      { id: "asc" },
    ]);
  });

  // A photo a screen reader cannot describe is still a photo on the page.
  it("substitutes a real description when alt text is missing", async () => {
    db.galleryImage.findMany.mockResolvedValue([
      { id: "g1", url: "/images/x.jpg", altText: null, category: "nature" },
    ]);

    expect((await getGalleryImages())[0].altText).toBe("nature photograph at Rio Casa");
  });

  it("keeps real alt text as written", async () => {
    db.galleryImage.findMany.mockResolvedValue([
      { id: "g1", url: "/images/x.jpg", altText: "Forest view from room window", category: "nature" },
    ]);

    expect((await getGalleryImages())[0].altText).toBe("Forest view from room window");
  });
});
