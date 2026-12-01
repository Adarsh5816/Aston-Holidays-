export interface User {
  id: string;
  name: string;
  email: string;
  role: "admin" | "staff";
  passwordHash?: string;
  isActive?: boolean;
  avatar?: string;
}

export interface NearbyAttraction {
  name: string;
  distance: string;
}

export type AutomationType = "Private Pool Villa" | "Family resort" | "Group";
export type AutomationGuestType = "Family" | "Bachelor" | "Solo";
export type AutomationRoomType = "Independent cottage" | "twin cottage" | "multi cottage";
export type AutomationLocation = "Sulthan Bathery" | "Kalpetta" | "Mananthavady";
export type AutomationPriceRange = "2000-5000" | "5000-10000" | "10000 Plus";
export type AutomationAmbiance = "Forest/Plantation" | "Mountain/Hill top" | "Water Frontage";

export type AccommodationType =
  | "Private Pool Villa"
  | "Family resort"
  | "Group"
  | "Tree House"
  | "Luxury Resort"
  | "Plantation Resort"
  | "Budget Stay"
  | "Heritage Bungalow"
  | "Glamping / Tent"
  | "Houseboat"
  | string;

export type StayPreference =
  | "Independent cottage"
  | "twin cottage"
  | "multi cottage"
  | "Independent Private Cottage/Villa"
  | "Individual Room/Suite"
  | "Group / Bachelor Friendly"
  | "Family Gathering"
  | string;

export type AmbienceType =
  | "Forest/Plantation"
  | "Mountain/Hill top"
  | "Water Frontage"
  | "Mountain / Valley View"
  | "Lake / Dam Waterfront"
  | "Rainforest & Stream"
  | "Tea / Coffee Plantation"
  | "Romantic / Honeymoon"
  | "Secluded & Peaceful"
  | "Adventure & Hilltop"
  | string;

export interface CustomTaxonomies {
  resortFilters: {
    accommodationTypes: string[];
    stayPreferences: string[];
    destinations: string[];
    ambienceTypes: string[];
    budgetTiers: number[];
  };
  itineraryConfig: {
    vehicleTypes: string[];
    mealPlans: string[];
    standardInclusions: string[];
    standardExclusions: string[];
    activityTypes: string[];
  };
}

export interface PageFontSetting {
  headingFont: string;
  bodyFont: string;
  headingLetterSpacing?: "normal" | "wide" | "wider";
  headingTransform?: "none" | "uppercase" | "capitalize";
  headingWeight?: "normal" | "medium" | "semibold" | "bold";
}

export interface SiteTypographyConfig {
  global: PageFontSetting;
  home?: PageFontSetting;
  resorts?: PageFontSetting;
  destinations?: PageFontSetting;
  brochure?: PageFontSetting;
  invoices?: PageFontSetting;
  contact?: PageFontSetting;
  admin?: PageFontSetting;
  footerLogoColor?: "white" | "gold" | "emerald" | "original";
  customGoogleFonts?: string[];
}

export function getBrandLogoFilterClass(theme?: "white" | "gold" | "emerald" | "original" | string): string {
  if (theme === "gold") {
    return "brightness-0 invert sepia hue-rotate-[18deg] saturate-[2.5] brightness-125 opacity-95 hover:opacity-100 transition-all";
  }
  if (theme === "emerald") {
    return "brightness-0 invert sepia hue-rotate-[90deg] saturate-[2.5] opacity-95 hover:opacity-100 transition-all";
  }
  if (theme === "original") {
    return "brightness-100 opacity-90 hover:opacity-100 transition-all";
  }
  // Default is Crisp Pure White on dark backgrounds
  return "brightness-0 invert opacity-95 hover:opacity-100 transition-all";
}

export interface ResortRates {
  b2c?: string;
  b2b?: string;
  perPerson?: string;
  fullProperty?: string;
}

export interface Resort {
  id: string;
  code: string; // e.g., "AH-121"
  name: string; // e.g., "3BHK-Private Pool Villa"
  slug: string;
  destination: string; // e.g., "Padinjarathara"
  locationDetails: string;
  googleMapsUrl?: string;
  
