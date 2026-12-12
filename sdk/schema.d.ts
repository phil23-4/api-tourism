// Generated from docs/openapi.json by scripts/generate-sdk.js.
// Run `yarn openapi:generate && yarn sdk:generate` after changing routes or docs.
/* eslint-disable */

export interface User {
  id?: string;
  username?: string;
  email?: string;
  role?: "user" | "guide" | "leadGuide" | "admin";
  isEmailVerified?: boolean;
  profile?: Profile;
}

export interface Profile {
  id?: string;
  personal_info?: {
    firstName?: string;
    lastName?: string;
    age?: number;
  };
  contact_details?: {
    phone?: {
      mobile?: string;
      work?: string;
    };
    email?: {
      personal?: string;
      work?: string;
    };
    social_media?: {
      x?: string;
      linkedin?: string;
    };
  };
  emergency_contacts?: {
    name?: string;
    relationship?: string;
    phone?: string;
    notes?: string;
  }[];
  photo?: Image;
}

export interface Image {
  url?: string;
  publicId?: string;
}

export interface Destination {
  id?: string;
  name?: string;
  slug?: string;
  summary?: string;
  description?: string;
  keywords?: string[];
  location?: GeoPoint;
  cover?: Image;
}

export interface Attraction {
  id?: string;
  attractionName?: string;
  altName?: string;
  slug?: string;
  category?: string;
  summary?: string;
  description?: string;
  openingHours?: string;
  slogan?: string;
  isAccessibleForFree?: boolean;
  publicAccess?: boolean;
  location?: GeoPoint;
  destination?: {
    id?: string;
    name?: string;
  };
  highlightSpots?: {
    name?: string;
    type?: "Point";
    coordinates?: Coordinates;
    description?: string;
    image?: Image[];
  }[];
  mainImage?: Image;
  images?: Image[];
  ratingsAverage?: number;
  ratingsQuantity?: number;
}

export interface Tour {
  id?: string;
  name?: string;
  slug?: string;
  category?: string;
  duration?: number;
  maxGroupSize?: number;
  difficulty?: "easy" | "medium" | "difficult";
  price?: number;
  priceDiscount?: number;
  summary?: string;
  description?: string;
  startDates?: string[];
  location?: GeoPoint;
  locations?: GeoPoint[];
  guides?: User[];
  attraction?: string;
  mainImage?: Image;
  images?: Image[];
  ratingsAverage?: number;
  ratingsQuantity?: number;
}

export interface Review {
  id?: string;
  review?: string;
  rating?: number;
  tour?: string | null;
  attraction?: string | null;
  user?: (User | string);
  authorSnapshot?: {
    username?: string;
  };
  authorDisplay?: string;
}

export interface GeoPoint {
  type: "Point";
  coordinates: Coordinates;
  name?: string;
  address?: string;
  description?: string;
  day?: number;
}

export interface Coordinates number[]

export interface PaginationMeta {
  page?: number;
  limit?: number;
  totalPages?: number;
  totalResults?: number;
}

export interface Token {
  token?: string;
  expires?: string;
}

export interface AuthTokens {
  access?: Token;
  refresh?: Token;
}

export interface Error {
  /** HTTP status code */
  code?: number;
  /** Stable machine-readable error code */
  errorCode?: string;
  message?: string;
}

export interface BookingInput {
  tour: string;
  departureDate: string;
  partySize: number;
  notes?: string;
}

export interface Booking {
  id?: string;
  user?: string;
  tour?: (string | Tour);
  departureDate?: string;
  partySize?: number;
  unitPriceMinor?: number;
  totalPriceMinor?: number;
  currency?: "USD" | "ZiG";
  status?: "pending" | "confirmed" | "completed" | "cancelled" | "no-show";
  paymentStatus?: "unpaid" | "requires_payment" | "paid" | "failed" | "refunded" | "partially_refunded";
  refundStatus?: "none" | "pending" | "refunded";
  holdExpiresAt?: string | null;
  cancellationPolicy?: {
    freeCancellationHours?: number;
    refundPercentage?: number;
  };
  notes?: string;
  confirmedAt?: string;
  cancelledAt?: string;
  completedAt?: string;
}

