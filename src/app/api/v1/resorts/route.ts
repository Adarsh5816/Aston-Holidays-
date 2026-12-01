import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { Resort } from "@/lib/types";
import { requireAuth } from "@/lib/auth";
import { parseWithSchema, resortSaveSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");

  const type = url.searchParams.get("type") || url.searchParams.get("accommodationType") || url.searchParams.get("category") || undefined;
  const guestType = url.searchParams.get("guestType") || undefined;
  const roomType = url.searchParams.get("roomType") || url.searchParams.get("stayPreference") || undefined;
  const location = url.searchParams.get("location") || url.searchParams.get("destination") || undefined;
  const priceRange = url.searchParams.get("priceRange") || undefined;
  const ambiance = url.searchParams.get("ambiance") || url.searchParams.get("ambience") || undefined;
  const rooms = url.searchParams.get("rooms") || url.searchParams.get("noOfRooms") || url.searchParams.get("bedrooms")
    ? Number(String(url.searchParams.get("rooms") || url.searchParams.get("noOfRooms") || url.searchParams.get("bedrooms")).replace(/[^0-9]/g, ""))
    : undefined;

  const collection = url.searchParams.get("collection") || url.searchParams.get("curatedCollection") || undefined;
  const budgetMin = url.searchParams.get("budgetMin") ? Number(url.searchParams.get("budgetMin")) : undefined;
  const budgetMax = url.searchParams.get("budgetMax") ? Number(url.searchParams.get("budgetMax")) : undefined;
  const adults = url.searchParams.get("adults") ? Number(url.searchParams.get("adults")) : undefined;
  const children = url.searchParams.get("children") ? Number(url.searchParams.get("children")) : undefined;
  const query = url.searchParams.get("q") || undefined;

  const resorts = await Store.getResortsLive({
    collection,
    type,
    guestType,
    roomType,
    location,
    priceRange,
    ambiance,
    accommodationType: type,
    stayPreference: roomType,
    ambience: ambiance,
    budgetMin,
    budgetMax,
    adults,
    children,
    rooms,
    query
  });

  if (code) {
    const cleanCode = code.toUpperCase().trim();
    const resort = resorts.find(
      (r) => r.code.toUpperCase() === cleanCode || r.id === code || r.slug === code.toLowerCase()
    );
    if (!resort) return NextResponse.json({ error: "Resort not found" }, { status: 404 });
    return NextResponse.json(resort);
  }

  return NextResponse.json(resorts);
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(resortSaveSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const saved = await Store.saveResort(parsed.data as unknown as Resort);
    return NextResponse.json(saved, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const id = url.searchParams.get("id") || url.searchParams.get("code");
  if (!id) return NextResponse.json({ error: "ID or code required" }, { status: 400 });
  const deleted = await Store.deleteResort(id);
  return NextResponse.json({ success: deleted });
}