  // 7 Compulsory Automation Dimensions:
  types?: string[]; // ["Private Pool Villa", "Family resort", "Group"]
  guestTypes?: string[]; // ["Family", "Bachelor", "Solo"]
  guestType?: string; // "Family" | "Bachelor" | "Solo"
  roomType?: string; // "Independent cottage" | "twin cottage" | "multi cottage"
  priceRange?: string; // "2000-5000" | "5000-10000" | "10000 Plus"
  ambiance?: string[]; // ["Forest/Plantation", "Mountain/Hill top", "Water Frontage"]
  roomsAvailableCount?: number | string; // 1, 2, 3, 4, 5, 6, 7, "7+"

  // 9 Core Dimensions (backward compatibility):
  accommodationType: AccommodationType;
  stayPreference: StayPreference;
  ambience: AmbienceType[];
  bedrooms: number; // Number of rooms
  bathrooms: number;
  maxAdults: number;
  maxChildren: number;
  maxGuests: number;
  pricePerNight: number;
  b2bRate: number;
  
  // Legacy / convenience category
  category: "Pool Villa" | "Tree House" | "Luxury Resort" | "Budget Resort" | "Honeymoon Suite" | "Plantation Stay" | string;

  // Automation & Multi-Dimension Filter Tags:
  categories?: string[]; // Multi-select: "Private Pool Villa", "Family resort", "Group"
  stayType?: string; // "Independent cottage" | "twin cottage" | "multi cottage"
  roomsProvidedType?: string; // "Family" | "Bachelor" | "Solo"
  budgetCategory?: string; // "2000-5000" | "5000-10000" | "10000 Plus"
  rates?: ResortRates; // b2c, b2b, perperson rate, full property
  dormitoryDetails?: string;

  featured: boolean;
  coverImage: string;
  photos: string[];
  amenities: string[];
  specialities: string[];
  nearbyAttractions: NearbyAttraction[];
  checkInTime: string;
  checkOutTime: string;
  overview: string;
  inclusions: string[];
  exclusions: string[];

  // Homepage Start Your Journey / Curated Collections Mapping:
  curatedCollections?: string[];
}

export interface BankDetails {
  accountName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  upiId: string;
  qrCodeCustomUrl?: string;
}

export interface SiteSettings {
  heroTitle: string;
  heroSubtitle: string;
  heroBannerImage: string;
  heroVideoUrl?: string;
  heroVideoPoster?: string;
  announcementText: string;
  heritageStoryTitle: string;
  heritageStoryText: string;
  heritageImage: string;
  companyName: string;
  officeAddress: string;
  phone: string;
  email: string;
  whatsappNumber: string;
  whatsappWebhookUrl?: string;
  bankDetails?: BankDetails;
  footerLogoColor?: "white" | "gold" | "emerald" | "original";
}

export interface Destination {
  name: string;
  slug: string;
  tagline: string;
  description: string;
  image: string;
  resortCount: number;
}

// Complete 7-Dimension & Extended Filter Parameters
export interface FilterParams {
  collection?: string;        // Homepage Start Your Journey Portfolio / Collection
  curatedCollection?: string; // Alias
  type?: string;              // Type: "Private Pool Villa" | "Family resort" | "Group"
  guestType?: string;         // Guest type: "Family" | "Bachelor" | "Solo"
  roomType?: string;          // Room type: "Independent cottage" | "twin cottage" | "multi cottage"
  priceRange?: string;        // Price range: "2000-5000" | "5000-10000" | "10000 Plus"
  ambiance?: string;          // Ambiance: "Forest/Plantation" | "Mountain/Hill top" | "Water Frontage"
  noOfRooms?: number | string;// No of rooms: 1, 2, 3, 4, 5, 6, 7, "7+"
  accommodationType?: string; // Legacy alias for type
  category?: string;          // Legacy alias
  stayPreference?: string;    // Legacy alias for roomType/guestType
  location?: string;          // Location: "Sulthan Bathery" | "Kalpetta" | "Mananthavady"
  destination?: string;       // Alias for location
  budgetMin?: number;         // Budget Min
  budgetMax?: number;         // Budget Max
  ambience?: string;          // Alias for ambiance
  adults?: number;            // Adults
  children?: number;          // Children
  rooms?: number;             // Rooms (bedrooms)
  bedrooms?: number;          // Alias for rooms
  guests?: number;            // Total guests
  checkIn?: string;           // Travel Dates (Check-In)
  checkOut?: string;          // Travel Dates (Check-Out)
  query?: string;
}

