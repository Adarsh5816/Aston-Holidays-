import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { requireAuth } from "@/lib/auth";
import { validateOutboundUrl } from "@/lib/security";
import { z } from "zod";
import { parseWithSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

function maskSecret(val: string | undefined): string {
  if (!val) return "";
  if (val.length <= 8) return "••••••••";
  return `${val.slice(0, 4)}••••••••${val.slice(-4)}`;
}

const devActionSchema = z.object({
  action: z.enum(["update_config", "test_ping_outbound", "clear_audit_logs"]),
  config: z
    .object({
      whatsappAppBaseUrl: z.string().max(400).optional(),
      whatsappWebhookPath: z.string().max(200).optional(),
      outboundApiKey: z.string().max(200).optional(),
      outboundSecret: z.string().max(200).optional(),
      inboundApiKey: z.string().max(200).optional(),
      inboundSecret: z.string().max(200).optional(),
      securityMode: z.enum(["strict", "permissive"]).optional(),
      rateLimitPerMinute: z.coerce.number().int().min(10).max(5000).optional(),
      allowedIps: z.array(z.string().max(64)).max(50).optional(),
      botWelcomeHeader: z.string().max(300).optional(),
      botCallToAction: z.string().max(500).optional(),
      defaultMinPrice: z.coerce.number().min(0).max(1000000).optional(),
      defaultMaxPrice: z.coerce.number().min(0).max(10000000).optional()
    })
    .optional(),
  targetUrl: z.string().max(400).optional()
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const config = Store.getIntegrationConfig();
    const auditLogs = await Store.getAuditLogsLive(60);

    return NextResponse.json({
      success: true,
      config: {
        ...config,
        outboundApiKey: maskSecret(config.outboundApiKey),
        outboundSecret: maskSecret(config.outboundSecret),
        inboundApiKey: maskSecret(config.inboundApiKey),
        inboundSecret: maskSecret(config.inboundSecret)
      },
      auditLogs,
      securitySummary: {
        securityMode: config.securityMode,
        rateLimitPerMinute: config.rateLimitPerMinute,
        allowedIpsCount: config.allowedIps?.length || 0,
        hasInboundApiKey: Boolean(config.inboundApiKey),
        hasInboundSecret: Boolean(config.inboundSecret),
        hasOutboundApiKey: Boolean(config.outboundApiKey),
        hasOutboundSecret: Boolean(config.outboundSecret)
      }
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = parseWithSchema(devActionSchema, rawBody);
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    }

    const { action, config: incomingConfig, targetUrl } = parsed.data;

    if (action === "update_config") {
      const sanitizedConfig = { ...(incomingConfig || {}) };
      // Ignore masked placeholders if user saved without modifying a secret field
      for (const field of ["outboundApiKey", "outboundSecret", "inboundApiKey", "inboundSecret"] as const) {
        const val = sanitizedConfig[field];
        if (typeof val === "string" && val.includes("••••")) {
          delete sanitizedConfig[field];
        }
      }

      if (sanitizedConfig.whatsappAppBaseUrl) {
        const urlCheck = await validateOutboundUrl(sanitizedConfig.whatsappAppBaseUrl);
        if (!urlCheck.safe) {
          return NextResponse.json(
            { success: false, error: `Invalid WhatsApp App URL: ${urlCheck.reason}` },
            { status: 400 }
          );
        }
      }

      const updatedConfig = Store.updateIntegrationConfig(sanitizedConfig);
      return NextResponse.json({
        success: true,
        message: "Integration configuration updated successfully",
        config: {
          ...updatedConfig,
          outboundApiKey: maskSecret(updatedConfig.outboundApiKey),
          outboundSecret: maskSecret(updatedConfig.outboundSecret),
          inboundApiKey: maskSecret(updatedConfig.inboundApiKey),
          inboundSecret: maskSecret(updatedConfig.inboundSecret)
        }
      });
    }

    if (action === "test_ping_outbound") {
      const config = Store.getIntegrationConfig();
      const targetBase = targetUrl || config.whatsappAppBaseUrl;
      if (!targetBase) {
        return NextResponse.json(
          { success: false, error: "No WhatsApp App Base URL provided" },
          { status: 400 }
        );
      }

      const webhookPath = config.whatsappWebhookPath.startsWith("/")
        ? config.whatsappWebhookPath
        : `/${config.whatsappWebhookPath}`;
      const pingUrl = `${targetBase.replace(/\/+$/, "")}${webhookPath}`;

      // SSRF protection: block private/internal IPs, metadata endpoints, non-HTTPS
      const urlCheck = await validateOutboundUrl(pingUrl);
      if (!urlCheck.safe) {
        Store.addAuditLog({
          type: "security_alert",
          method: "POST",
          endpoint: pingUrl,
          statusCode: 403,
          durationMs: 0,
          status: "blocked",
          summary: `Blocked unsafe outbound SSRF target: ${urlCheck.reason}`
        });
        return NextResponse.json(
          { success: false, error: `Outbound target rejected: ${urlCheck.reason}` },
          { status: 400 }
        );
      }

      const startTime = Date.now();
      try {
        const pingPayload = {
          _diagnosticPing: true,
          probeType: "aston-holidays-health-check",
          sender: "Aston Holidays Operations Hub",
          timestamp: Date.now()
        };

        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "User-Agent": "AstonHolidays-DiagnosticSync/2.0"
        };
        if (config.outboundApiKey) headers["x-api-key"] = config.outboundApiKey;
        if (config.outboundSecret) headers["Authorization"] = `Bearer ${config.outboundSecret}`;

        const res = await fetch(urlCheck.url.toString(), {
          method: "POST",
          headers,
          body: JSON.stringify(pingPayload),
          redirect: "error",
          signal: AbortSignal.timeout(5000)
        });

        const latencyMs = Date.now() - startTime;
        let responseBody: any = null;
        try {
          responseBody = await res.json();
        } catch {
          responseBody = { status: res.status, statusText: res.statusText };
        }

        Store.addAuditLog({
          type: "diagnostic_ping",
          method: "POST",
          endpoint: urlCheck.url.origin + urlCheck.url.pathname,
          statusCode: res.status,
          durationMs: latencyMs,
          status: res.ok ? "success" : "error",
          summary: `Outbound Diagnostic Ping to WhatsApp App (${res.status} ${res.statusText} in ${latencyMs}ms)`
        });

        return NextResponse.json({
          success: true,
          online: res.ok || res.status < 500,
          statusCode: res.status,
          statusText: res.statusText,
          latencyMs,
          targetUrl: urlCheck.url.origin + urlCheck.url.pathname,
          response: responseBody
        });
      } catch (err: any) {
        const latencyMs = Date.now() - startTime;
        Store.addAuditLog({
          type: "diagnostic_ping",
          method: "POST",
          endpoint: pingUrl,
          statusCode: 504,
          durationMs: latencyMs,
          status: "error",
          summary: `Outbound Diagnostic Ping failed: ${err.message}`
        });

        return NextResponse.json({
          success: false,
          online: false,
          error: err.message || "Connection refused or timed out",
          latencyMs,
          targetUrl: pingUrl
        });
      }
    }

    if (action === "clear_audit_logs") {
      await Store.clearAuditLogs();
      return NextResponse.json({ success: true, message: "Audit logs cleared" });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
