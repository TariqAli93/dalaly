import type { Masked } from "./privacy.types";
export type PropertyStatus =
  | "available"
  | "reserved"
  | "negotiating"
  | "sold"
  | "rented"
  | "closed"
  | "open"
  | "matched"
  | "archived"
  | "unavailable"
  | "pending"
  | "draft"
  | "rejected"
  | "approved"
  | "inactive"
  | "active"
  | "deleted"
  | "expired"
  | "suspended"
  | "terminated"
  | "cancelled"
  | "completed"
  | "in_progress"
  | "on_hold"
  | "under_review"
  | "awaiting_payment"
  | "payment_received"
  | "payment_failed"
  | "shipped"
  | "delivered"
  | "returned"
  | "refunded"
  | "unknown"
  | "custom";

export type PropertyRecord = {
  /** "******" while the coordinates are hidden (listings.coordinates). */
  latitude: number | Masked | null;
  longitude: number | Masked | null;
  location_link: string | null;
  id: number;
  name: string | null;
  code: string;
  property_type: string;
  legal_type: string;
  area_value: string | number;
  area_unit: string;
  pricing_method: string;
  unit_price: string | number | null;
  total_price: string | number;
  governorate: string | null;
  city: string | null;
  district: string | null;
  neighborhood: string | null;
  governorate_id: number | null;
  district_id: number | null;
  neighborhood_id: number | null;
  governorate_text: string | null;
  district_text: string | null;
  neighborhood_text: string | null;
  address_details: string | null;
  owner_person_id: number | null;
  owner_name: string;
  owner_phone: string;
  owner_notes: string | null;
  status: PropertyStatus;
  notes: string | null;
  // حقول عراقية اختيارية إضافية
  nazal: string | null;
  plot_number: string | null;
  plot_letter: string | null;
  subdistrict_number: string | null;
  subdistrict_name: string | null;
  mahalla: string | null;
  alley: string | null;
  house_number: string | null;
  nearest_landmark: string | null;
  street_width: string | null;
  frontage: string | null;
  rooms_count: number | null;
  bathrooms_count: number | null;
  is_negotiable: boolean;
  amenities: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  /** في القوائم المقسّمة والمفضلة فقط: الصورة التي يعرضها الجدول. */
  primary_image?: PrimaryImage | null;
};

/**
 * الصورة التي يعرضها صف القائمة (الرئيسية، وإلا الأولى بالترتيب) وهل صُنعت
 * مصغّرتها بعد.
 */
export type PrimaryImage = { id: number; thumbnail: boolean };

export type PropertyForm = {
  latitude: number | string | null;
  longitude: number | string | null;
  location_link: string | null;
  name: string;
  property_type: string;
  legal_type: string;
  area_value: string | number;
  area_unit: string;
  pricing_method: string;
  unit_price: string | number | null;
  total_price: string | number;
  governorate_id: number | null;
  district_id: number | null;
  neighborhood_id: number | null;
  governorate_text: string;
  district_text: string;
  neighborhood_text: string;
  address_details: string | null;
  owner_person_id: number | null;
  owner_name: string;
  owner_phone: string;
  owner_notes: string | null;
  status: PropertyStatus;
  notes: string | null;
  nazal: string;
  plot_number: string;
  plot_letter: string;
  subdistrict_number: string;
  subdistrict_name: string;
  mahalla: string;
  alley: string;
  house_number: string;
  nearest_landmark: string;
  street_width: string;
  frontage: string;
  rooms_count: number | null;
  bathrooms_count: number | null;
  is_negotiable: boolean;
  amenities: Record<string, unknown>;
};

/** مفاتيح الترتيب في /properties/paged (PROPERTY_SORT_KEYS في الخادم). */
export type PropertySortKey =
  | "created_at"
  | "updated_at"
  | "name"
  | "code"
  | "property_type"
  | "district"
  | "area"
  | "owner_name"
  | "total_price"
  | "status";

export type PropertyFilters = {
  name: string;
  property_type: string;
  legal_type: string;
  area_unit: string;
  pricing_method: string;
  status: string;
  district: string;
  governorate_id: number | null;
  district_id: number | null;
  neighborhood_id: number | null;
  plot_number: string;
  plot_letter: string;
  area_min: string;
  area_max: string;
  price_min: string;
  price_max: string;
  q: string;
  // عروض مالك مسجَّل (تفاصيل الشخص)، ومعها المؤرشفة عند "true".
  owner_person_id?: number | null;
  include_archived?: "true" | "";
};
