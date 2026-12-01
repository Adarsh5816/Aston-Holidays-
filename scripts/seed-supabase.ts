import { createClient } from "@supabase/supabase-js";
import { initialResorts } from "../src/data/resorts";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

async function seed() {
  console.log("Checking Supabase schema...");
  const { error: testErr } = await supabase.from("resorts").select("id").limit(1);
  if (testErr) {
    console.error("Table check failed:", testErr.message);
    console.log("Please run supabase_schema.sql in your Supabase SQL Editor first.");
    process.exit(1);
  }

  console.log("Seeding resorts into Supabase...");
  for (const r of initialResorts) {
    const payload = {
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
      exclusions: r.exclusions,
      types: r.types || [],
      guest_types: r.guestTypes || [],
      guest_type: r.guestType || null,
      room_type: r.roomType || null,
      price_range: r.priceRange || null,
      ambiance: r.ambiance || []
    };

    const { error } = await supabase.from("resorts").upsert(payload, { onConflict: "id" });
    if (error) {
      console.error(`Failed to seed resort ${r.code}:`, error.message);
    }
  }

  await supabase.from("site_settings").upsert({
    id: "global",
    hero_title: "The luxury travel experts for Wayanad",
    hero_subtitle: "Tailor-made itineraries, private pool villas, glass canopy treehouses, and untouched rainforest estates.",
    hero_banner_image: "/brand/wayanad-backcover.jpg",
    announcement_text: "Bespoke Wayanad Journeys & Rare Sanctuaries • Est. Aston",
    heritage_story_title: "Every journey starts with a feeling",
    heritage_story_text: "Wayanad’s soul is etched into the ancient stone engravings of the Edakkal Caves.",
    heritage_image: "/brand/edakkal-footprint.jpg",
    company_name: "Aston Holidays",
    office_address: "Aston Holidays, Kolagappara, Beenachi, Sulthan Bathery, Wayanad - 673592, Kerala, India",
    phone: "+91 97449 00414",
    email: "info@astonholidays.com",
    whatsapp_number: "+91 97449 00414",
    whatsapp_webhook_url: process.env.WHATSAPP_APP_BASE_URL || ""
  }, { onConflict: "id" });

  await supabase.from("integration_config").upsert({
    id: "global",
    whatsapp_app_base_url: process.env.WHATSAPP_APP_BASE_URL || "",
    whatsapp_webhook_path: "/api/send-message",
    outbound_api_key: process.env.WHATSAPP_OUTBOUND_API_KEY || "",
    outbound_secret: process.env.WHATSAPP_OUTBOUND_SECRET || "",
    inbound_api_key: process.env.WHATSAPP_INBOUND_API_KEY || "",
    inbound_secret: process.env.WHATSAPP_INBOUND_SECRET || "",
    security_mode: "strict",
    rate_limit_per_minute: 120,
    default_min_price: 2000,
    default_max_price: 50000
  }, { onConflict: "id" });

  console.log("Supabase seeding completed cleanly without hardcoded credentials.");
}

seed();