export interface Lead {
  id: string;
  leadNumber: string;
  customerName: string;
  phone: string;
  email?: string;
  source: "WhatsApp" | "Website" | "Direct Phone" | "Walk-in";
  destination?: string;
  accommodationType?: string;
  stayPreference?: string;
  ambience?: string;
  checkIn?: string;
  checkOut?: string;
  roomsCount?: number;
  adultsCount?: number;
  childrenCount?: number;
  guestsCount?: number;
  budget?: number;
  status: "New" | "Brochure Sent" | "Quoted" | "Booked" | "Closed";
  requestedResortCode?: string;
  createdAt: string;
  notes?: string;
}

export interface InvoiceItem {
  id: string;
  description: string;
  nights: number;
  ratePerNight: number;
  amount: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  type: "Booking Invoice" | "Invoice" | "Proforma Invoice" | "Stay Voucher" | "Tax Invoice";
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerAddress?: string;
  resortCode: string;
  resortName: string;
  destination: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: {
    adults: number;
    children: number;
  };
  items: InvoiceItem[];
  subtotal: number;
  gstRate: number;
  gstAmount: number;
  discount: number;
  totalAmount: number;
  advancePaid: number;
  balanceDue: number;
  status: "Draft" | "Sent" | "Advance Received" | "Fully Paid" | "Cancelled";
  issueDate: string;
  dueDate: string;
  bankDetails?: {
    accountName: string;
    bankName: string;
    accountNumber: string;
    ifscCode: string;
    upiId: string;
  };
  notes?: string;
  whatsappVoucherSent?: boolean;
  whatsappVoucherSentAt?: string;
  isLocked?: boolean;
  lockedReason?: string;
  version?: number;
  versions?: DocumentVersionSnapshot[];
}

export interface DocumentVersionSnapshot {
  versionNumber: number;
  savedAt: string;
  reason: string;
  author?: string;
  snapshotData: any;
}

// 7-Dimension & Extended Request from WhatsApp API App
export interface RecommendationRequest {
  customerName?: string;
  customerPhone?: string;
  
  // 7 Strict Automation Dimensions:
  type?: string; // "Private Pool Villa" | "Family resort" | "Group"
  guestType?: string; // "Family" | "Bachelor" | "Solo"
  roomType?: string; // "Independent cottage" | "twin cottage" | "multi cottage"
  location?: string; // "Sulthan Bathery" | "Kalpetta" | "Mananthavady"
  destination?: string; // Alias
  priceRange?: string; // "2000-5000" | "5000-10000" | "10000 Plus"
  ambiance?: string; // "Forest/Plantation" | "Mountain/Hill top" | "Water Frontage"
  ambience?: string; // Alias
  rooms?: number;
  bedrooms?: number;
  noOfRooms?: number | string;

  // Legacy & Extended dimensions:
  accommodationType?: string;
  stayType?: string;
  stayPreference?: string;
  budgetMin?: number;
  budgetMax?: number;
  adults?: number;
  children?: number;
  checkIn?: string;
  checkOut?: string;
  nights?: number;

  // Diagnostic health probe
  _diagnosticPing?: boolean;
}

export interface RecommendationResponse {
  success: boolean;
  matchedCount: number;
  filtersReceived: {
    accommodationType?: string;
    stayPreference?: string;
    location?: string;
    budgetMax?: number;
    ambience?: string;
    adults?: number;
    children?: number;
    rooms?: number;
    travelDates?: string;
  };
  resorts: {
    code: string;
    name: string;
    destination: string;
    location?: string; // WhatsApp App Alias
    locationDetails: string;
    accommodationType: string;
    stayPreference: string;
    ambience: string[];
    bedrooms: number;
    maxAdults: number;
    maxChildren: number;
    maxGuests: number;
    pricePerNight: number;
    price?: number; // WhatsApp App Alias
    coverPhoto: string;
    photos: string[];
    amenities: string[];
    specialities: string[];
    nearbyAttractions: NearbyAttraction[];
    webBrochureUrl: string;
    directPdfUrl: string;
    googleMapsUrl?: string;
  }[];
  whatsAppMessage: string;
  instructionsForBot: string;
}

