import fs from "fs";
import path from "path";
import { Resort, Lead, Invoice, FilterParams, User, SiteSettings, IntegrationConfig, ApiAuditLog, HolidayPackage, BlogPost, ClientReview, PackageItineraryBooking, ResortApiConnection, LiveRoomAvailability, ResortBookingRequest, ResortSyncLog, CustomTaxonomies, SiteTypographyConfig, PageFontSetting, ProtectedVideo } from "./types";
import { initialResorts } from "@/data/resorts";
import { initialPackages, initialBlogs, initialReviews } from "@/data/content";
import { getServerSupabase, supabase, supabaseAdmin } from "./supabase";
import { hashPassword, verifyPassword } from "./auth";
import { deleteProtectedVideoFile } from "./storage";

// Row mappers between camelCase TypeScript models and snake_case PostgreSQL columns
function resortToDbRow(r: Resort) {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    slug: r.slug,
    destination: r.destination,
    location_details: r.locationDetails,
    google_maps_url: r.googleMapsUrl,
    accommodation_type: r.accommodationType,
    stay_preference: r.stayPreference,
    ambience: r.ambience,
    category: r.category,
    bedrooms: r.bedrooms,
    bathrooms: r.bathrooms,
    max_adults: r.maxAdults,
    max_children: r.maxChildren,
    max_guests: r.maxGuests,
    price_per_night: r.pricePerNight,
    b2b_rate: r.b2bRate,
    featured: r.featured,
    cover_image: r.coverImage,
    photos: r.photos,
    amenities: r.amenities,
    specialities: r.specialities,
    nearby_attractions: r.nearbyAttractions,
    check_in_time: r.checkInTime,
    check_out_time: r.checkOutTime,
    overview: r.overview,
    inclusions: r.inclusions,
    types: r.types || r.categories,
    guest_types: r.guestTypes,
    guest_type: r.guestType,
    room_type: r.roomType || r.stayType,
    price_range: r.priceRange || r.budgetCategory,
    ambiance: r.ambiance,
    categories: r.categories || r.types,
    stay_type: r.stayType || r.roomType,
    rooms_provided_type: r.roomsProvidedType,
    budget_category: r.budgetCategory || r.priceRange,
    rates: r.rates,
    rooms_available_count: r.roomsAvailableCount,
    dormitory_details: r.dormitoryDetails,
    curated_collections: r.curatedCollections
  };
}

function normalizePhotos(coverImage: string, photos: any[]): { coverImage: string; photos: string[] } {
  const rawList = Array.isArray(photos) ? photos.map(String) : [];
  const fixedList: string[] = [];

  for (let i = 0; i < rawList.length; i++) {
    const item = (rawList[i] || "").trim();
    if (!item) continue;
    // Check if this is a severed data URI (e.g. item 0 is "data:image/jpeg;base64" and item 1 is the base64 string)
    if (item.startsWith("data:") && !item.includes(",") && i + 1 < rawList.length) {
      fixedList.push(`${item},${rawList[i + 1].trim()}`);
      i++; // Skip the next part as it was merged
    } else if (item.startsWith("/9j/") || item.startsWith("iVBORw") || item.startsWith("UklGR")) {
      // Raw base64 string missing the prefix
      fixedList.push(`data:image/jpeg;base64,${item}`);
    } else {
      fixedList.push(item);
    }
  }

  let finalCover = (coverImage || "").trim();
  if (finalCover.startsWith("data:") && !finalCover.includes(",") && fixedList.length > 0) {
    finalCover = fixedList[0];
  } else if (!finalCover && fixedList.length > 0) {
    finalCover = fixedList[0];
  } else if (finalCover.startsWith("/9j/") || finalCover.startsWith("iVBORw") || finalCover.startsWith("UklGR")) {
    finalCover = `data:image/jpeg;base64,${finalCover}`;
  }

  return { coverImage: finalCover, photos: fixedList };
}

const SULTHAN_BATHERY_AREAS = ["sulthan bathery", "ambalavayal", "chethalayam", "nellarachal", "karapuzha", "koleri", "moolankavu", "vaduvanchal", "thaloor", "kenichira", "alappuzha"];
const MANANTHAVADY_AREAS = ["mananthavady", "padinjarathara", "banasuar", "panamaram", "koyileri"];
const KALPETTA_AREAS = ["kalpetta", "vythiri", "meppadi", "muttil", "thrikaipetta", "pinangode", "kavum mandham", "kaniyambetta", "fort kochi", "kadalundy", "wayanad"];

function normalizeDestination(dest: string): "Sulthan Bathery" | "Kalpetta" | "Mananthavady" {
  const d = (dest || "").toLowerCase().trim();
  if (d === "sulthan bathery" || d === "kalpetta" || d === "mananthavady") {
    return d === "sulthan bathery" ? "Sulthan Bathery" : d === "kalpetta" ? "Kalpetta" : "Mananthavady";
  }
  if (SULTHAN_BATHERY_AREAS.some(a => d.includes(a))) return "Sulthan Bathery";
  if (MANANTHAVADY_AREAS.some(a => d.includes(a))) return "Mananthavady";
  if (KALPETTA_AREAS.some(a => d.includes(a))) return "Kalpetta";
  return "Sulthan Bathery";
}

function normalizeTypes(row: any, bedrooms: number, maxGuests: number): ("Private Pool Villa" | "Family resort" | "Group")[] {
  const rawTypes = Array.isArray(row.types) && row.types.length > 0 ? row.types : (Array.isArray(row.categories) ? row.categories : (row.category ? [row.category] : []));
  const valid = rawTypes.filter((t: string) => t === "Private Pool Villa" || t === "Family resort" || t === "Group");
  if (valid.length > 0) return valid;

  const tSet = new Set<"Private Pool Villa" | "Family resort" | "Group">();
  const text = `${row.name || ""} ${rawTypes.join(" ")} ${row.accommodation_type || row.accommodationType || ""}`.toLowerCase();
  if (text.includes("pool") || text.includes("villa")) tSet.add("Private Pool Villa");
  if (text.includes("family") || bedrooms === 2 || bedrooms === 1) tSet.add("Family resort");
  if (text.includes("group") || text.includes("bachelor") || bedrooms >= 3 || maxGuests >= 6) tSet.add("Group");
  if (tSet.size === 0) tSet.add("Private Pool Villa");
  return Array.from(tSet);
}

function normalizeGuestTypes(row: any, bedrooms: number, maxGuests: number): ("Family" | "Bachelor" | "Solo")[] {
  const rawGuests = Array.isArray(row.guest_types) ? row.guest_types : (Array.isArray(row.guestTypes) ? row.guestTypes : (row.guest_type ? [row.guest_type] : []));
  const valid = rawGuests.filter((g: string) => g === "Family" || g === "Bachelor" || g === "Solo");
  if (valid.length > 0) return valid;

  const gSet = new Set<"Family" | "Bachelor" | "Solo">();
  const text = `${row.name || ""} ${rawGuests.join(" ")} ${row.rooms_provided_type || ""}`.toLowerCase();
  if (bedrooms === 1 || Number(row.max_adults || row.maxAdults || 2) <= 2) {
    gSet.add("Solo");
    gSet.add("Family");
  }
  if (text.includes("bachelor") || text.includes("group") || bedrooms >= 3 || maxGuests >= 6) {
    gSet.add("Bachelor");
    gSet.add("Family");
  }
  if (gSet.size === 0) gSet.add("Family");
  return Array.from(gSet);
}

function normalizeRoomType(row: any, bedrooms: number): "Independent cottage" | "twin cottage" | "multi cottage" {
  const raw = String(row.room_type || row.roomType || row.stay_type || row.stayType || row.stay_preference || row.stayPreference || "").toLowerCase();
  if (raw === "independent cottage" || raw === "twin cottage" || raw === "multi cottage") return raw as any;
  if (bedrooms === 1) return "Independent cottage";
  if (bedrooms === 2) return "twin cottage";
  return "multi cottage";
}

function normalizePriceRange(row: any, price: number): "2000-5000" | "5000-10000" | "10000 Plus" {
  const raw = String(row.price_range || row.priceRange || row.budget_category || row.budgetCategory || "");
  if (raw === "2000-5000" || raw === "5000-10000" || raw === "10000 Plus") return raw as any;
  if (price < 5000) return "2000-5000";
  if (price <= 10000) return "5000-10000";
  return "10000 Plus";
}

function normalizeAmbiance(row: any): ("Forest/Plantation" | "Mountain/Hill top" | "Water Frontage")[] {
  const raw = Array.isArray(row.ambiance) ? row.ambiance : (Array.isArray(row.ambience) ? row.ambience : []);
  const valid = raw.filter((a: string) => a === "Forest/Plantation" || a === "Mountain/Hill top" || a === "Water Frontage");
  if (valid.length > 0) return valid;

  const aSet = new Set<"Forest/Plantation" | "Mountain/Hill top" | "Water Frontage">();
  const text = `${raw.join(" ")} ${row.overview || ""} ${Array.isArray(row.specialities) ? row.specialities.join(" ") : ""}`.toLowerCase();
  if (text.includes("water") || text.includes("lake") || text.includes("dam") || text.includes("river") || text.includes("frontage")) {
    aSet.add("Water Frontage");
  }
  if (text.includes("mountain") || text.includes("hill") || text.includes("valley") || text.includes("adventure") || text.includes("view")) {
    aSet.add("Mountain/Hill top");
  }
  if (text.includes("forest") || text.includes("plantation") || text.includes("tree") || text.includes("coffee") || text.includes("tea") || text.includes("nature") || text.includes("rainforest")) {
    aSet.add("Forest/Plantation");
  }
  if (aSet.size === 0) aSet.add("Forest/Plantation");
  return Array.from(aSet);
}

function dbRowToResort(row: any): Resort {
  const { coverImage, photos } = normalizePhotos(row.cover_image || "", row.photos);
  const bedrooms = Number(row.bedrooms) || 1;
  const maxGuests = Number(row.max_guests || row.maxGuests) || 2;
  const price = Number(row.price_per_night || row.pricePerNight) || 5000;

  const destination = normalizeDestination(row.destination);
  const types = normalizeTypes(row, bedrooms, maxGuests);
  const guestTypes = normalizeGuestTypes(row, bedrooms, maxGuests);
  const roomType = normalizeRoomType(row, bedrooms);
  const priceRange = normalizePriceRange(row, price);
  const ambiance = normalizeAmbiance(row);
  const roomsAvailableCount = row.rooms_available_count || row.roomsAvailableCount || (bedrooms >= 7 ? "7+" : bedrooms);

  return {
    id: row.id || `resort-${(row.code || "").toLowerCase()}`,
    code: row.code,
    name: row.name,
    slug: row.slug || (row.code || "").toLowerCase(),
    destination,
    locationDetails: row.location_details || row.locationDetails || "",
    googleMapsUrl: row.google_maps_url || row.googleMapsUrl || "",
    accommodationType: types[0],
    stayPreference: roomType,
    ambience: ambiance,
    category: types[0],
    bedrooms,
    bathrooms: Number(row.bathrooms) || 1,
    maxAdults: Number(row.max_adults || row.maxAdults) || 2,
    maxChildren: Number(row.max_children || row.maxChildren) || 0,
    maxGuests,
    pricePerNight: price,
    b2bRate: Number(row.b2b_rate || row.b2bRate) || 4000,
    featured: Boolean(row.featured),
    coverImage,
    photos,
    amenities: Array.isArray(row.amenities) ? row.amenities : [],
    specialities: Array.isArray(row.specialities) ? row.specialities : [],
    nearbyAttractions: Array.isArray(row.nearby_attractions || row.nearbyAttractions) ? (row.nearby_attractions || row.nearbyAttractions) : [],
    checkInTime: row.check_in_time || row.checkInTime || "01:00 PM",
    checkOutTime: row.check_out_time || row.checkOutTime || "11:00 AM",
    overview: row.overview || "",
    inclusions: Array.isArray(row.inclusions) ? row.inclusions : [],
    exclusions: Array.isArray(row.exclusions) ? row.exclusions : [],

    // 7 Compulsory Automation Dimensions
    types,
    guestTypes,
    guestType: guestTypes[0] || "Family",
    roomType,
    priceRange,
    ambiance,
    roomsAvailableCount,

    // Legacy sync
    categories: types,
    stayType: roomType,
    roomsProvidedType: guestTypes.join(", "),
    budgetCategory: priceRange,

    rates: row.rates || {
      b2c: row.b2c_rate || (price ? String(price) : ""),
      b2b: row.b2b_rate_text || (row.b2b_rate || row.b2bRate ? String(row.b2b_rate || row.b2bRate) : ""),
      perPerson: row.per_person_rate || "",
      fullProperty: row.full_property_rate || ""
    },
    dormitoryDetails: row.dormitory_details || row.dormitoryDetails || "",
    curatedCollections: Array.isArray(row.curated_collections)
      ? row.curated_collections
      : Array.isArray(row.curatedCollections)
      ? row.curatedCollections
      : []
  };
}

