import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import {
  checkRateLimitDistributed,
  getClientIp,
  sanitizeString,
  verifyWebhookSignature
} from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimitDistributed(`webhook:${clientIp}`, 60, 60);
  if (rateCheck.limited) {
    return NextResponse.json(
      { error: "Webhook rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSeconds) } }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const resortCode = sanitizeString(searchParams.get("resort") || "AH-GENERIC", 40)
      .replace(/[^a-zA-Z0-9_-]/g, "");

    const rawBody = await req.text();
    if (!rawBody || rawBody.length > 64 * 1024) {
      return NextResponse.json({ error: "Invalid webhook payload size" }, { status: 400 });
    }

    const conn = Store.getResortApiConnectionByCode(resortCode);
    const secret =
      conn?.apiSecret ||
      process.env.RESORT_WEBHOOK_SECRET ||
      Store.getIntegrationConfig().inboundSecret ||
      "";

    const sigHeader = req.headers.get("x-webhook-signature") || req.headers.get("x-aston-signature");
    const tsHeader = req.headers.get("x-webhook-timestamp");

    const sigCheck = verifyWebhookSignature(rawBody, sigHeader, tsHeader, secret);
    if (!sigCheck.valid) {
      Store.addAuditLog({
        type: "security_alert",
        method: "POST",
        endpoint: "/api/v1/resort-sync/webhook",
        clientIp,
        statusCode: 401,
        durationMs: 0,
        status: "blocked",
        summary: `Rejected unsigned/invalid resort webhook for ${resortCode}: ${sigCheck.reason}`
      });
      return NextResponse.json(
        { error: sigCheck.reason || "Unauthorized webhook signature" },
        { status: 401 }
      );
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Malformed JSON webhook body" }, { status: 400 });
    }

    const now = new Date().toISOString();
    Store.refreshLiveAvailability(resortCode);
    Store.addAuditLog({
      type: "inbound_recommend",
      method: "POST",
      endpoint: "/api/v1/resort-sync/webhook",
      clientIp,
      statusCode: 200,
      durationMs: 5,
      status: "success",
      summary: `Verified PMS webhook from ${resortCode}: ${sanitizeString(payload?.event || payload?.action || "INVENTORY_UPDATE", 60)}`
    });

    return NextResponse.json({
      received: true,
      resortCode,
      processedAt: now,
      status: "ACKNOWLEDGED"
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
