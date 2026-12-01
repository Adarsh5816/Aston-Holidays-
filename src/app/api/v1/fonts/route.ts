import { NextRequest, NextResponse } from "next/server";
import { Store, defaultTypography } from "@/lib/store";
import { requireAuth } from "@/lib/auth";
import { parseWithSchema, typographySaveSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const typography = Store.getTypography();
    return NextResponse.json(typography || defaultTypography, {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120"
      }
    });
  } catch {
    return NextResponse.json(defaultTypography, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(typographySaveSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const saved = await Store.saveTypography(parsed.data as any);
    return NextResponse.json({
      success: true,
      data: saved,
      message: "Typography configuration saved successfully."
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
