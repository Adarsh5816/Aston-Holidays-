import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { ClientReview } from "@/lib/types";
import { requireAuth } from "@/lib/auth";
import { parseWithSchema, reviewSaveSchema } from "@/lib/validation";

export async function GET() {
  const reviews = Store.getReviews();
  return NextResponse.json(reviews);
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(reviewSaveSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const saved = Store.saveReview(parsed.data as unknown as ClientReview);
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
  const ok = Store.deleteReview(id);
  return NextResponse.json({ success: ok });
}