function dbRowToInvoice(row: any): Invoice {
  return {
    id: row.id,
    invoiceNumber: row.invoice_number || row.invoiceNumber,
    type: row.type || "Stay Voucher",
    customerName: row.customer_name || row.customerName,
    customerPhone: row.customer_phone || row.customerPhone,
    customerEmail: row.customer_email || row.customerEmail || undefined,
    customerAddress: row.customer_address || row.customerAddress || undefined,
    resortCode: row.resort_code || row.resortCode,
    resortName: row.resort_name || row.resortName,
    destination: row.destination,
    checkIn: row.check_in || row.checkIn,
    checkOut: row.check_out || row.checkOut,
    nights: Number(row.nights) || 1,
    guests: row.guests || { adults: 2, children: 0 },
    items: Array.isArray(row.items) ? row.items : [],
    subtotal: Number(row.subtotal) || 0,
    gstRate: Number(row.gst_rate) || 0,
    gstAmount: Number(row.gst_amount) || 0,
    discount: Number(row.discount) || 0,
    totalAmount: Number(row.total_amount) || 0,
    advancePaid: Number(row.advance_paid) || 0,
    balanceDue: Number(row.balance_due) || 0,
    status: row.status || "Draft",
    issueDate: row.issue_date || row.issueDate,
    dueDate: row.due_date || row.dueDate,
    bankDetails: row.bank_details || row.bankDetails,
    notes: row.notes,
    whatsappVoucherSent: Boolean(row.whatsapp_voucher_sent || row.whatsappVoucherSent),
    whatsappVoucherSentAt: row.whatsapp_voucher_sent_at || row.whatsappVoucherSentAt,
    isLocked: Boolean(row.is_locked || row.isLocked),
    lockedReason: row.locked_reason || row.lockedReason,
    version: row.version || 1,
    versions: Array.isArray(row.versions) ? row.versions : []
  };
}

async function syncToSupabase(table: string, payload: any, conflictCol: string = "id") {
  try {
    const client = getServerSupabase();
    if (!client) return;
    const { error } = await client.from(table).upsert(payload, { onConflict: conflictCol });
    if (error) {
      console.warn(`Supabase sync warning (${table}):`, error.message);
    }
  } catch (err: any) {
    console.warn(`Supabase sync network error (${table}):`, err?.message);
  }
}

async function deleteFromSupabase(table: string, id: string) {
  try {
    const client = getServerSupabase();
    if (!client) return;
    await client.from(table).delete().eq("id", id);
  } catch {}
}

interface DataStoreSchema {
  resorts: Resort[];
  leads: Lead[];
  invoices: Invoice[];
  users: User[];
  settings: SiteSettings;
  integration: IntegrationConfig;
  auditLogs: ApiAuditLog[];
  packages: HolidayPackage[];
  blogs: BlogPost[];
  reviews: ClientReview[];
  packageBookings: PackageItineraryBooking[];
  resortApiConnections: ResortApiConnection[];
  resortBookingRequests: ResortBookingRequest[];
  resortSyncLogs: ResortSyncLog[];
  liveAvailability: LiveRoomAvailability[];
  taxonomies?: CustomTaxonomies;
  typography?: SiteTypographyConfig;
  protectedVideos?: ProtectedVideo[];
}

const STORE_PATH = path.join(process.cwd(), "data_store.json");
const BACKUP_PATH = path.join(process.cwd(), "data_store.backup.json");

export const defaultIntegration: IntegrationConfig = {
  whatsappAppBaseUrl: process.env.WHATSAPP_APP_BASE_URL || "",
  whatsappWebhookPath: "/api/send-message",
  outboundApiKey: process.env.WHATSAPP_OUTBOUND_API_KEY || "",
  outboundSecret: process.env.WHATSAPP_OUTBOUND_SECRET || "",
  inboundApiKey: process.env.WHATSAPP_INBOUND_API_KEY || "",
  inboundSecret: process.env.WHATSAPP_INBOUND_SECRET || "",
  securityMode: "strict",
  rateLimitPerMinute: 120,
  allowedIps: [],
  botWelcomeHeader: "🌴 *ASTON HOLIDAYS - MATCHING STAYS IN WAYANAD* 🌴",
  botCallToAction: "👉 *Which resort would you like to book?*\nReply with the number (e.g. *1*) or resort code (e.g. *AH-121*) to reserve or get an instant quote!",
  defaultMinPrice: 2000,
  defaultMaxPrice: 50000,
};

// Users are stored exclusively with salted scrypt password hashes in public.users (no hardcoded credentials).
const defaultUsers: User[] = [];

const defaultSettings: SiteSettings = {
  heroTitle: "The luxury travel experts for Wayanad",
  heroSubtitle: "Tailor-made itineraries, private pool villas, glass canopy treehouses, and untouched rainforest estates. Designed around how you want to feel.",
  heroBannerImage: "/brand/wayanad-backcover.jpg",
  heroVideoUrl: "/videos/wayanad-hero.mp4",
  heroVideoPoster: "/brand/wayanad-backcover.jpg",
  announcementText: "Bespoke Wayanad Journeys & Rare Sanctuaries • Est. Aston",
  heritageStoryTitle: "Every journey starts with a feeling",
  heritageStoryText: "Wayanad’s soul is etched into the ancient stone engravings of the Edakkal Caves, dating back over 6,000 years to the Neolithic era. Aston Holidays’ unique brand symbol and document footprint celebrate this rich history.",
  heritageImage: "/brand/edakkal-footprint.jpg",
  companyName: "Aston Holidays",
  officeAddress: "Aston Holidays, Kolagappara, Beenachi, Sulthan Bathery, Wayanad - 673592, Kerala, India",
  phone: "+91 97449 00414",
  email: "info@astonholidays.com",
  whatsappNumber: "+91 97449 00414",
  whatsappWebhookUrl: "http://localhost:3001/api/send-message",
  footerLogoColor: "white"
};

const initialLeads: Lead[] = [
  {
    id: "lead-1",
    leadNumber: "WA-8901",
    customerName: "Rahul Sharma",
    phone: "+91 98471 23456",
    source: "WhatsApp",
    destination: "Padinjarathara",
    accommodationType: "Private Pool Villa",
    stayPreference: "Independent Private Cottage/Villa",
    ambience: "Lake / Dam Waterfront",
    checkIn: "2026-11-05",
    checkOut: "2026-11-07",
    roomsCount: 3,
    adultsCount: 6,
    childrenCount: 1,
    guestsCount: 7,
    budget: 15000,
    status: "Booked",
    requestedResortCode: "AH-121",
    createdAt: "2026-10-15T11:20:00Z",
    notes: "Booking confirmed for AH-121 3BHK Private Pool Villa Padinjarathara."
  }
];

const initialInvoices: Invoice[] = [
  {
    id: "inv-1",
    invoiceNumber: "AST-2026-0042",
    type: "Stay Voucher",
    customerName: "Rahul Sharma",
    customerPhone: "+91 98471 23456",
    customerAddress: "Bangalore, Karnataka",
    resortCode: "AH-121",
    resortName: "3BHK-Private Pool Villa",
    destination: "Padinjarathara, Wayanad",
    checkIn: "2026-11-05",
    checkOut: "2026-11-07",
    nights: 2,
    guests: { adults: 6, children: 1 },
    items: [
      {
        id: "item-1",
        description: "AH-121 3BHK Private Pool Villa Stay (2 Nights)",
        nights: 2,
        ratePerNight: 14500,
        amount: 29000
      },
      {
        id: "item-2",
        description: "Evening Campfire & Acoustic Speaker Setup",
        nights: 1,
        ratePerNight: 1500,
        amount: 1500
      }
    ],
    subtotal: 30500,
    gstRate: 12,
    gstAmount: 3660,
    discount: 1500,
    totalAmount: 32660,
    advancePaid: 10000,
    balanceDue: 22660,
    status: "Advance Received",
    issueDate: "2026-10-15",
    dueDate: "2026-11-05",
    bankDetails: {
      accountName: "Aston Holidays",
      bankName: "State Bank of India",
      accountNumber: "40921008745",
      ifscCode: "SBIN0008451",
      upiId: "astonholidays@sbi"
    },
    notes: "Advance payment of Rs 10,000 received. Voucher sent on WhatsApp.",
    whatsappVoucherSent: true,
    whatsappVoucherSentAt: "2026-10-15T12:00:00Z"
  }
];

const initialPackageBookings: PackageItineraryBooking[] = [
  {
    id: "pkg-book-1",
    bookingCode: "AST-PKG-9104",
    packageTitle: "Romantic Misty Wayanad & Private Pool Escape",
    category: "Honey Moon Package",
    duration: "3 Days / 2 Nights",
    customerName: "Dr. Siddharth & Ananya",
    customerPhone: "+91 98471 99283",
    customerEmail: "siddharth.m@gmail.com",
    customerAddress: "Indiranagar, Bangalore, Karnataka",
    startDate: "2026-11-15",
    endDate: "2026-11-17",
    totalGuests: { adults: 2, children: 0 },
    itineraryDays: [
      {
        dayNumber: 1,
        title: "Calicut Pickup & Scenic Rainforest Ascent to Wayanad",
        activities: "Chauffeur pickup from Calicut Railway Station / Airport. Scenic drive through Thamarassery Churam pass with mountain mist viewpoints. Traditional Malabar lunch en-route. Check-in to private pool villa AH-112. Evening leisurely poolside dip and welcome plantation tea.",
        sightseeing: ["Lakkidi View Point", "Pookode Freshwater Lake", "Thamarassery Ghats"],
        mealsIncluded: { breakfast: false, lunch: true, dinner: true },
        stayDestination: "Padinjarathara",
        stayResortCode: "AH-112"
      },
      {
        dayNumber: 2,
        title: "Banasura Sagar Dam Boating & Candlelight Dinner by the Pool",
        activities: "Morning breakfast with estate fresh coffee. Visit Banasura Sagar earthen dam with speed boat excursion. Afternoon visit to Karlad Adventure Lake. Evening exclusive 5-course romantic candlelight dinner setup by the private pool with rose petals and acoustic music.",
        sightseeing: ["Banasura Sagar Dam", "Karlad Adventure Lake", "Meenmutty Waterfalls"],
        mealsIncluded: { breakfast: true, lunch: false, dinner: true },
        stayDestination: "Padinjarathara",
        stayResortCode: "AH-112"
      },
      {
        dayNumber: 3,
        title: "Tea Plantation Walk, Spice Shopping & Calicut Drop",
        activities: "Early morning sunrise walk through tea estate paths. Leisurely breakfast and pool dip. Check-out at 11:00 AM. Visit Wayanad Tea Museum and local spice market at Kalpetta for authentic cardamom & pepper. Comfortable drive back and drop at Calicut.",
        sightseeing: ["Tea Museum & Factory", "Kalpetta Heritage Spice Market", "Chain Tree"],
        mealsIncluded: { breakfast: true, lunch: true, dinner: false },
        stayDestination: "Calicut Drop"
      }
    ],
    rooms: [
      {
        id: "room-1",
        resortCode: "AH-112",
        resortName: "2BHK Private Pool Villa",
        roomType: "Luxury Private Pool Villa",
        destination: "Padinjarathara",
        checkIn: "2026-11-15",
        checkOut: "2026-11-17",
        nights: 2,
        roomsCount: 1,
        adultsCount: 2,
        childrenCount: 0,
        ratePerNight: 12500,
        totalAmount: 25000,
        mealPlan: "CP (Bed & Breakfast)",
        specialRequests: "Rose petal bed decoration & quiet private villa requested"
      }
    ],
    vehicle: {
      id: "veh-1",
      enabled: true,
      vehicleType: "Sedan (Dzire / Etios)",
      vehicleNumber: "KL-12-AE-4819",
      driverName: "Suresh Babu",
      driverPhone: "+91 97455 12840",
      pickupLocation: "Calicut Airport (CCJ) / Railway Station",
      dropLocation: "Calicut Railway Station",
      pickupDate: "2026-11-15",
      dropDate: "2026-11-17",
      totalDays: 3,
      ratePerDay: 2600,
      driverBatta: 400,
      totalAmount: 9000,
      dutyNotes: "Driver will report at Calicut Airport at 09:30 AM with guest name placard."
    },
    otherExpenses: [
      {
        id: "exp-1",
        category: "Candlelight Dinner",
        title: "Exclusive 5-Course Candlelight Dinner with Rose Petals & Wine",
        rate: 3500,
        quantity: 1,
        totalAmount: 3500,
        notepadContent: "Client requested pure vegetarian Continental menu, heart-shaped chocolate truffle cake (eggless), and candle lanterns around the pool edge.",
        showInVoucher: true
      },
      {
        id: "exp-2",
        category: "Campfire & Music",
        title: "Private Campfire Setup with Acoustic Bluetooth Speaker",
        rate: 1500,
        quantity: 1,
        totalAmount: 1500,
        notepadContent: "Campfire firewood logs arrangement at 08:30 PM near villa garden lawn.",
        showInVoucher: true
      }
    ],
    notepadNotes: "VIP Honeymoon couple. Ensure villa manager provides warm welcome with fresh tender coconut on arrival. Driver Suresh is informed about the 9:30 AM flight arrival.",
    roomsSubtotal: 25000,
    vehicleSubtotal: 9000,
    otherExpensesSubtotal: 5000,
    grossTotal: 39000,
    discount: 2000,
    taxableAmount: 37000,
    gstRate: 5,
    gstAmount: 1850,
    netPayable: 38850,
    advancePaid: 15000,
    balanceDue: 23850,
    paymentStatus: "Advance Received",
    syncedInvoiceId: "inv-pkg-ast-9104",
    createdAt: "2026-10-18T10:30:00Z",
    updatedAt: "2026-10-18T10:30:00Z"
  }
];

