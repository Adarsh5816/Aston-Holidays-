import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { requireAuth } from "@/lib/auth";
import { validateOutboundUrl } from "@/lib/security";
import { parseWithSchema, settingsUpdateSchema } from "@/lib/validation";

export async function GET() {
  const settings = Store.getSettings();
  return NextResponse.json(settings);
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(settingsUpdateSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    if (parsed.data.whatsappWebhookUrl) {
      const check = await validateOutboundUrl(parsed.data.whatsappWebhookUrl);
      if (!check.safe) {
        return NextResponse.json(
          { error: `Invalid webhook URL: ${check.reason}` },
          { status: 400 }
        );
      }
    }

    const updated = Store.updateSettings(parsed.data);
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
