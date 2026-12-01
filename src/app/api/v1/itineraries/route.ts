import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { PackageItineraryBooking } from "@/lib/types";
import { requireAuth } from "@/lib/auth";
import { checkRateLimitDistributed, getClientIp } from "@/lib/security";
import { itineraryBookingSchema, parseWithSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (id) {
      const booking = Store.getPackageBookingById(id);
      if (!booking) {
        return NextResponse.json({ error: "Package booking not found" }, { status: 404 });
      }
      return NextResponse.json(booking);
    }
    const bookings = Store.getPackageBookings();
    return NextResponse.json(bookings);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rl = await checkRateLimitDistributed(`itineraries:post:${clientIp}`, 30, 60);
  if (rl.limited) {
    return NextResponse.json(
      { error: "Rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(itineraryBookingSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const body = parsed.data as unknown as PackageItineraryBooking;
    const saved = Store.savePackageBooking(body);
    return NextResponse.json(saved, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id parameter is required" }, { status: 400 });
    }
    const deleted = Store.deletePackageBooking(id);
    return NextResponse.json({ success: deleted });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
