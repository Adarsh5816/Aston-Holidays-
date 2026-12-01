import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { BlogPost } from "@/lib/types";
import { requireAuth } from "@/lib/auth";
import { blogSaveSchema, parseWithSchema } from "@/lib/validation";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug");
  if (slug) {
    const blog = Store.getBlogBySlug(slug);
    if (!blog) return NextResponse.json({ error: "Blog not found" }, { status: 404 });
    return NextResponse.json(blog);
  }
  const blogs = Store.getBlogs();
  return NextResponse.json(blogs);
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(blogSaveSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const body = parsed.data as unknown as BlogPost;
    if (!body.slug) {
      body.slug = body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)+/g, "");
    }
    const saved = Store.saveBlog(body);
    return NextResponse.json(saved, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID required" }, { status: 400 });
  const ok = Store.deleteBlog(id);
  return NextResponse.json({ success: ok });
}
