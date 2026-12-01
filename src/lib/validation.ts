import { z } from "zod";
import { stripDangerousKeys } from "./security";

export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  raw: unknown
): { ok: true; data: T } | { ok: false; error: string } {
  const sanitized = stripDangerousKeys(raw);
  const result = schema.safeParse(sanitized);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const pathStr = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
    return {
      ok: false,
      error: `${pathStr}${firstIssue?.message || "Invalid input payload"}`
    };
  }
  return { ok: true, data: result.data };
}

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email address is required").max(160),
  password: z.string().min(1, "Password is required").max(200)
});

export const leadCreateSchema = z.object({
  customerName: z.string().trim().min(1, "Customer name is required").max(120),
  phone: z.string().trim().min(6, "Valid phone number is required").max(25),
  email: z.string().trim().email().max(160).optional().or(z.literal("")),
  source: z.enum(["WhatsApp", "Website", "Direct Phone", "Walk-in"]).optional(),
  destination: z.string().trim().max(100).optional(),
  accommodationType: z.string().trim().max(100).optional(),
  stayPreference: z.string().trim().max(100).optional(),
  ambience: z.string().trim().max(100).optional(),
  checkIn: z.string().trim().max(30).optional(),
  checkOut: z.string().trim().max(30).optional(),
  roomsCount: z.coerce.number().int().min(1).max(100).optional(),
  adultsCount: z.coerce.number().int().min(1).max(200).optional(),
  childrenCount: z.coerce.number().int().min(0).max(100).optional(),
  guestsCount: z.coerce.number().int().min(1).max(300).optional(),
  budget: z.coerce.number().min(0).max(10000000).optional(),
  requestedResortCode: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(1500).optional()
});

export const leadPatchSchema = z.object({
  id: z.string().trim().min(1).max(80),
  status: z.enum(["New", "Brochure Sent", "Quoted", "Booked", "Closed"])
});

export const invoiceSaveSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    invoiceNumber: z.string().trim().max(60).optional(),
    customerName: z.string().trim().min(1).max(160),
    resortCode: z.string().trim().min(1).max(40)
  })
  .passthrough();

export const invoiceConfirmSchema = z.object({
  invoiceId: z.string().trim().min(1).max(80),
  paymentStatus: z
    .enum(["Draft", "Sent", "Advance Received", "Fully Paid", "Cancelled"])
    .optional()
});

export const itineraryBookingSchema = z
  .object({
    packageTitle: z.string().trim().min(1).max(200),
    customerName: z.string().trim().min(1).max(160),
    customerPhone: z.string().trim().min(6).max(25)
  })
  .passthrough();

export const resortSaveSchema = z
  .object({
    code: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1).max(200)
  })
  .passthrough();

export const packageSaveSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: z.string().trim().min(1).max(100)
  })
  .passthrough();

export const blogSaveSchema = z
  .object({
    title: z.string().trim().min(1).max(220)
  })
  .passthrough();

export const reviewSaveSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    review: z.string().trim().min(1).max(3000)
  })
  .passthrough();

export const aiEnhanceSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  destination: z.string().trim().max(120).optional().default("Wayanad"),
  accommodationType: z.string().trim().max(120).optional().default("Private Pool Villa"),
  bedrooms: z.coerce.number().int().min(1).max(50).optional().default(2),
  pricePerNight: z.coerce.number().min(0).max(5000000).optional(),
  notes: z.string().trim().max(600).optional().default("")
});

export const fontSettingSchema = z.object({
  headingFont: z.string().trim().regex(/^[a-zA-Z0-9\s-]{1,60}$/),
  bodyFont: z.string().trim().regex(/^[a-zA-Z0-9\s-]{1,60}$/),
  headingLetterSpacing: z.enum(["normal", "wide", "wider"]).optional(),
  headingTransform: z.enum(["none", "uppercase", "capitalize"]).optional(),
  headingWeight: z.enum(["normal", "medium", "semibold", "bold"]).optional()
});

export const typographySaveSchema = z
  .object({
    global: fontSettingSchema
  })
  .passthrough();

export const settingsUpdateSchema = z
  .object({
    heroTitle: z.string().max(300).optional(),
    heroSubtitle: z.string().max(1000).optional(),
    companyName: z.string().max(150).optional(),
    email: z.string().max(160).optional(),
    phone: z.string().max(40).optional(),
    whatsappNumber: z.string().max(40).optional(),
    whatsappWebhookUrl: z.string().max(500).optional()
  })
  .passthrough();

export const videoPatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  watermarkText: z.string().trim().max(120).optional(),
  isActive: z.boolean().optional(),
  passcode: z.string().max(80).optional(),
  expiresAt: z.string().max(60).optional()
});
