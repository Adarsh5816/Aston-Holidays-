import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { requireAuth } from "@/lib/auth";
import { timingSafeCompare } from "@/lib/security";
import { z } from "zod";
import { parseWithSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const codeStudioSchema = z.object({
  passkey: z.string().min(1, "Passkey or admin password is required").max(200),
  moduleName: z.enum([
    "verify_only",
    "resortFilters",
    "itineraryConfig",
    "siteSettings",
    "typographyConfig",
    "master"
  ]),
  rawJson: z.string().max(250000).optional()
});

async function verifySuperAdminPasskey(email: string, providedPasskey: string): Promise<boolean> {
  const configuredPasskey = process.env.SUPER_ADMIN_PASSKEY;
  if (configuredPasskey && configuredPasskey.trim().length >= 8) {
    if (timingSafeCompare(providedPasskey, configuredPasskey.trim())) {
      return true;
    }
  }
  // Fallback: verify against the signed-in admin's own scrypt-hashed account password
  const verifiedUser = await Store.authenticateUser(email, providedPasskey);
  return Boolean(verifiedUser && verifiedUser.role === "admin");
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const taxonomies = Store.getTaxonomies();
    const settings = Store.getSettings();
    const integration = Store.getIntegrationConfig();
    const typography = Store.getTypography();

    return NextResponse.json({
      success: true,
      data: {
        resortFilters: taxonomies.resortFilters,
        itineraryConfig: taxonomies.itineraryConfig,
        siteSettings: settings,
        // Never expose raw secrets in Code Studio payloads
        integrationConfig: {
          whatsappAppBaseUrl: integration.whatsappAppBaseUrl,
          whatsappWebhookPath: integration.whatsappWebhookPath,
          securityMode: integration.securityMode,
          rateLimitPerMinute: integration.rateLimitPerMinute,
          allowedIps: integration.allowedIps,
          botWelcomeHeader: integration.botWelcomeHeader,
          botCallToAction: integration.botCallToAction,
          defaultMinPrice: integration.defaultMinPrice,
          defaultMaxPrice: integration.defaultMaxPrice
        },
        typographyConfig: typography
      }
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsedReq = parseWithSchema(codeStudioSchema, rawBody);
    if (!parsedReq.ok) {
      return NextResponse.json({ error: parsedReq.error }, { status: 400 });
    }

    const { passkey, moduleName, rawJson } = parsedReq.data;

    const authorized = await verifySuperAdminPasskey(auth.session.email, passkey);
    if (!authorized) {
      return NextResponse.json(
        { error: "Unauthorized: Invalid Super Admin passkey or admin password" },
        { status: 401 }
      );
    }

    if (moduleName === "verify_only") {
      return NextResponse.json({ success: true, message: "Super Admin verification passed." });
    }

    if (!rawJson) {
      return NextResponse.json({ error: "Code content cannot be empty" }, { status: 400 });
    }

    let parsed: any;
    try {
      parsed = JSON.parse(rawJson);
    } catch (parseErr: any) {
      return NextResponse.json({ error: `Syntax Error in Code: ${parseErr.message}` }, { status: 400 });
    }

    const currentTaxonomies = Store.getTaxonomies();

    if (moduleName === "resortFilters") {
      if (!parsed.accommodationTypes || !parsed.destinations || !parsed.stayPreferences) {
        return NextResponse.json(
          { error: "Invalid structure: accommodationTypes, destinations, and stayPreferences are required arrays." },
          { status: 400 }
        );
      }
      currentTaxonomies.resortFilters = parsed;
      await Store.saveTaxonomies(currentTaxonomies);
    } else if (moduleName === "itineraryConfig") {
      if (!parsed.vehicleTypes || !parsed.mealPlans) {
        return NextResponse.json(
          { error: "Invalid structure: vehicleTypes and mealPlans are required arrays." },
          { status: 400 }
        );
      }
      currentTaxonomies.itineraryConfig = parsed;
      await Store.saveTaxonomies(currentTaxonomies);
    } else if (moduleName === "siteSettings") {
      Store.updateSettings(parsed);
    } else if (moduleName === "typographyConfig") {
      if (!parsed.global || !parsed.global.headingFont || !parsed.global.bodyFont) {
        return NextResponse.json(
          { error: "Invalid structure: 'global' with 'headingFont' and 'bodyFont' is required." },
          { status: 400 }
        );
      }
      await Store.saveTypography(parsed);
    } else if (moduleName === "master") {
      if (parsed.resortFilters) currentTaxonomies.resortFilters = parsed.resortFilters;
      if (parsed.itineraryConfig) currentTaxonomies.itineraryConfig = parsed.itineraryConfig;
      await Store.saveTaxonomies(currentTaxonomies);
      if (parsed.siteSettings) Store.updateSettings(parsed.siteSettings);
      if (parsed.typographyConfig) await Store.saveTypography(parsed.typographyConfig);
    }

    return NextResponse.json({
      success: true,
      message: `Code updated and deployed live for [${moduleName}]!`
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