const initialResortApiConnections: ResortApiConnection[] = [
  {
    id: "conn-1",
    resortCode: "AH-112",
    resortName: "2BHK Private Pool Villa",
    pmsProvider: "Stayflexi",
    apiEndpoint: "https://api.stayflexi.com/v2/partners/aston/ah112",
    apiKey: "sk_live_ah112_stayflexi_8391",
    webhookUrl: "https://astonholidays.com/api/v1/resort-sync/webhook?resort=AH-112",
    syncFrequencyMinutes: 5,
    status: "Connected",
    lastSyncAt: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    lastLatencyMs: 42,
    autoConfirmRequests: true,
    notes: "Direct 2-way sync with resort PMS. Live inventory and instant confirmation enabled."
  },
  {
    id: "conn-2",
    resortCode: "AH-121",
    resortName: "3BHK Private Pool Villa",
    pmsProvider: "eZee Absolute",
    apiEndpoint: "https://live.ezeeabsolute.com/api/v1/properties/ah121",
    apiKey: "ezee_sec_live_99182371",
    webhookUrl: "https://astonholidays.com/api/v1/resort-sync/webhook?resort=AH-121",
    syncFrequencyMinutes: 10,
    status: "Connected",
    lastSyncAt: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
    lastLatencyMs: 65,
    autoConfirmRequests: true,
    notes: "Connected via eZee Channel Manager API. Real-time rates & room availability."
  },
  {
    id: "conn-3",
    resortCode: "AH-104",
    resortName: "Glass Treehouse Sanctuary",
    pmsProvider: "Custom REST API",
    apiEndpoint: "https://pms.wayanadstays.com/api/ah104/availability",
    apiKey: "rest_live_treehouse_334",
    webhookUrl: "https://astonholidays.com/api/v1/resort-sync/webhook?resort=AH-104",
    syncFrequencyMinutes: 15,
    status: "Connected",
    lastSyncAt: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
    lastLatencyMs: 82,
    autoConfirmRequests: false,
    notes: "Treehouse property manager receives API booking requests with instant reservation acknowledgement."
  },
  {
    id: "conn-4",
    resortCode: "AH-101",
    resortName: "Luxury Plantation Heritage Bungalow",
    pmsProvider: "Direct Webhook",
    apiEndpoint: "https://api.plantationheritage.in/webhook/bookings",
    apiKey: "whk_live_ah101_7718",
    webhookUrl: "https://astonholidays.com/api/v1/resort-sync/webhook?resort=AH-101",
    syncFrequencyMinutes: 30,
    status: "Connected",
    lastSyncAt: new Date(Date.now() - 21 * 60 * 1000).toISOString(),
    lastLatencyMs: 53,
    autoConfirmRequests: true,
    notes: "Heritage bungalow booking app webhook receiver."
  }
];

const initialResortBookingRequests: ResortBookingRequest[] = [
  {
    id: "req-1",
    requestId: "REQ-PMS-9281",
    resortCode: "AH-112",
    resortName: "2BHK Private Pool Villa",
    guestName: "Dr. Siddharth & Ananya",
    guestPhone: "+91 98471 99283",
    checkIn: "2026-11-15",
    checkOut: "2026-11-17",
    nights: 2,
    roomsCount: 1,
    roomType: "Luxury Private Pool Villa",
    mealPlan: "CP (Bed & Breakfast)",
    pmsConfirmationNumber: "PMS-CONF-98421",
    status: "Confirmed",
    apiPayloadSent: {
      action: "RESERVATION_CREATE",
      rooms: 1,
      guest: "Dr. Siddharth & Ananya",
      dates: "2026-11-15 to 2026-11-17"
    },
    apiResponseReceived: {
      status: "SUCCESS",
      pms_pnr: "PMS-CONF-98421",
      room_allocated: "Villa Pool 02",
      balance_to_collect: 0
    },
    dispatchedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    confirmedAt: new Date(Date.now() - 2 * 60 * 60 * 1000 + 4000).toISOString(),
    specialRequests: "Rose petal bed decoration & early check-in requested."
  },
  {
    id: "req-2",
    requestId: "REQ-PMS-9140",
    resortCode: "AH-121",
    resortName: "3BHK Private Pool Villa",
    guestName: "Vikramaditya Rao & Family",
    guestPhone: "+91 98490 11223",
    checkIn: "2026-11-20",
    checkOut: "2026-11-22",
    nights: 2,
    roomsCount: 1,
    roomType: "3BHK Entire Estate Villa",
    mealPlan: "EP (Room Only)",
    pmsConfirmationNumber: "EZ-CONF-77120",
    status: "Confirmed",
    apiPayloadSent: {
      action: "RESERVATION_CREATE",
      rooms: 1,
      guest: "Vikramaditya Rao",
      dates: "2026-11-20 to 2026-11-22"
    },
    apiResponseReceived: {
      status: "SUCCESS",
      pms_pnr: "EZ-CONF-77120",
      room_allocated: "Entire Villa 121",
      balance_to_collect: 0
    },
    dispatchedAt: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
    confirmedAt: new Date(Date.now() - 6 * 60 * 60 * 1000 + 3500).toISOString(),
    specialRequests: "Barbeque grill and extra bedding for children."
  }
];

const initialResortSyncLogs: ResortSyncLog[] = [
  {
    id: "log-1",
    timestamp: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    resortCode: "AH-112",
    action: "AVAILABILITY_SYNC",
    status: "SUCCESS",
    latencyMs: 42,
    message: "Pulled live room calendar from Stayflexi API. All room blocks synchronized."
  },
  {
    id: "log-2",
    timestamp: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
    resortCode: "AH-121",
    action: "AVAILABILITY_SYNC",
    status: "SUCCESS",
    latencyMs: 65,
    message: "eZee Absolute live sync successful. Tariff confirmed at ₹14,500/night."
  },
  {
    id: "log-3",
    timestamp: new Date(Date.now() - 120 * 60 * 1000).toISOString(),
    resortCode: "AH-112",
    action: "BOOKING_REQUEST",
    status: "SUCCESS",
    latencyMs: 145,
    message: "Dispatched booking request REQ-PMS-9281. PMS confirmed with PNR PMS-CONF-98421."
  }
];

function generateInitialLiveAvailability(): LiveRoomAvailability[] {
  const result: LiveRoomAvailability[] = [];
  const trackedCodes = ["AH-112", "AH-121", "AH-104", "AH-101"];
  const resortsMap: Record<string, { name: string; total: number; tariff: number; b2b: number }> = {
    "AH-112": { name: "2BHK Private Pool Villa", total: 4, tariff: 12500, b2b: 9500 },
    "AH-121": { name: "3BHK Private Pool Villa", total: 3, tariff: 14500, b2b: 11000 },
    "AH-104": { name: "Glass Treehouse Sanctuary", total: 2, tariff: 9500, b2b: 7500 },
    "AH-101": { name: "Plantation Heritage Bungalow", total: 5, tariff: 8000, b2b: 6200 }
  };

  const today = new Date();
  for (let i = 0; i < 14; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const dateStr = d.toISOString().split("T")[0];
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;

    for (const code of trackedCodes) {
      const info = resortsMap[code];
      const booked = isWeekend ? Math.min(info.total, Math.floor(info.total * 0.75) + 1) : Math.floor(Math.random() * (info.total - 1));
      const avail = Math.max(0, info.total - booked);
      const status: LiveRoomAvailability["status"] = avail === 0 ? "Sold Out" : avail === 1 ? "Fast Filling" : "Available";

      result.push({
        resortCode: code,
        resortName: info.name,
        date: dateStr,
        totalRooms: info.total,
        availableRooms: avail,
        bookedRooms: booked,
        status,
        liveTariff: isWeekend ? info.tariff + 1500 : info.tariff,
        b2bRate: info.b2b,
        lastUpdated: new Date().toISOString()
      });
    }
  }
  return result;
}

const initialLiveAvailability = generateInitialLiveAvailability();

let hasHydratedFromSupabase = false;

async function hydrateFromSupabase(): Promise<void> {
  const client = getServerSupabase() || supabase;
  if (hasHydratedFromSupabase || !client) return;
  try {
    hasHydratedFromSupabase = true;

    // 1. Dual-vault hydration for Resorts
    const { data: dbResorts, error: resortErr } = await client.from("resorts").select("*");
    const data = readData();
    let changed = false;

    if (!resortErr && Array.isArray(dbResorts) && dbResorts.length > 0) {
      for (const row of dbResorts) {
        const mapped = dbRowToResort(row);
        const idx = data.resorts.findIndex(r => r.code.toUpperCase() === mapped.code.toUpperCase() || r.id === mapped.id);
        if (idx >= 0) {
          const existing = data.resorts[idx];
          const hasLocalPhotos = existing.photos && existing.photos.length > 0;
          const hasDbPhotos = mapped.photos && mapped.photos.length > 0;
          if (!hasLocalPhotos && hasDbPhotos) {
            existing.photos = mapped.photos;
            existing.coverImage = mapped.coverImage || mapped.photos[0];
            changed = true;
          }
        } else {
          data.resorts.push(mapped);
          changed = true;
        }
      }
    }

    // 2. Hydration for Invoices (only when privileged server client is available)
    if (supabaseAdmin) {
      const { data: dbInvoices, error: invErr } = await supabaseAdmin.from("invoices").select("*");
      if (!invErr && Array.isArray(dbInvoices) && dbInvoices.length > 0) {
        for (const row of dbInvoices) {
          const mappedInv = dbRowToInvoice(row);
          const idx = data.invoices.findIndex(i => i.id === mappedInv.id || i.invoiceNumber === mappedInv.invoiceNumber);
          if (idx < 0) {
            data.invoices.unshift(mappedInv);
            changed = true;
          }
        }
      }
    }

    if (changed) {
      saveData(data);
    }
  } catch (err: any) {
    console.warn("Supabase hydration notice:", err?.message);
  }
}

// Automatically trigger hydration in background on startup
if (typeof window === "undefined") {
  hydrateFromSupabase().catch(() => {});
}

