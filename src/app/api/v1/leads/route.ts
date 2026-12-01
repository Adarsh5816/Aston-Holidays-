import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { requireAuth } from "@/lib/auth";
import { checkRateLimitDistributed, getClientIp, sanitizePhone, sanitizeString } from "@/lib/security";
import { leadCreateSchema, leadPatchSchema, parseWithSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  const leads = await Store.getLeadsLive();
  return NextResponse.json(leads);
}

// Public website lead inquiry intake (validated + sanitized + rate-limited)
export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rl = await checkRateLimitDistributed(`leads:post:${clientIp}`, 20, 60);
  if (rl.limited) {
    return NextResponse.json(
      { error: "Too many inquiries submitted. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(leadCreateSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const d = parsed.data;
    const newLead = Store.addLead({
      customerName: sanitizeString(d.customerName, 120),
      phone: sanitizePhone(d.phone),
      email: d.email ? sanitizeString(d.email, 160) : undefined,
      source: d.source || "Website",
      destination: d.destination ? sanitizeString(d.destination, 100) : undefined,
      accommodationType: d.accommodationType ? sanitizeString(d.accommodationType, 100) : undefined,
      stayPreference: d.stayPreference ? sanitizeString(d.stayPreference, 100) : undefined,
      ambience: d.ambience ? sanitizeString(d.ambience, 100) : undefined,
      checkIn: d.checkIn ? sanitizeString(d.checkIn, 30) : undefined,
      checkOut: d.checkOut ? sanitizeString(d.checkOut, 30) : undefined,
      roomsCount: d.roomsCount,
      adultsCount: d.adultsCount,
      childrenCount: d.childrenCount,
      guestsCount: d.guestsCount,
      budget: d.budget,
      status: "New",
      requestedResortCode: d.requestedResortCode ? sanitizeString(d.requestedResortCode, 40) : undefined,
      notes: d.notes ? sanitizeString(d.notes, 1500) : undefined
    });
    return NextResponse.json(newLead, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(leadPatchSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const updated = Store.updateLeadStatus(parsed.data.id, parsed.data.status);
    if (!updated) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
