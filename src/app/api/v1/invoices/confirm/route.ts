import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { requireAuth } from "@/lib/auth";
import { validateOutboundUrl } from "@/lib/security";
import { invoiceConfirmSchema, parseWithSchema } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin", "staff"]);
  if (!auth.ok) return auth.response;

  const startTime = Date.now();
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(invoiceConfirmSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const { invoiceId, paymentStatus } = parsed.data;
    const invoice = await Store.getInvoiceByIdLive(invoiceId);
    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    if (paymentStatus) {
      invoice.status = paymentStatus;
      if (paymentStatus === "Fully Paid") {
        invoice.advancePaid = invoice.totalAmount;
        invoice.balanceDue = 0;
      }
    }
    invoice.whatsappVoucherSent = true;
    invoice.whatsappVoucherSentAt = new Date().toISOString();
    if (!invoice.isLocked) {
      const v1Snapshot = {
        versionNumber: invoice.version || 1,
        savedAt: new Date().toISOString(),
        reason: "Shared with customer via WhatsApp (v1 Original)",
        author: auth.session.name || "WhatsApp Dispatch",
        snapshotData: JSON.parse(JSON.stringify(invoice))
      };
      invoice.isLocked = true;
      invoice.lockedReason = "Sent to customer via WhatsApp (v1 Locked)";
      invoice.version = invoice.version || 1;
      invoice.versions = [...(invoice.versions || []), v1Snapshot];
    }
    await Store.saveInvoice(invoice);

    const configuredBase = process.env.NEXT_PUBLIC_SITE_URL;
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "localhost:3000";
    const proto = req.headers.get("x-forwarded-proto") || "http";
    const baseUrl = configuredBase || `${proto}://${host}`;

    const { messageText, destinationUrl, googleMapsUrl } = Store.generateBookingWhatsAppMessage(
      invoice,
      baseUrl
    );

    const config = Store.getIntegrationConfig();
    let webhookDispatched = false;
    let webhookResponseData: any = null;
    let webhookError: string | null = null;

    const targetUrl = config.whatsappAppBaseUrl
      ? `${config.whatsappAppBaseUrl.replace(/\/+$/, "")}${config.whatsappWebhookPath.startsWith("/") ? "" : "/"}${config.whatsappWebhookPath}`
      : Store.getSettings().whatsappWebhookUrl;

    if (targetUrl) {
      const urlCheck = await validateOutboundUrl(targetUrl);
      if (!urlCheck.safe) {
        webhookError = `Webhook URL blocked by SSRF guard: ${urlCheck.reason}`;
      } else {
        try {
          const cleanPhone = invoice.customerPhone.replace(/[^0-9]/g, "");
          const outboundPayload = {
            recipientPhone: cleanPhone,
            customerName: invoice.customerName,
            message: messageText,
            voucherUrl: destinationUrl,
            googleMapsUrl,
            invoiceNumber: invoice.invoiceNumber
          };

          const headers: Record<string, string> = {
            "Content-Type": "application/json"
          };
          if (config.outboundApiKey) headers["x-api-key"] = config.outboundApiKey;
          if (config.outboundSecret) headers["Authorization"] = `Bearer ${config.outboundSecret}`;

          const res = await fetch(urlCheck.url.toString(), {
            method: "POST",
            headers,
            body: JSON.stringify(outboundPayload),
            redirect: "error",
            signal: AbortSignal.timeout(4000)
          });

          webhookDispatched = res.ok;
          try {
            webhookResponseData = await res.json();
          } catch {
            webhookResponseData = { statusText: res.statusText, status: res.status };
          }

          Store.updateIntegrationConfig({
            lastOutboundSyncAt: new Date().toISOString(),
            lastOutboundStatus: res.ok ? "success" : "failed"
          });

          Store.addAuditLog({
            type: "outbound_voucher",
            method: "POST",
            endpoint: urlCheck.url.origin + urlCheck.url.pathname,
            statusCode: res.status,
            durationMs: Date.now() - startTime,
            status: res.ok ? "success" : "error",
            summary: `Voucher dispatch for #${invoice.invoiceNumber} to ${cleanPhone} (${res.status} ${res.statusText})`,
            payloadSummary: JSON.stringify({
              recipient: cleanPhone,
              invoiceNumber: invoice.invoiceNumber
            })
          });
        } catch (e: any) {
          webhookError = e.message || "Failed to reach WhatsApp App webhook";
          Store.updateIntegrationConfig({
            lastOutboundSyncAt: new Date().toISOString(),
            lastOutboundStatus: "failed"
          });
          Store.addAuditLog({
            type: "outbound_voucher",
            method: "POST",
            endpoint: urlCheck.url.origin + urlCheck.url.pathname,
            statusCode: 504,
            durationMs: Date.now() - startTime,
            status: "error",
            summary: `Voucher webhook call failed: ${webhookError}`
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      invoice,
      messageText,
      voucherUrl: destinationUrl,
      googleMapsUrl,
      webhookDispatched,
      webhookResponseData,
      webhookError,
      directWhatsAppUrl: `https://wa.me/${invoice.customerPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(messageText)}`
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