export interface ApiAuditLog {
  id: string;
  timestamp: string;
  type: "inbound_recommend" | "outbound_voucher" | "diagnostic_ping" | "security_alert";
  method: string;
  endpoint: string;
  clientIp?: string;
  statusCode: number;
  durationMs: number;
  status: "success" | "blocked" | "rate_limited" | "error";
  summary: string;
  payloadSummary?: string;
}

export interface IntegrationConfig {
  // Outbound Stream 2 (Aston -> WhatsApp App)
  whatsappAppBaseUrl: string;
  whatsappWebhookPath: string;
  outboundApiKey: string;
  outboundSecret: string;
  
  // Inbound Stream 1 & 3 (WhatsApp App -> Aston)
  inboundApiKey: string;
  inboundSecret: string;
  securityMode: "strict" | "permissive";
  rateLimitPerMinute: number;
  allowedIps: string[];
  
  // Customization & defaults
  botWelcomeHeader: string;
  botCallToAction: string;
  defaultMinPrice: number;
  defaultMaxPrice: number;
  
  // Health & Diagnostic tracking
  lastDiagnosticPingAt?: string;
  lastDiagnosticLatencyMs?: number;
  lastOutboundSyncAt?: string;
  lastOutboundStatus?: "success" | "failed";
}

export interface HolidayPackage {
  id: string;
  title: string;
  category: "Honey Moon Package" | "Destination events" | "Group Packages" | "Best Holiday Package";
  tagline: string;
  duration: string;
  price: number;
  featured: boolean;
  image: string;
  inclusions: string[];
  description: string;
  applicableResortCodes: string[];
}

export interface BlogPost {
  id: string;
  title: string;
  slug: string;
  category: string;
  excerpt: string;
  content: string;
  readTime: string;
  date: string;
  image: string;
  author: string;
  featured?: boolean;
}

export interface ClientReview {
  id: string;
  name: string;
  location: string;
  rating: number;
  review: string;
  packageTaken: string;
  date: string;
  avatar?: string;
}

export interface ItineraryDay {
  dayNumber: number;
  title: string;
  activities: string;
  sightseeing: string[];
  mealsIncluded: {
    breakfast: boolean;
    lunch: boolean;
    dinner: boolean;
  };
  stayDestination?: string;
  stayResortCode?: string;
}

export interface RoomBookingItem {
  id: string;
  resortCode: string;
  resortName: string;
  roomType: string;
  destination: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  roomsCount: number;
  adultsCount: number;
  childrenCount: number;
  ratePerNight: number;
  totalAmount: number;
  mealPlan?: "EP (Room Only)" | "CP (Bed & Breakfast)" | "MAP (Breakfast & Dinner)" | "AP (All Meals)";
  specialRequests?: string;
}

export interface VehicleBookingItem {
  id: string;
  enabled: boolean;
  vehicleType: "Sedan (Dzire / Etios)" | "SUV (Innova Crysta / Ertiga)" | "Tempo Traveller (12/17 Seater)" | "4x4 Jeep Safari" | "Custom Vehicle";
  pricingModel?: "daily" | "per_km" | "package_km_extra";
  vehicleNumber?: string;
  driverName?: string;
  driverPhone?: string;
  pickupLocation: string;
  dropLocation: string;
  pickupDate: string;
  dropDate: string;
  totalDays: number;
  ratePerDay: number;
  driverBatta: number;
  
  // Per-KM Running & Extra KM features
  startKmReading?: number;
  endKmReading?: number;
  totalKmCovered?: number;
  baseKmIncluded?: number;
  ratePerKm?: number;
  extraKmCovered?: number;
  extraKmRate?: number;
  extraKmAmount?: number;
  tollAndParking?: number;
  
  totalAmount: number;
  dutyNotes?: string;
}