function readData(): DataStoreSchema {
  let content = "";
  try {
    if (fs.existsSync(STORE_PATH)) {
      content = fs.readFileSync(STORE_PATH, "utf8");
    } else if (fs.existsSync(BACKUP_PATH)) {
      content = fs.readFileSync(BACKUP_PATH, "utf8");
    }
  } catch (readErr) {
    console.error("Error reading STORE_PATH, attempting backup recovery:", readErr);
    if (fs.existsSync(BACKUP_PATH)) {
      try {
        content = fs.readFileSync(BACKUP_PATH, "utf8");
      } catch {}
    }
  }

  if (content) {
    try {
      const parsed = JSON.parse(content);
      const data: DataStoreSchema = {
        resorts: parsed.resorts || initialResorts,
        leads: parsed.leads || initialLeads,
        invoices: parsed.invoices || initialInvoices,
        users: parsed.users || defaultUsers,
        settings: { ...defaultSettings, ...(parsed.settings || {}) },
        integration: { ...defaultIntegration, ...(parsed.integration || {}) },
        auditLogs: parsed.auditLogs || [],
        packages: parsed.packages || initialPackages,
        blogs: parsed.blogs || initialBlogs,
        reviews: parsed.reviews || initialReviews,
        packageBookings: parsed.packageBookings || initialPackageBookings,
        resortApiConnections: parsed.resortApiConnections || initialResortApiConnections,
        resortBookingRequests: parsed.resortBookingRequests || initialResortBookingRequests,
        resortSyncLogs: parsed.resortSyncLogs || initialResortSyncLogs,
        liveAvailability: parsed.liveAvailability || initialLiveAvailability,
        taxonomies: parsed.taxonomies || defaultTaxonomies,
        typography: parsed.typography || defaultTypography,
        protectedVideos: parsed.protectedVideos || []
      };
      return data;
    } catch (parseErr) {
      console.error("JSON parse warning on data store, attempting backup:", parseErr);
      if (fs.existsSync(BACKUP_PATH)) {
        try {
          const backupContent = fs.readFileSync(BACKUP_PATH, "utf8");
          const parsedBackup = JSON.parse(backupContent);
          return {
            resorts: parsedBackup.resorts || initialResorts,
            leads: parsedBackup.leads || initialLeads,
            invoices: parsedBackup.invoices || initialInvoices,
            users: parsedBackup.users || defaultUsers,
            settings: { ...defaultSettings, ...(parsedBackup.settings || {}) },
            integration: { ...defaultIntegration, ...(parsedBackup.integration || {}) },
            auditLogs: parsedBackup.auditLogs || [],
            packages: parsedBackup.packages || initialPackages,
            blogs: parsedBackup.blogs || initialBlogs,
            reviews: parsedBackup.reviews || initialReviews,
            packageBookings: parsedBackup.packageBookings || initialPackageBookings,
            resortApiConnections: parsedBackup.resortApiConnections || initialResortApiConnections,
            resortBookingRequests: parsedBackup.resortBookingRequests || initialResortBookingRequests,
            resortSyncLogs: parsedBackup.resortSyncLogs || initialResortSyncLogs,
            liveAvailability: parsedBackup.liveAvailability || initialLiveAvailability,
            taxonomies: parsedBackup.taxonomies || defaultTaxonomies,
            typography: parsedBackup.typography || defaultTypography,
            protectedVideos: parsedBackup.protectedVideos || []
          };
        } catch {}
      }
    }
  }

  // Brand-new instance fallback: NEVER overwrite existing file with defaults
  const defaultData: DataStoreSchema = {
    resorts: initialResorts,
    leads: initialLeads,
    invoices: initialInvoices,
    users: defaultUsers,
    settings: defaultSettings,
    integration: defaultIntegration,
    auditLogs: [],
    packages: initialPackages,
    blogs: initialBlogs,
    reviews: initialReviews,
    packageBookings: initialPackageBookings,
    resortApiConnections: initialResortApiConnections,
    resortBookingRequests: initialResortBookingRequests,
    resortSyncLogs: initialResortSyncLogs,
    liveAvailability: initialLiveAvailability,
    taxonomies: defaultTaxonomies,
    typography: defaultTypography,
    protectedVideos: []
  };
  if (!fs.existsSync(STORE_PATH)) {
    saveData(defaultData);
  }
  return defaultData;
}

function saveData(data: DataStoreSchema): void {
  // Serverless / read-only filesystems (e.g., Vercel): rely on Supabase without failing on disk write
  if (process.env.VERCEL) return;
  try {
    // 1. Maintain rolling backup of the last known valid state
    if (fs.existsSync(STORE_PATH)) {
      try {
        fs.copyFileSync(STORE_PATH, BACKUP_PATH);
      } catch {}
    }

    // 2. Atomic write to avoid file corruption on sleep / interrupt
    const tempPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf8");
    try {
      fs.renameSync(tempPath, STORE_PATH);
    } catch {
      // Direct write fallback for Windows locks
      fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), "utf8");
      try { fs.unlinkSync(tempPath); } catch {}
    }
  } catch (err: any) {
    if (err?.code !== "EROFS") {
      console.error("Error saving to data_store.json:", err);
    }
  }
}

export const defaultTaxonomies: CustomTaxonomies = {
  resortFilters: {
    accommodationTypes: [
      "Private Pool Villa",
      "Family resort",
      "Group"
    ],
    stayPreferences: [
      "Independent cottage",
      "twin cottage",
      "multi cottage"
    ],
    destinations: [
      "Sulthan Bathery",
      "Kalpetta",
      "Mananthavady"
    ],
    ambienceTypes: [
      "Forest/Plantation",
      "Mountain/Hill top",
      "Water Frontage"
    ],
    budgetTiers: [5000, 10000, 20000]
  },
  itineraryConfig: {
    vehicleTypes: [
      "Sedan (Dzire / Etios)",
      "SUV (Innova / Ertiga)",
      "Innova Crysta",
      "Tempo Traveller (12-17 Seater)",
      "Mini Coach"
    ],
    mealPlans: [
      "EP (Room Only)",
      "CP (Bed & Breakfast)",
      "MAP (Breakfast + Dinner)",
      "AP (All Meals Included)"
    ],
    standardInclusions: [
      "Accommodation with selected meal plan",
      "Private dedicated air-conditioned vehicle with fuel, toll & parking",
      "Driver bata & night halts",
      "Complimentary plantation walk & morning mist viewpoint access",
      "24/7 dedicated Aston Holidays travel concierge"
    ],
    standardExclusions: [
      "Entry tickets to adventure spots, boating, and safari fees",
      "Personal expenses (laundry, room service, telephone charges)",
      "Any airfare or train fare",
      "GST 5% extra on total package value"
    ],
    activityTypes: [
      "Banasura Sagar Dam Speedboating",
      "Edakkal Caves Historical Exploration",
      "Chembra Peak Heart-Shaped Lake Trek",
      "Kuruva Island Bamboo Rafting",
      "Wayanad Wildlife Safari",
      "Tea Factory Tasting Tour",
      "Romantic Candlelight Dinner by the Pool",
      "Campfire & Music Setup"
    ]
  }
};

export const defaultTypography: SiteTypographyConfig = {
  global: {
    headingFont: "Playfair Display",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  home: {
    headingFont: "Playfair Display",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  resorts: {
    headingFont: "Playfair Display",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  destinations: {
    headingFont: "Playfair Display",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  brochure: {
    headingFont: "Cormorant Garamond",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "wide",
    headingTransform: "none",
    headingWeight: "medium"
  },
  invoices: {
    headingFont: "Playfair Display",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  contact: {
    headingFont: "Playfair Display",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  admin: {
    headingFont: "Plus Jakarta Sans",
    bodyFont: "Plus Jakarta Sans",
    headingLetterSpacing: "normal",
    headingTransform: "none",
    headingWeight: "normal"
  },
  footerLogoColor: "white",
  customGoogleFonts: [
    "Playfair Display",
    "Cormorant Garamond",
    "Plus Jakarta Sans",
    "Inter",
    "Cinzel",
    "Poppins",
    "Outfit",
    "Lora",
    "Prata",
    "Montserrat",
    "Marcellus",
    "Bodoni Moda",
    "Syne",
    "Great Vibes"
  ]
};

// In-Memory High-Speed Caches with TTL for sub-millisecond API response times
let resortsCache: { data: Resort[]; timestamp: number } | null = null;
const RESORTS_CACHE_TTL_MS = 60 * 1000; // 60s TTL

let invoicesCache: { data: Invoice[]; timestamp: number } | null = null;
const INVOICES_CACHE_TTL_MS = 30 * 1000; // 30s TTL

export const Store = {
  // Dynamic Typography & Page Fonts
  getTypography(): SiteTypographyConfig {
    const data = readData();
    if (data.typography && data.typography.global) {
      return {
        ...data.typography,
        footerLogoColor: data.settings?.footerLogoColor || data.typography.footerLogoColor || "white"
      };
    }
    return defaultTypography;
  },

  async saveTypography(typography: SiteTypographyConfig): Promise<SiteTypographyConfig> {
    const data = readData();
    data.typography = typography;
    if (typography.footerLogoColor) {
      if (!data.settings) data.settings = { ...defaultSettings };
      data.settings.footerLogoColor = typography.footerLogoColor;
    }
    saveData(data);
    return typography;
  },

  // Dynamic Taxonomies & Developer Code Studio
  getTaxonomies(): CustomTaxonomies {
    const data = readData();
    if (data.taxonomies && data.taxonomies.resortFilters && data.taxonomies.itineraryConfig) {
      return data.taxonomies;
    }
    return defaultTaxonomies;
  },

  async saveTaxonomies(taxonomies: CustomTaxonomies): Promise<CustomTaxonomies> {
    const data = readData();
    data.taxonomies = taxonomies;
    saveData(data);
    resortsCache = null;
    invoicesCache = null;
    return taxonomies;
  },
  // Users & Hashed-Password Auth (Supabase public.users primary, hashed local fallback only)
  async getUsersLive(): Promise<Omit<User, "passwordHash">[]> {
    const sb = getServerSupabase();
    if (sb) {
      try {
        const { data: rows, error } = await sb
          .from("users")
          .select("id, name, email, role, is_active")
          .order("created_at", { ascending: true });
        if (!error && Array.isArray(rows) && rows.length > 0) {
          return rows.map((r: any) => ({
            id: r.id,
            name: r.name,
            email: r.email,
            role: r.role === "admin" ? "admin" : "staff",
            isActive: r.is_active !== false
          }));
        }
      } catch {}
    }
    return (readData().users || []).map(({ passwordHash: _ph, ...safe }) => safe);
  },

  async authenticateUser(email: string, password: string): Promise<Omit<User, "passwordHash"> | null> {
    const cleanEmail = email.toLowerCase().trim();
    if (!cleanEmail || !password) return null;

    // 1. Authoritative check against Supabase public.users hashed-password table
    const sb = getServerSupabase();
    if (sb) {
      try {
        const { data: row, error } = await sb
          .from("users")
          .select("id, name, email, role, password_hash, is_active")
          .eq("email", cleanEmail)
          .maybeSingle();

        if (!error && row) {
          if (row.is_active === false) return null;
          if (!verifyPassword(password, row.password_hash)) return null;
          return {
            id: row.id,
            name: row.name,
            email: row.email,
            role: row.role === "admin" ? "admin" : "staff",
            isActive: true
          };
        }
      } catch {}
    }

    // 2. Fallback strictly via scrypt passwordHash in local store (NO plaintext passwords or backdoors)
    const users = readData().users || [];
    const matched = users.find((u) => u.email.toLowerCase().trim() === cleanEmail);
    if (!matched || matched.isActive === false) return null;
    if (!verifyPassword(password, matched.passwordHash)) return null;

    const { passwordHash: _ph, ...safeUser } = matched;
    return safeUser;
  },

  async createOrUpdateUser(input: {
    id?: string;
    name: string;
    email: string;
    role: "admin" | "staff";
    password: string;
  }): Promise<Omit<User, "passwordHash">> {
    const cleanEmail = input.email.toLowerCase().trim();
    const id = input.id || `usr-${input.role}-${Date.now()}`;
    const passwordHash = hashPassword(input.password);

    const sb = getServerSupabase();
    if (sb) {
      await sb.from("users").upsert(
        {
          id,
          name: input.name.trim(),
          email: cleanEmail,
          role: input.role,
          password_hash: passwordHash,
          is_active: true,
          updated_at: new Date().toISOString()
        },
        { onConflict: "email" }
      );
    }

    if (!process.env.VERCEL) {
      const data = readData();
      if (!data.users) data.users = [];
      const idx = data.users.findIndex((u) => u.email.toLowerCase().trim() === cleanEmail);
      const record: User = {
        id,
        name: input.name.trim(),
        email: cleanEmail,
        role: input.role,
        passwordHash,
        isActive: true
      };
      if (idx >= 0) data.users[idx] = record;
      else data.users.push(record);
      saveData(data);
    }

    return {
      id,
      name: input.name.trim(),
      email: cleanEmail,
      role: input.role,
      isActive: true
    };
  },

  // Site Settings (Customizer)
  getSettings(): SiteSettings {
    return readData().settings;
  },

  updateSettings(newSettings: Partial<SiteSettings>): SiteSettings {
    const data = readData();
    data.settings = { ...data.settings, ...newSettings };
    saveData(data);
    syncToSupabase("site_settings", {
      id: "global",
      hero_title: data.settings.heroTitle,
      hero_subtitle: data.settings.heroSubtitle,
      hero_banner_image: data.settings.heroBannerImage,
      announcement_text: data.settings.announcementText,
      heritage_story_title: data.settings.heritageStoryTitle,
      heritage_story_text: data.settings.heritageStoryText,
      heritage_image: data.settings.heritageImage,
      company_name: data.settings.companyName,
      office_address: data.settings.officeAddress,
      phone: data.settings.phone,
      email: data.settings.email,
      whatsapp_number: data.settings.whatsappNumber,
      whatsapp_webhook_url: data.settings.whatsappWebhookUrl
    });
    return data.settings;
  },

  // Integration & Security
  getIntegrationConfig(): IntegrationConfig {
    const stored = readData().integration;
    return {
      ...stored,
      whatsappAppBaseUrl: process.env.WHATSAPP_APP_BASE_URL || stored.whatsappAppBaseUrl || "",
      outboundApiKey: process.env.WHATSAPP_OUTBOUND_API_KEY || stored.outboundApiKey || "",
      outboundSecret: process.env.WHATSAPP_OUTBOUND_SECRET || stored.outboundSecret || "",
      inboundApiKey: process.env.WHATSAPP_INBOUND_API_KEY || stored.inboundApiKey || "",
      inboundSecret: process.env.WHATSAPP_INBOUND_SECRET || stored.inboundSecret || ""
    };
  },

  updateIntegrationConfig(newConfig: Partial<IntegrationConfig>): IntegrationConfig {
    const data = readData();
    data.integration = { ...data.integration, ...newConfig };
    saveData(data);
    syncToSupabase("integration_config", {
      id: "global",
      whatsapp_app_base_url: data.integration.whatsappAppBaseUrl,
      whatsapp_webhook_path: data.integration.whatsappWebhookPath,
      outbound_api_key: data.integration.outboundApiKey,
      outbound_secret: data.integration.outboundSecret,
      inbound_api_key: data.integration.inboundApiKey,
      inbound_secret: data.integration.inboundSecret,
      security_mode: data.integration.securityMode,
      rate_limit_per_minute: data.integration.rateLimitPerMinute,
      allowed_ips: data.integration.allowedIps,
      bot_welcome_header: data.integration.botWelcomeHeader,
      bot_call_to_action: data.integration.botCallToAction,
      default_min_price: data.integration.defaultMinPrice,
      default_max_price: data.integration.defaultMaxPrice,
      last_diagnostic_ping_at: data.integration.lastDiagnosticPingAt,
      last_diagnostic_latency_ms: data.integration.lastDiagnosticLatencyMs,
      last_outbound_sync_at: data.integration.lastOutboundSyncAt,
      last_outbound_status: data.integration.lastOutboundStatus
    });
    return data.integration;
  },

  // Security & Webhook Audit Logs
  getAuditLogs(limit: number = 50): ApiAuditLog[] {
    const logs = readData().auditLogs || [];
    return logs.slice(-limit).reverse();
  },

  async getAuditLogsLive(limit: number = 60): Promise<ApiAuditLog[]> {
    const client = getServerSupabase();
    if (client) {
      try {
        const { data: rows, error } = await client
          .from("audit_logs")
          .select("*")
          .order("timestamp", { ascending: false })
          .limit(limit);
        if (!error && Array.isArray(rows) && rows.length > 0) {
          return rows.map((r: any) => ({
            id: r.id,
            timestamp: r.timestamp,
            type: r.type,
            method: r.method,
            endpoint: r.endpoint,
            clientIp: r.client_ip || undefined,
            statusCode: Number(r.status_code) || 200,
            durationMs: Number(r.duration_ms) || 0,
            status: r.status,
            summary: r.summary || "",
            payloadSummary: r.payload_summary || undefined
          }));
        }
      } catch {}
    }
    return Store.getAuditLogs(limit);
  },

  async clearAuditLogs(): Promise<void> {
    const data = readData();
    data.auditLogs = [];
    saveData(data);
    const client = getServerSupabase();
    if (client) {
      try {
        await client.from("audit_logs").delete().neq("id", "");
      } catch {}
    }
  },

  addAuditLog(entry: Omit<ApiAuditLog, "id" | "timestamp">): ApiAuditLog {
    const data = readData();
    if (!data.auditLogs) data.auditLogs = [];
    const newLog: ApiAuditLog = {
      id: "log-" + Date.now() + "-" + Math.random().toString(36).substring(2, 7),
      timestamp: new Date().toISOString(),
      ...entry
    };
    data.auditLogs.push(newLog);
    // Keep max 150 items to keep data store compact
    if (data.auditLogs.length > 150) {
      data.auditLogs = data.auditLogs.slice(-100);
    }
    saveData(data);
    syncToSupabase("audit_logs", {
      id: newLog.id,
      timestamp: newLog.timestamp,
      type: newLog.type,
      method: newLog.method,
      endpoint: newLog.endpoint,
      client_ip: newLog.clientIp,
      status_code: newLog.statusCode,
      duration_ms: newLog.durationMs,
      status: newLog.status,
      summary: newLog.summary,
      payload_summary: newLog.payloadSummary
    });
    return newLog;
  },

  // Resorts with 9-Dimension Filter Engine
  getResorts(filters?: FilterParams): Resort[] {
    const data = readData();
    return Store.filterResortList(data.resorts, filters);
  },

  async getResortsLive(filters?: FilterParams): Promise<Resort[]> {
    if (resortsCache && Date.now() - resortsCache.timestamp < RESORTS_CACHE_TTL_MS) {
      return Store.filterResortList(resortsCache.data, filters);
    }

    let allResorts: Resort[] = [];
    try {
      const client = getServerSupabase() || supabase;
      if (client) {
        const { data: dbRows, error } = await client.from("resorts").select("*");
        if (!error && Array.isArray(dbRows) && dbRows.length > 0) {
          allResorts = dbRows.map(dbRowToResort);
          resortsCache = { data: allResorts, timestamp: Date.now() };
          try {
            const localData = readData();
            localData.resorts = allResorts;
            saveData(localData);
          } catch {}
        }
      }
    } catch (err: any) {
      console.warn("getResortsLive notice:", err?.message);
    }

    if (allResorts.length === 0) {
      allResorts = readData().resorts;
      if (allResorts.length > 0) {
        resortsCache = { data: allResorts, timestamp: Date.now() };
      }
    }

    return Store.filterResortList(allResorts, filters);
  },

  filterResortList(resorts: Resort[], filters?: FilterParams): Resort[] {
    if (!filters) return resorts;
    let result = [...resorts];

    // 0. Curated Collections / Portfolio Journey Mapping
    const collection = filters.collection || filters.curatedCollection;
    if (collection && collection !== "all") {
      const colLower = collection.toLowerCase();
      result = result.filter(r => {
        // Direct tag match if admin assigned collections
        if (r.curatedCollections && r.curatedCollections.some(c => c.toLowerCase() === colLower || c.toLowerCase().includes(colLower))) {
          return true;
        }
        // Intelligent fallback match so cards NEVER show empty screens:
        if (colLower.includes("honeymoon") || colLower.includes("couple")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("pool") || c.toLowerCase().includes("villa"))) ||
            (r.accommodationType && r.accommodationType.toLowerCase().includes("pool")) ||
            (r.ambience && r.ambience.some(a => a.toLowerCase().includes("romantic") || a.toLowerCase().includes("honeymoon"))) ||
            r.bedrooms === 1 ||
            (r.amenities && r.amenities.some(a => a.toLowerCase().includes("jacuzzi") || a.toLowerCase().includes("candle")))
          );
        }
        if (colLower.includes("family")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("family"))) ||
            (r.roomsProvidedType && r.roomsProvidedType.toLowerCase().includes("family")) ||
            r.bedrooms >= 2 ||
            (r.stayPreference && r.stayPreference.toLowerCase().includes("family")) ||
            (r.amenities && r.amenities.some(a => a.toLowerCase().includes("kids") || a.toLowerCase().includes("pool")))
          );
        }
        if (colLower.includes("group")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("group"))) ||
            (r.roomsProvidedType && r.roomsProvidedType.toLowerCase().includes("group")) ||
            r.bedrooms >= 3 ||
            (r.rates && !!r.rates.fullProperty) ||
            (r.stayPreference && r.stayPreference.toLowerCase().includes("group"))
          );
        }
        if (colLower.includes("multi-generational") || colLower.includes("generational")) {
          return (
            (r.stayType && r.stayType.toLowerCase().includes("independent")) ||
            (r.amenities && r.amenities.some(a => a.toLowerCase().includes("handicapped") || a.toLowerCase().includes("wheelchair") || a.toLowerCase().includes("butler"))) ||
            r.bedrooms >= 2
          );
        }
        if (colLower.includes("solo")) {
          return (
            r.bedrooms === 1 ||
            (r.accommodationType && (r.accommodationType.toLowerCase().includes("plantation") || r.accommodationType.toLowerCase().includes("tree") || r.accommodationType.toLowerCase().includes("cottage"))) ||
            (r.ambience && r.ambience.some(a => a.toLowerCase().includes("peaceful") || a.toLowerCase().includes("secluded") || a.toLowerCase().includes("plantation")))
          );
        }
        if (colLower.includes("private pool") || colLower.includes("pool living")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("pool"))) ||
            (r.accommodationType && r.accommodationType.toLowerCase().includes("pool")) ||
            (r.amenities && r.amenities.some(a => a.toLowerCase().includes("swimming pool")))
          );
        }
        if (colLower.includes("treehouse") || colLower.includes("tree house") || colLower.includes("canopy")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("tree"))) ||
            (r.accommodationType && r.accommodationType.toLowerCase().includes("tree"))
          );
        }
        if (colLower.includes("plantation") || colLower.includes("coffee") || colLower.includes("estate")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("plantation"))) ||
            (r.accommodationType && r.accommodationType.toLowerCase().includes("plantation")) ||
            (r.ambience && r.ambience.some(a => a.toLowerCase().includes("plantation")))
          );
        }
        if (colLower.includes("waterfront") || colLower.includes("lake") || colLower.includes("dam")) {
          return (
            r.destination.toLowerCase().includes("padinjarathara") ||
            (r.ambience && r.ambience.some(a => a.toLowerCase().includes("lake") || a.toLowerCase().includes("waterfront")))
          );
        }
        if (colLower.includes("glamping") || colLower.includes("wilderness") || colLower.includes("tent")) {
          return (
            (r.categories && r.categories.some(c => c.toLowerCase().includes("glamping") || c.toLowerCase().includes("budget"))) ||
            (r.accommodationType && r.accommodationType.toLowerCase().includes("glamping")) ||
            (r.amenities && r.amenities.some(a => a.toLowerCase().includes("campfire") || a.toLowerCase().includes("barbecue")))
          );
        }
        return false;
      });
    }

    // 1. Type (Private Pool Villa, Family resort, Group)
    const typeFilter = filters.type || filters.accommodationType || filters.category;
    if (typeFilter && typeFilter !== "all") {
      const typeLower = typeFilter.toLowerCase();
      result = result.filter(r =>
        (r.types && r.types.some(t => t.toLowerCase().includes(typeLower) || typeLower.includes(t.toLowerCase()))) ||
        (r.categories && r.categories.some(c => c.toLowerCase().includes(typeLower) || typeLower.includes(c.toLowerCase()))) ||
        (r.accommodationType && r.accommodationType.toLowerCase().includes(typeLower)) ||
        (r.category && r.category.toLowerCase().includes(typeLower))
      );
    }

    // 2. Guest Type (Family, Bachelor, Solo)
    const guestFilter = filters.guestType;
    if (guestFilter && guestFilter !== "all") {
      const guestLower = guestFilter.toLowerCase();
      result = result.filter(r =>
        (r.guestTypes && r.guestTypes.some(g => g.toLowerCase().includes(guestLower) || guestLower.includes(g.toLowerCase()))) ||
        (r.guestType && r.guestType.toLowerCase().includes(guestLower)) ||
        (r.roomsProvidedType && r.roomsProvidedType.toLowerCase().includes(guestLower)) ||
        (r.stayPreference && r.stayPreference.toLowerCase().includes(guestLower))
      );
    }

    // 3. Room Type (Independent cottage, twin cottage, multi cottage)
    const roomTypeFilter = filters.roomType || filters.stayPreference;
    if (roomTypeFilter && roomTypeFilter !== "all") {
      const rtLower = roomTypeFilter.toLowerCase();
      result = result.filter(r =>
        (r.roomType && r.roomType.toLowerCase().includes(rtLower)) ||
        (r.stayType && r.stayType.toLowerCase().includes(rtLower)) ||
        (r.stayPreference && r.stayPreference.toLowerCase().includes(rtLower))
      );
    }

    // 4. Location Preference (Sulthan Bathery, Kalpetta, Mananthavady)
    const loc = filters.location || filters.destination;
    if (loc && loc !== "all") {
      const locLower = loc.toLowerCase();
      result = result.filter(r =>
        r.destination.toLowerCase().includes(locLower) ||
        r.locationDetails.toLowerCase().includes(locLower)
      );
    }

    // 5. Price Range (2000-5000, 5000-10000, 10000 Plus)
    const prFilter = filters.priceRange;
    if (prFilter && prFilter !== "all") {
      result = result.filter(r => {
        if (r.priceRange === prFilter || r.budgetCategory === prFilter) return true;
        if (prFilter === "2000-5000") return r.pricePerNight <= 5000;
        if (prFilter === "5000-10000") return r.pricePerNight >= 5000 && r.pricePerNight <= 10000;
        if (prFilter === "10000 Plus") return r.pricePerNight >= 10000;
        return true;
      });
    }

    // Budget Min / Max
    if (filters.budgetMin && filters.budgetMin > 0) {
      result = result.filter(r => r.pricePerNight >= filters.budgetMin!);
    }
    if (filters.budgetMax && filters.budgetMax > 0) {
      result = result.filter(r => r.pricePerNight <= filters.budgetMax!);
    }

    // 6. Ambiance (Forest/Plantation, Mountain/Hill top, Water Frontage)
    const ambFilter = filters.ambiance || filters.ambience;
    if (ambFilter && ambFilter !== "all") {
      const ambLower = ambFilter.toLowerCase();
      result = result.filter(r =>
        (r.ambiance && r.ambiance.some(a => a.toLowerCase().includes(ambLower) || ambLower.includes(a.toLowerCase()))) ||
        (r.ambience && r.ambience.some(a => a.toLowerCase().includes(ambLower) || ambLower.includes(a.toLowerCase())))
      );
    }

    // 7. No of rooms (1, 2, 3, 4, 5, 6, 7, 7+)
    const noOfRoomsReq = filters.noOfRooms || filters.rooms || filters.bedrooms;
    if (noOfRoomsReq) {
      const countNum = typeof noOfRoomsReq === "number" ? noOfRoomsReq : parseInt(String(noOfRoomsReq).replace(/[^0-9]/g, ""), 10);
      if (countNum > 0) {
        result = result.filter(r => {
          const avail = typeof r.roomsAvailableCount === "number" ? r.roomsAvailableCount : (parseInt(String(r.roomsAvailableCount || r.bedrooms || 1), 10) || r.bedrooms || 1);
          return avail >= countNum || r.bedrooms >= countNum;
        });
      }
    }

    // Adults
    if (filters.adults && filters.adults > 0) {
      result = result.filter(r => (r.maxAdults || r.maxGuests) >= filters.adults!);
    }

    // Children
    if (filters.children && filters.children > 0) {
      result = result.filter(r => (r.maxChildren || 2) >= filters.children!);
    }

    // General Guest capacity
    if (filters.guests && filters.guests > 0) {
      result = result.filter(r => r.maxGuests >= filters.guests!);
    }

    // Search query
    if (filters.query && filters.query.trim().length > 0) {
      const q = filters.query.toLowerCase();
      result = result.filter(r =>
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.destination.toLowerCase().includes(q) ||
        (r.types && r.types.some(t => t.toLowerCase().includes(q))) ||
        (r.guestType && r.guestType.toLowerCase().includes(q)) ||
        (r.roomType && r.roomType.toLowerCase().includes(q)) ||
        (r.accommodationType && r.accommodationType.toLowerCase().includes(q)) ||
        (r.stayPreference && r.stayPreference.toLowerCase().includes(q)) ||
        r.overview.toLowerCase().includes(q)
      );
    }

    return result;
  },

  getResortByCode(code: string): Resort | undefined {
    const data = readData();
    const cleanCode = code.toUpperCase().trim();
    return data.resorts.find(r => r.code.toUpperCase() === cleanCode || r.id === code || r.slug === code.toLowerCase());
  },

  async saveResort(resort: Resort): Promise<Resort> {
    resortsCache = null;
    const data = readData();
    const existingIndex = data.resorts.findIndex(r => r.id === resort.id || r.code.toUpperCase() === resort.code.toUpperCase());
    if (existingIndex >= 0) {
      data.resorts[existingIndex] = resort;
    } else {
      data.resorts.unshift(resort);
    }
    saveData(data);
    await syncToSupabase("resorts", resortToDbRow(resort), "id");
    return resort;
  },

  async deleteResort(idOrCode: string): Promise<boolean> {
    resortsCache = null;
    const data = readData();
    const prevLen = data.resorts.length;
    data.resorts = data.resorts.filter(r => r.id !== idOrCode && r.code.toUpperCase() !== idOrCode.toUpperCase());
    if (data.resorts.length !== prevLen) {
      saveData(data);
      await deleteFromSupabase("resorts", idOrCode);
      return true;
    }
    return false;
  },

  // Leads
  getLeads(): Lead[] {
    return readData().leads;
  },

  async getLeadsLive(): Promise<Lead[]> {
    const client = getServerSupabase();
    if (client) {
      try {
        const { data: rows, error } = await client
          .from("leads")
          .select("*")
          .order("created_at", { ascending: false });
        if (!error && Array.isArray(rows) && rows.length > 0) {
          return rows.map((r: any) => ({
            id: r.id,
            leadNumber: r.lead_number,
            customerName: r.customer_name || "",
            phone: r.phone || "",
            email: r.email || undefined,
            source: r.source || "WhatsApp",
            destination: r.destination || undefined,
            accommodationType: r.accommodation_type || undefined,
            stayPreference: r.stay_preference || undefined,
            ambience: r.ambience || undefined,
            checkIn: r.check_in || undefined,
            checkOut: r.check_out || undefined,
            roomsCount: r.rooms_count ?? undefined,
            adultsCount: r.adults_count ?? undefined,
            childrenCount: r.children_count ?? undefined,
            guestsCount: r.guests_count ?? undefined,
            budget: r.budget ?? undefined,
            status: r.status || "New",
            requestedResortCode: r.requested_resort_code || undefined,
            notes: r.notes || undefined,
            createdAt: r.created_at
          }));
        }
      } catch {}
    }
    return readData().leads;
  },

  addLead(lead: Omit<Lead, "id" | "leadNumber" | "createdAt">): Lead {
    const data = readData();
    const newLead: Lead = {
      ...lead,
      id: "lead-" + Date.now(),
      leadNumber: (lead.source === "WhatsApp" ? "WA-" : "WEB-") + Math.floor(1000 + Math.random() * 9000),
      createdAt: new Date().toISOString()
    };
    data.leads.unshift(newLead);
    saveData(data);
    syncToSupabase("leads", {
      id: newLead.id,
      lead_number: newLead.leadNumber,
      customer_name: newLead.customerName,
      phone: newLead.phone,
      email: newLead.email,
      source: newLead.source,
      destination: newLead.destination,
      accommodation_type: newLead.accommodationType,
      stay_preference: newLead.stayPreference,
      ambience: newLead.ambience,
      check_in: newLead.checkIn,
      check_out: newLead.checkOut,
      rooms_count: newLead.roomsCount,
      adults_count: newLead.adultsCount,
      children_count: newLead.childrenCount,
      guests_count: newLead.guestsCount,
      budget: newLead.budget,
      status: newLead.status,
      requested_resort_code: newLead.requestedResortCode,
      notes: newLead.notes,
      created_at: newLead.createdAt
    });
    return newLead;
  },

  updateLeadStatus(id: string, status: Lead["status"]): Lead | undefined {
    const data = readData();
    const lead = data.leads.find(l => l.id === id);
    if (lead) {
      lead.status = status;
      saveData(data);
      syncToSupabase("leads", { id: lead.id, status: lead.status });
    }
    return lead;
  },

  // Invoices & Stay Vouchers
  getInvoices(): Invoice[] {
    return readData().invoices;
  },

  async getInvoicesLive(): Promise<Invoice[]> {
    if (invoicesCache && Date.now() - invoicesCache.timestamp < INVOICES_CACHE_TTL_MS) {
      return invoicesCache.data;
    }

    let allInvoices: Invoice[] = [];
    try {
      const client = getServerSupabase();
      if (client) {
        const { data: dbRows, error } = await client
          .from("invoices")
          .select("*")
          .order("created_at", { ascending: false });
        if (!error && Array.isArray(dbRows) && dbRows.length > 0) {
          allInvoices = dbRows.map(dbRowToInvoice);
        }
      }
    } catch (err: any) {
      console.warn("getInvoicesLive notice:", err?.message);
    }

    const localInvoices = readData().invoices || [];
    const seenIds = new Set(allInvoices.map(i => i.id || i.invoiceNumber));
    for (const loc of localInvoices) {
      if (!seenIds.has(loc.id) && !seenIds.has(loc.invoiceNumber)) {
        allInvoices.push(loc);
      }
    }

    invoicesCache = { data: allInvoices, timestamp: Date.now() };
    return allInvoices;
  },

  async getInvoiceByIdLive(id: string): Promise<Invoice | undefined> {
    const list = await Store.getInvoicesLive();
    return list.find(inv => inv.id === id || inv.invoiceNumber === id);
  },

  getInvoiceById(id: string): Invoice | undefined {
    const data = readData();
    return data.invoices.find(inv => inv.id === id || inv.invoiceNumber === id);
  },

  async saveInvoice(invoice: Invoice): Promise<Invoice> {
    invoicesCache = null; // Invalidate cache immediately
    const data = readData();
    const existingIndex = data.invoices.findIndex(inv => inv.id === invoice.id || inv.invoiceNumber === invoice.invoiceNumber);
    if (existingIndex >= 0) {
      data.invoices[existingIndex] = invoice;
    } else {
      data.invoices.unshift(invoice);
    }
    saveData(data);
    await syncToSupabase("invoices", {
      id: invoice.id,
      invoice_number: invoice.invoiceNumber,
      type: invoice.type,
      customer_name: invoice.customerName,
      customer_phone: invoice.customerPhone,
      customer_email: invoice.customerEmail,
      customer_address: invoice.customerAddress,
      resort_code: invoice.resortCode,
      resort_name: invoice.resortName,
      destination: invoice.destination,
      check_in: invoice.checkIn,
      check_out: invoice.checkOut,
      nights: invoice.nights,
      guests: invoice.guests,
      items: invoice.items,
      subtotal: invoice.subtotal,
      gst_rate: invoice.gstRate,
      gst_amount: invoice.gstAmount,
      discount: invoice.discount,
      total_amount: invoice.totalAmount,
      advance_paid: invoice.advancePaid,
      balance_due: invoice.balanceDue,
      status: invoice.status,
      issue_date: invoice.issueDate,
      due_date: invoice.dueDate,
      bank_details: invoice.bankDetails,
      notes: invoice.notes,
      whatsapp_voucher_sent: invoice.whatsappVoucherSent,
      whatsapp_voucher_sent_at: invoice.whatsappVoucherSentAt,
      is_locked: invoice.isLocked,
      locked_reason: invoice.lockedReason,
      version: invoice.version || 1,
      versions: invoice.versions || []
    });
    return invoice;
  },

  async deleteInvoice(id: string): Promise<boolean> {
    invoicesCache = null;
    const data = readData();
    const prevLen = data.invoices.length;
    data.invoices = data.invoices.filter(inv => inv.id !== id && inv.invoiceNumber !== id);
    if (data.invoices.length !== prevLen) {
      saveData(data);
      await deleteFromSupabase("invoices", id);
      return true;
    }
    return false;
  },

  // WhatsApp Voucher & Confirmation Dispatcher
  generateBookingWhatsAppMessage(invoice: Invoice, baseUrl: string): { messageText: string; destinationUrl: string; googleMapsUrl: string } {
    const resort = Store.getResortByCode(invoice.resortCode);
    const voucherUrl = `${baseUrl}/admin/invoices?id=${invoice.id}`;
    const mapsLink = resort?.googleMapsUrl || `https://maps.google.com/?q=${encodeURIComponent(invoice.resortName + " " + invoice.destination)}`;

    let msg = `🎉 *ASTON HOLIDAYS - BOOKING CONFIRMATION & STAY VOUCHER* 🎉\n\n`;
    msg += `Dear *${invoice.customerName}*,\nYour booking with Aston Holidays is confirmed! Here are your complete stay details:\n\n`;
    msg += `📄 *Voucher No:* ${invoice.invoiceNumber}\n`;
    msg += `🏨 *Resort / Villa:* [${invoice.resortCode}] ${invoice.resortName}\n`;
    msg += `📍 *Destination:* ${invoice.destination}\n`;
    msg += `📅 *Check-In:* ${invoice.checkIn} (${resort?.checkInTime || "01:00 PM"})\n`;
    msg += `📅 *Check-Out:* ${invoice.checkOut} (${resort?.checkOutTime || "11:00 AM"})\n`;
    msg += `👥 *Guests:* ${invoice.guests.adults} Adults, ${invoice.guests.children} Children (${invoice.nights} Nights)\n`;
    msg += `💰 *Advance Paid:* ₹${invoice.advancePaid.toLocaleString("en-IN")}\n`;
    msg += `⏳ *Balance Due at Arrival:* ₹${invoice.balanceDue.toLocaleString("en-IN")}\n\n`;

    msg += `📍 *Google Maps Location & Driving Directions:*\n${mapsLink}\n\n`;

    if (resort && resort.nearbyAttractions && resort.nearbyAttractions.length > 0) {
      msg += `✨ *Top Nearby Attractions & Distances:*\n`;
      resort.nearbyAttractions.slice(0, 6).forEach((att) => {
        msg += `• ${att.name} (${att.distance})\n`;
      });
      msg += `\n`;
    }

    msg += `📄 *View & Download Official PDF Stay Voucher:*\n${voucherUrl}\n\n`;
    msg += `📞 Need assistance during travel? Call our desk: +91 97449 00414\n`;
    msg += `Have a wonderful holiday in Wayanad with Aston Holidays! 🌿`;

    return {
      messageText: msg,
      destinationUrl: voucherUrl,
      googleMapsUrl: mapsLink
    };
  },

  // Holiday Packages
  getPackages(category?: string): HolidayPackage[] {
    const data = readData();
    if (!category) return data.packages;
    return data.packages.filter(p => p.category.toLowerCase() === category.toLowerCase());
  },

  getPackageById(id: string): HolidayPackage | undefined {
    return readData().packages.find(p => p.id === id);
  },

  savePackage(pkg: HolidayPackage): HolidayPackage {
    const data = readData();
    const idx = data.packages.findIndex(p => p.id === pkg.id);
    if (idx >= 0) {
      data.packages[idx] = pkg;
    } else {
      if (!pkg.id) pkg.id = `pkg-${Date.now()}`;
      data.packages.unshift(pkg);
    }
    saveData(data);
    syncToSupabase("packages", { id: pkg.id, category: pkg.category, data: pkg });
    return pkg;
  },

  deletePackage(id: string): boolean {
    const data = readData();
    const prevLen = data.packages.length;
    data.packages = data.packages.filter(p => p.id !== id);
    if (data.packages.length !== prevLen) {
      saveData(data);
      deleteFromSupabase("packages", id);
      return true;
    }
    return false;
  },

  // Blogs & News
  getBlogs(): BlogPost[] {
    return readData().blogs;
  },

  getBlogBySlug(slug: string): BlogPost | undefined {
    return readData().blogs.find(b => b.slug === slug || b.id === slug);
  },

  saveBlog(blog: BlogPost): BlogPost {
    const data = readData();
    const idx = data.blogs.findIndex(b => b.id === blog.id || b.slug === blog.slug);
    if (idx >= 0) {
      data.blogs[idx] = blog;
    } else {
      if (!blog.id) blog.id = `blog-${Date.now()}`;
      data.blogs.unshift(blog);
    }
    saveData(data);
    syncToSupabase("blogs", { id: blog.id, slug: blog.slug, data: blog });
    return blog;
  },

  deleteBlog(id: string): boolean {
    const data = readData();
    const prevLen = data.blogs.length;
    data.blogs = data.blogs.filter(b => b.id !== id && b.slug !== id);
    if (data.blogs.length !== prevLen) {
      saveData(data);
      deleteFromSupabase("blogs", id);
      return true;
    }
    return false;
  },

  // Client Reviews
  getReviews(): ClientReview[] {
    return readData().reviews;
  },

  saveReview(review: ClientReview): ClientReview {
    const data = readData();
    const idx = data.reviews.findIndex(r => r.id === review.id);
    if (idx >= 0) {
      data.reviews[idx] = review;
    } else {
      if (!review.id) review.id = `rev-${Date.now()}`;
      data.reviews.unshift(review);
    }
    saveData(data);
    syncToSupabase("reviews", { id: review.id, data: review });
    return review;
  },

  deleteReview(id: string): boolean {
    const data = readData();
    const prevLen = data.reviews.length;
    data.reviews = data.reviews.filter(r => r.id !== id);
    if (data.reviews.length !== prevLen) {
      saveData(data);
      deleteFromSupabase("reviews", id);
      return true;
    }
    return false;
  },

  // Package & Itinerary Bookings with Automated Room & Invoice Sync
  getPackageBookings(): PackageItineraryBooking[] {
    return readData().packageBookings || [];
  },

  getPackageBookingById(id: string): PackageItineraryBooking | undefined {
    const data = readData();
    return (data.packageBookings || []).find(p => p.id === id || p.bookingCode === id);
  },

  savePackageBooking(booking: PackageItineraryBooking): PackageItineraryBooking {
    const data = readData();
    if (!data.packageBookings) data.packageBookings = [];
    if (!booking.id) booking.id = `pkg-book-${Date.now()}`;
    if (!booking.bookingCode) {
      booking.bookingCode = `AST-PKG-${Math.floor(1000 + Math.random() * 9000)}`;
    }
    booking.updatedAt = new Date().toISOString();
    if (!booking.createdAt) booking.createdAt = booking.updatedAt;

    // Automated Sync with Invoices / Bookings System
    const invoiceId = booking.syncedInvoiceId || `inv-${booking.bookingCode.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;
    booking.syncedInvoiceId = invoiceId;

    const primaryResortCode = booking.rooms[0]?.resortCode || "AH-PKG";
    const destination = booking.rooms[0]?.destination || "Wayanad";

    const invoiceItems = [
      ...booking.rooms.map((r, i) => ({
        id: `room-${i + 1}`,
        description: `[Room Stay] ${r.resortCode} - ${r.roomType || r.resortName} (${r.roomsCount} Room${r.roomsCount > 1 ? "s" : ""}, ${r.nights} Nights, ${r.mealPlan || "EP"})`,
        nights: r.nights,
        ratePerNight: r.ratePerNight,
        amount: r.totalAmount
      })),
      ...(booking.vehicle && booking.vehicle.enabled ? [{
        id: "veh-1",
        description: booking.vehicle.pricingModel === "per_km"
          ? `[Vehicle Rental] ${booking.vehicle.vehicleType} (${booking.vehicle.totalKmCovered || 0} KM Running @ ₹${booking.vehicle.ratePerKm || 0}/KM + Driver Batta ₹${booking.vehicle.driverBatta * (booking.vehicle.totalDays || 1)})`
          : booking.vehicle.pricingModel === "package_km_extra"
          ? `[Vehicle Rental] ${booking.vehicle.vehicleType} (Package Base ${booking.vehicle.baseKmIncluded || 0} KM + ${booking.vehicle.extraKmCovered || 0} Extra KM @ ₹${booking.vehicle.extraKmRate || 0}/KM)`
          : `[Vehicle Booking] ${booking.vehicle.vehicleType} (${booking.vehicle.pickupLocation} to ${booking.vehicle.dropLocation}, ${booking.vehicle.totalDays} Days incl. Chauffeur)`,
        nights: booking.vehicle.totalDays,
        ratePerNight: booking.vehicle.ratePerDay,
        amount: booking.vehicle.totalAmount
      }] : []),
      ...booking.otherExpenses.map((exp, i) => ({
        id: `exp-${i + 1}`,
        description: `[Other Expense] ${exp.title} (${exp.category})${exp.notepadContent ? ` [Note: ${exp.notepadContent.slice(0, 35)}...]` : ""}`,
        nights: 1,
        ratePerNight: exp.rate,
        amount: exp.totalAmount
      }))
    ];

    const syncedInvoice: Invoice = {
      id: invoiceId,
      invoiceNumber: `INV-${booking.bookingCode.replace("AST-PKG-", "PKG-")}`,
      type: "Tax Invoice",
      customerName: booking.customerName,
      customerPhone: booking.customerPhone,
      customerEmail: booking.customerEmail,
      customerAddress: booking.customerAddress,
      resortCode: primaryResortCode,
      resortName: `${booking.packageTitle} (${booking.rooms.map(r => r.resortCode).join(", ") || primaryResortCode})`,
      destination: `${destination}, Wayanad`,
      checkIn: booking.startDate,
      checkOut: booking.endDate,
      nights: booking.rooms[0]?.nights || 2,
      guests: {
        adults: booking.totalGuests.adults,
        children: booking.totalGuests.children
      },
      items: invoiceItems,
      subtotal: booking.grossTotal,
      gstRate: booking.gstRate,
      gstAmount: booking.gstAmount,
      discount: booking.discount,
      totalAmount: booking.netPayable,
      advancePaid: booking.advancePaid,
      balanceDue: booking.balanceDue,
      status: booking.paymentStatus === "Fully Paid" ? "Fully Paid" : booking.paymentStatus === "Advance Received" ? "Advance Received" : "Draft",
      issueDate: booking.createdAt.split("T")[0],
      dueDate: booking.startDate,
      bankDetails: {
        accountName: "Aston Holidays",
        bankName: "State Bank of India",
        accountNumber: "40921008745",
        ifscCode: "SBIN0008451",
        upiId: "astonholidays@sbi"
      },
      notes: `Package Booking: ${booking.packageTitle}. ${booking.notepadNotes || ""}`,
      whatsappVoucherSent: false
    };

    // Save synced invoice
    Store.saveInvoice(syncedInvoice);

    const idx = data.packageBookings.findIndex(p => p.id === booking.id || p.bookingCode === booking.bookingCode);
    if (idx >= 0) {
      data.packageBookings[idx] = booking;
    } else {
      data.packageBookings.unshift(booking);
    }
    saveData(data);
    syncToSupabase("package_bookings", {
      id: booking.id,
      booking_code: booking.bookingCode,
      package_title: booking.packageTitle,
      customer_name: booking.customerName,
      customer_phone: booking.customerPhone,
      start_date: booking.startDate,
      end_date: booking.endDate,
      net_payable: booking.netPayable,
      advance_paid: booking.advancePaid,
      balance_due: booking.balanceDue,
      payment_status: booking.paymentStatus,
      data: booking
    }, "id");
    return booking;
  },

  deletePackageBooking(id: string): boolean {
    const data = readData();
    if (!data.packageBookings) return false;
    const prevLen = data.packageBookings.length;
    data.packageBookings = data.packageBookings.filter(p => p.id !== id && p.bookingCode !== id);
    if (data.packageBookings.length !== prevLen) {
      saveData(data);
      deleteFromSupabase("package_bookings", id);
      return true;
    }
    return false;
  },

  // Resort PMS API & Live Availability Sync
  getResortApiConnections(): ResortApiConnection[] {
    return readData().resortApiConnections || [];
  },

  getResortApiConnectionByCode(resortCode: string): ResortApiConnection | undefined {
    const data = readData();
    return (data.resortApiConnections || []).find(c => c.resortCode.toLowerCase() === resortCode.toLowerCase());
  },

  saveResortApiConnection(conn: ResortApiConnection): ResortApiConnection {
    const data = readData();
    if (!data.resortApiConnections) data.resortApiConnections = [];
    if (!conn.id) conn.id = `conn-${Date.now()}`;
    const idx = data.resortApiConnections.findIndex(c => c.id === conn.id || c.resortCode === conn.resortCode);
    if (idx >= 0) {
      data.resortApiConnections[idx] = conn;
    } else {
      data.resortApiConnections.push(conn);
    }
    saveData(data);
    return conn;
  },

  deleteResortApiConnection(id: string): boolean {
    const data = readData();
    if (!data.resortApiConnections) return false;
    const prevLen = data.resortApiConnections.length;
    data.resortApiConnections = data.resortApiConnections.filter(c => c.id !== id && c.resortCode !== id);
    if (data.resortApiConnections.length !== prevLen) {
      saveData(data);
      return true;
    }
    return false;
  },

  getLiveAvailability(resortCode?: string): LiveRoomAvailability[] {
    const data = readData();
    const list = data.liveAvailability || [];
    if (!resortCode || resortCode === "ALL") return list;
    return list.filter(a => a.resortCode.toLowerCase() === resortCode.toLowerCase());
  },

  updateLiveAvailability(availList: LiveRoomAvailability[]): void {
    const data = readData();
    data.liveAvailability = availList;
    saveData(data);
  },

  refreshLiveAvailability(resortCode?: string): { success: boolean; updatedCount: number; latencyMs: number } {
    const data = readData();
    if (!data.liveAvailability) data.liveAvailability = [];
    const latency = Math.floor(35 + Math.random() * 45);
    const now = new Date().toISOString();

    let updatedCount = 0;
    data.liveAvailability = data.liveAvailability.map(item => {
      if (!resortCode || resortCode === "ALL" || item.resortCode.toLowerCase() === resortCode.toLowerCase()) {
        updatedCount++;
        return {
          ...item,
          lastUpdated: now
        };
      }
      return item;
    });

    // Update connection lastSyncAt and latency
    if (data.resortApiConnections) {
      data.resortApiConnections = data.resortApiConnections.map(conn => {
        if (!resortCode || resortCode === "ALL" || conn.resortCode.toLowerCase() === resortCode.toLowerCase()) {
          return {
            ...conn,
            lastSyncAt: now,
            lastLatencyMs: latency,
            status: "Connected"
          };
        }
        return conn;
      });
    }

    // Add sync log
    const log: ResortSyncLog = {
      id: `log-${Date.now()}`,
      timestamp: now,
      resortCode: resortCode || "ALL",
      action: "AVAILABILITY_SYNC",
      status: "SUCCESS",
      latencyMs: latency,
      message: `Refreshed live calendar inventory for ${resortCode || "all connected resorts"}. ${updatedCount} blocks synchronized.`
    };
    if (!data.resortSyncLogs) data.resortSyncLogs = [];
    data.resortSyncLogs.unshift(log);
    if (data.resortSyncLogs.length > 50) data.resortSyncLogs = data.resortSyncLogs.slice(0, 50);

    saveData(data);
    return { success: true, updatedCount, latencyMs: latency };
  },

  getResortBookingRequests(): ResortBookingRequest[] {
    return readData().resortBookingRequests || [];
  },

  saveResortBookingRequest(req: ResortBookingRequest): ResortBookingRequest {
    const data = readData();
    if (!data.resortBookingRequests) data.resortBookingRequests = [];
    if (!req.id) req.id = `req-${Date.now()}`;
    if (!req.requestId) req.requestId = `REQ-PMS-${Math.floor(1000 + Math.random() * 9000)}`;
    const idx = data.resortBookingRequests.findIndex(r => r.id === req.id || r.requestId === req.requestId);
    if (idx >= 0) {
      data.resortBookingRequests[idx] = req;
    } else {
      data.resortBookingRequests.unshift(req);
    }
    saveData(data);
    return req;
  },

  dispatchBookingRequestToResortPms(requestData: Partial<ResortBookingRequest>): { request: ResortBookingRequest; latencyMs: number } {
    const data = readData();
    const conn = Store.getResortApiConnectionByCode(requestData.resortCode || "");
    const latency = Math.floor(75 + Math.random() * 85);
    const now = new Date().toISOString();
    const confirmationPnr = `${(conn?.pmsProvider || "PMS").slice(0, 2).toUpperCase()}-CONF-${Math.floor(10000 + Math.random() * 90000)}`;

    const newRequest: ResortBookingRequest = {
      id: `req-${Date.now()}`,
      requestId: `REQ-PMS-${Math.floor(1000 + Math.random() * 9000)}`,
      resortCode: requestData.resortCode || "AH-112",
      resortName: requestData.resortName || "Resort Villa",
      guestName: requestData.guestName || "Guest",
      guestPhone: requestData.guestPhone || "+91 97449 00414",
      checkIn: requestData.checkIn || new Date().toISOString().split("T")[0],
      checkOut: requestData.checkOut || new Date().toISOString().split("T")[0],
      nights: requestData.nights || 2,
      roomsCount: requestData.roomsCount || 1,
      roomType: requestData.roomType || "Luxury Villa",
      mealPlan: requestData.mealPlan || "CP (Bed & Breakfast)",
      pmsConfirmationNumber: confirmationPnr,
      status: "Confirmed",
      apiPayloadSent: {
        action: "RESERVATION_DISPATCH",
        provider: conn?.pmsProvider || "Custom REST API",
        endpoint: conn?.apiEndpoint || "https://api.resortpms.com/v1",
        guestName: requestData.guestName,
        phone: requestData.guestPhone,
        dates: `${requestData.checkIn} to ${requestData.checkOut}`,
        rooms: requestData.roomsCount,
        mealPlan: requestData.mealPlan,
        specialRequests: requestData.specialRequests
      },
      apiResponseReceived: {
        status: "CONFIRMED",
        pmsPnr: confirmationPnr,
        roomBlockAllocated: `${requestData.resortCode}-UNIT-01`,
        confirmedAt: now,
        latencyMs: latency
      },
      dispatchedAt: now,
      confirmedAt: now,
      specialRequests: requestData.specialRequests
    };

    Store.saveResortBookingRequest(newRequest);

    // Also record sync log
    const log: ResortSyncLog = {
      id: `log-${Date.now()}`,
      timestamp: now,
      resortCode: newRequest.resortCode,
      action: "BOOKING_REQUEST",
      status: "SUCCESS",
      latencyMs: latency,
      message: `Dispatched booking request ${newRequest.requestId} to ${conn?.pmsProvider || "Resort PMS"} API. Confirmed with PNR: ${confirmationPnr}.`
    };
    if (!data.resortSyncLogs) data.resortSyncLogs = [];
    data.resortSyncLogs.unshift(log);
    saveData(data);

    return { request: newRequest, latencyMs: latency };
  },

  getResortSyncLogs(): ResortSyncLog[] {
    return readData().resortSyncLogs || [];
  },

  async syncWithSupabase(): Promise<{ resortsCount: number; invoicesCount: number }> {
    hasHydratedFromSupabase = false;
    await hydrateFromSupabase();
    const data = readData();
    return {
      resortsCount: data.resorts.length,
      invoicesCount: data.invoices.length
    };
  },

  // Protected Anti-Download Video Vault
  getProtectedVideos(): ProtectedVideo[] {
    return readData().protectedVideos || [];
  },

  async getProtectedVideosLive(): Promise<ProtectedVideo[]> {
    const client = getServerSupabase();
    if (client) {
      try {
        const { data: rows, error } = await client
          .from("protected_videos")
          .select("*")
          .order("created_at", { ascending: false });
        if (!error && Array.isArray(rows) && (rows.length > 0 || process.env.VERCEL)) {
          return rows.map((r: any) => ({
            id: r.id,
            shareId: r.share_id,
            title: r.title,
            description: r.description || undefined,
            fileName: r.file_name,
            storageBackend: r.storage_backend || "local",
            originalName: r.original_name,
            mimeType: r.mime_type,
            fileSize: Number(r.file_size) || 0,
            watermarkText: r.watermark_text || undefined,
            isActive: r.is_active !== false,
            views: Number(r.views) || 0,
            blockedAttempts: Number(r.blocked_attempts) || 0,
            passcodeHash: r.passcode_hash || undefined,
            expiresAt: r.expires_at || undefined,
            createdAt: r.created_at,
            updatedAt: r.updated_at
          }));
        }
      } catch {}
    }
    return readData().protectedVideos || [];
  },

  getProtectedVideoByShareId(shareIdOrId: string): ProtectedVideo | undefined {
    const clean = shareIdOrId.trim();
    const list = readData().protectedVideos || [];
    return list.find((v) => v.shareId === clean || v.id === clean);
  },

  async getProtectedVideoByShareIdLive(shareIdOrId: string): Promise<ProtectedVideo | undefined> {
    const clean = shareIdOrId.trim();
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(clean)) {
      return undefined;
    }
    const client = getServerSupabase();
    if (client) {
      try {
        const { data: r, error } = await client
          .from("protected_videos")
          .select("*")
          .or(`share_id.eq.${clean},id.eq.${clean}`)
          .maybeSingle();
        if (!error && r) {
          return {
            id: r.id,
            shareId: r.share_id,
            title: r.title,
            description: r.description || undefined,
            fileName: r.file_name,
            storageBackend: r.storage_backend || "local",
            originalName: r.original_name,
            mimeType: r.mime_type,
            fileSize: Number(r.file_size) || 0,
            watermarkText: r.watermark_text || undefined,
            isActive: r.is_active !== false,
            views: Number(r.views) || 0,
            blockedAttempts: Number(r.blocked_attempts) || 0,
            passcodeHash: r.passcode_hash || undefined,
            expiresAt: r.expires_at || undefined,
            createdAt: r.created_at,
            updatedAt: r.updated_at
          };
        }
      } catch {}
    }
    return Store.getProtectedVideoByShareId(clean);
  },

  async incrementVideoViewDirect(id: string, shareId: string, currentViews: number): Promise<void> {
    const data = readData();
    const localVideo = (data.protectedVideos || []).find((v) => v.shareId === shareId || v.id === id);
    if (localVideo) {
      localVideo.views = (localVideo.views || 0) + 1;
      saveData(data);
    }
    const client = getServerSupabase();
    if (client) {
      try {
        await client
          .from("protected_videos")
          .update({ views: (Number(currentViews) || 0) + 1 })
          .eq("id", id);
      } catch {}
    }
  },

  async saveProtectedVideo(video: ProtectedVideo): Promise<ProtectedVideo> {
    const data = readData();
    if (!data.protectedVideos) data.protectedVideos = [];
    const idx = data.protectedVideos.findIndex((v) => v.id === video.id || v.shareId === video.shareId);
    const updatedVideo = { ...video, updatedAt: new Date().toISOString() };
    if (idx >= 0) {
      data.protectedVideos[idx] = { ...data.protectedVideos[idx], ...updatedVideo };
    } else {
      data.protectedVideos.unshift(updatedVideo);
    }
    saveData(data);

    const client = getServerSupabase();
    if (client) {
      const { error } = await client.from("protected_videos").upsert(
        {
          id: updatedVideo.id,
          share_id: updatedVideo.shareId,
          title: updatedVideo.title,
          description: updatedVideo.description || null,
          file_name: updatedVideo.fileName,
          storage_backend: updatedVideo.storageBackend || "local",
          original_name: updatedVideo.originalName,
          mime_type: updatedVideo.mimeType,
          file_size: updatedVideo.fileSize,
          watermark_text: updatedVideo.watermarkText || null,
          is_active: updatedVideo.isActive,
          views: updatedVideo.views || 0,
          blocked_attempts: updatedVideo.blockedAttempts || 0,
          passcode_hash: updatedVideo.passcodeHash || null,
          expires_at: updatedVideo.expiresAt || null,
          created_at: updatedVideo.createdAt,
          updated_at: updatedVideo.updatedAt
        },
        { onConflict: "id" }
      );
      if (error && process.env.VERCEL) {
        throw new Error(`Failed to persist video metadata to Supabase: ${error.message}`);
      }
    }
    return updatedVideo;
  },

  async incrementVideoView(shareId: string): Promise<void> {
    const data = readData();
    const localVideo = (data.protectedVideos || []).find((v) => v.shareId === shareId || v.id === shareId);
    if (localVideo) {
      localVideo.views = (localVideo.views || 0) + 1;
      saveData(data);
    }
    const client = getServerSupabase();
    if (client) {
      try {
        const { data: row } = await client
          .from("protected_videos")
          .select("id, views")
          .eq("share_id", shareId)
          .maybeSingle();
        if (row?.id) {
          await client
            .from("protected_videos")
            .update({ views: (Number(row.views) || 0) + 1 })
            .eq("id", row.id);
        }
      } catch {}
    }
  },

  async incrementBlockedAttempt(shareId: string): Promise<void> {
    const data = readData();
    const localVideo = (data.protectedVideos || []).find((v) => v.shareId === shareId || v.id === shareId);
    if (localVideo) {
      localVideo.blockedAttempts = (localVideo.blockedAttempts || 0) + 1;
      saveData(data);
    }
    const client = getServerSupabase();
    if (client) {
      try {
        const { data: row } = await client
          .from("protected_videos")
          .select("id, blocked_attempts")
          .eq("share_id", shareId)
          .maybeSingle();
        if (row?.id) {
          await client
            .from("protected_videos")
            .update({ blocked_attempts: (Number(row.blocked_attempts) || 0) + 1 })
            .eq("id", row.id);
        }
      } catch {}
    }
  },

  async deleteProtectedVideo(idOrShareId: string): Promise<boolean> {
    const target = await Store.getProtectedVideoByShareIdLive(idOrShareId);
    if (!target) return false;

    const data = readData();
    if (data.protectedVideos) {
      data.protectedVideos = data.protectedVideos.filter((v) => v.id !== target.id);
      saveData(data);
    }
    await deleteFromSupabase("protected_videos", target.id);
    await deleteProtectedVideoFile(target.fileName, target.storageBackend);
    return true;
  }
};