export interface OtherExpenseItem {
  id: string;
  category: "Campfire & Music" | "Candlelight Dinner" | "Ayurvedic Spa & Massage" | "Wildlife Safari & Entry Permits" | "Adventure Park & Glass Bridge" | "Barbeque / Special Chef" | "Other Custom Expense";
  title: string;
  rate: number;
  quantity: number;
  totalAmount: number;
  notepadContent: string; // The interactive notepad when other/custom expense is selected
  showInVoucher: boolean;
}

export interface PackageItineraryBooking {
  id: string;
  bookingCode: string; // e.g. "AST-PKG-8492"
  packageTitle: string;
  category: "Honey Moon Package" | "Destination events" | "Group Packages" | "Best Holiday Package" | "Custom Family Tour";
  duration: string; // e.g. "3 Days / 2 Nights"
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerAddress?: string;
  startDate: string;
  endDate: string;
  totalGuests: {
    adults: number;
    children: number;
  };
  itineraryDays: ItineraryDay[];
  rooms: RoomBookingItem[];
  vehicle: VehicleBookingItem;
  otherExpenses: OtherExpenseItem[];
  notepadNotes: string; // General custom notepad for package / other expenses
  
  // Financials
  roomsSubtotal: number;
  vehicleSubtotal: number;
  otherExpensesSubtotal: number;
  grossTotal: number;
  discount: number;
  taxableAmount: number;
  gstRate: number; // 0, 5, 12, 18
  gstAmount: number;
  netPayable: number;
  advancePaid: number;
  balanceDue: number;
  paymentStatus: "Pending" | "Advance Received" | "Fully Paid" | "Cancelled";
  
  // Synced invoice reference
  syncedInvoiceId?: string;
  
  // Custom Payment Details & QR
  bankDetails?: BankDetails;

  // Immutability, Versioning & Audit
  isLocked?: boolean;
  lockedReason?: string;
  whatsappVoucherSent?: boolean;
  whatsappVoucherSentAt?: string;
  version?: number;
  versions?: DocumentVersionSnapshot[];

  createdAt: string;
  updatedAt: string;
}

export interface ResortApiConnection {
  id: string;
  resortCode: string;
  resortName: string;
  pmsProvider: "Custom REST API" | "eZee Absolute" | "Stayflexi" | "Cloudbeds" | "Hotelogix" | "Direct Webhook";
  apiEndpoint: string;
  apiKey: string;
  apiSecret?: string;
  webhookUrl?: string;
  syncFrequencyMinutes: number;
  status: "Connected" | "Syncing" | "Error" | "Disconnected";
  lastSyncAt?: string;
  lastLatencyMs?: number;
  autoConfirmRequests: boolean;
  notes?: string;
}

export interface LiveRoomAvailability {
  resortCode: string;
  resortName: string;
  date: string;
  totalRooms: number;
  availableRooms: number;
  bookedRooms: number;
  status: "Available" | "Fast Filling" | "Sold Out" | "Maintenance";
  liveTariff: number;
  b2bRate: number;
  lastUpdated: string;
}

export interface ResortBookingRequest {
  id: string;
  requestId: string;
  resortCode: string;
  resortName: string;
  guestName: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  roomsCount: number;
  roomType: string;
  mealPlan: string;
  pmsConfirmationNumber?: string;
  status: "Pending" | "Confirmed" | "Rejected" | "Cancelled";
  apiPayloadSent?: any;
  apiResponseReceived?: any;
  dispatchedAt: string;
  confirmedAt?: string;
  specialRequests?: string;
}

export interface ResortSyncLog {
  id: string;
  timestamp: string;
  resortCode: string;
  action: "AVAILABILITY_SYNC" | "BOOKING_REQUEST" | "WEBHOOK_INBOUND" | "HEALTH_PING";
  status: "SUCCESS" | "FAILED" | "TIMEOUT";
  latencyMs: number;
  message: string;
  details?: any;
}

export interface ProtectedVideo {
  id: string;
  shareId: string;
  title: string;
  description?: string;
  fileName: string; // Stored strictly inside private_videos/ or private Supabase bucket, never public/
  storageBackend?: "supabase" | "local";
  originalName: string;
  mimeType: string;
  fileSize: number;
  watermarkText?: string;
  isActive: boolean;
  views: number;
  blockedAttempts: number;
  passcodeHash?: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt?: string;
}
