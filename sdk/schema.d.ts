// Generated from docs/openapi.json by scripts/generate-sdk.js.
// Run `yarn openapi:generate && yarn sdk:generate` after changing routes or docs.
/* eslint-disable */

export interface BookingInput {
  tour: string;
  /** Exact YYYY-MM-DD calendar date (full ISO datetimes are rejected) */
  departureDate: string;
  partySize: number;
  notes?: string;
  /** Optional promotional code; the discount is snapshotted on the booking */
  promoCode?: string;
  /** Optional gift-card code redeemed before a deposit schedule is created */
  giftCardCode?: string;
  /** Creates a deposit/balance schedule for the amount due after discounts and gift cards */
  depositPercentage?: number;
  balanceDueAt?: string;
}

export interface Booking {
  id?: string;
  user?: string;
  tour?: (string | Tour);
  departureDate?: string;
  partySize?: number;
  unitPriceMinor?: number;
  totalPriceMinor?: number;
  subtotalMinor?: number;
  promoDiscountMinor?: number;
  giftCardCreditMinor?: number;
  /** Gift-card value restored or due back under the cancellation policy */
  giftCardRefundDueMinor?: number;
  /** Gift-card credit already restored after cancellation */
  giftCardRefundedMinor?: number;
  amountDueMinor?: number;
  paidAmountMinor?: number;
  fullyPaidAt?: string;
  currency?: "USD" | "ZiG";
  status?: "pending" | "confirmed" | "completed" | "cancelled" | "no-show";
  paymentStatus?: "unpaid" | "requires_payment" | "paid" | "failed" | "refunded" | "partially_refunded";
  refundStatus?: "none" | "pending" | "refunded" | "failed";
  /** Refund amount due under the snapshotted cancellation policy */
  refundAmountMinor?: number;
  /** Sum of pending and succeeded refunds allocated against this booking */
  refundAllocatedMinor?: number;
  /** Funds held because of open payment disputes on this booking */
  disputeHoldMinor?: number;
  holdExpiresAt?: string | null;
  /** Set when the booking's party places were returned to the departure */
  capacityReleasedAt?: string | null;
  cancellationPolicy?: {
    freeCancellationHours?: number;
    refundPercentage?: number;
  };
  notes?: string;
  confirmedAt?: string;
  cancelledAt?: string;
  completedAt?: string;
}

export interface User {
  id?: string;
  username?: string;
  email?: string;
  role?: "user" | "guide" | "leadGuide" | "admin";
  isEmailVerified?: boolean;
  pendingEmail?: string | null;
  pendingEmailRequestedAt?: string | null;
  pendingEmailExpiresAt?: string | null;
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
      /** trimmed and lowercased */
      personal?: string;
      /** trimmed and lowercased */
      work?: string;
    };
    social_media?: {
      x?: string;
      linkedin?: string;
    };
  };
  emergency_contacts?: {
    name: string;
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
  /** trimmed before length checks */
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

export type Coordinates = number[];

export interface EffectivePermissions {
  subjectId: string;
  role: string | null;
  /** Sorted granular permission keys that are effective for the caller. */
  permissions: string[];
  /** Sorted legacy route rights that are effective for the caller. */
  rights: string[];
}

export interface BulkActionDescriptor {
  key: string;
  label: string;
  description: string | null;
  resourceType: string;
  /** Action-specific permissions in addition to route-level operations.read/operations.create. */
  permissions: string[];
  requiresApproval: (boolean | "conditional");
  requiredApprovals: number;
  approvalTtlHours: number;
  maxItems: number;
  supportsDryRun: boolean;
  /** JSON Schema description derived from the Joi validator used at create time. */
  selectionSchema: Record<string, unknown>;
  /** JSON Schema description derived from the Joi validator used at create time. */
  optionsSchema: Record<string, unknown>;
}

export interface AdminOverview {
  generatedAt: string;
  /** Only facets for which the caller has the matching read permission are present. */
  counters: {
    approvals?: {
      pending?: number;
      /** Pending approvals whose expiresAt is within the next 24 hours. */
      expiringSoon?: number;
    };
    support?: {
      /** Unassigned tickets in new, open, or pending status. */
      unassigned?: number;
      byStatus?: {
        new?: number;
        open?: number;
        pending?: number;
        resolved?: number;
        closed?: number;
      };
    };
    webhooks?: {
      byStatus?: {
        processing?: number;
        processed?: number;
        failed?: number;
        ignored?: number;
      };
    };
    exports?: {
      byStatus?: {
        queued?: number;
        processing?: number;
        completed?: number;
        failed?: number;
        expired?: number;
      };
    };
    jobs?: {
      byStatus?: {
        healthy?: number;
        running?: number;
        stale?: number;
        degraded?: number;
        never_run?: number;
      };
      activeLocks?: number;
    };
  };
}

export interface ReportDefinition {
  key: string;
  label: string;
  description: string;
  permission: string;
  version: number;
  timezone: string;
  /** Defaults resolved by the server when a parameter is omitted. */
  defaults: Record<string, unknown>;
}

export interface ReportRun {
  key: string;
  version: number;
  /** Fully resolved parameters for this run, including dates and the effective timezone. */
  parameters: Record<string, unknown>;
  data: Record<string, unknown>;
}

export interface SavedReportView {
  id: string;
  owner: string;
  reportKey: string;
  name: string;
  /** Explicit saved inputs only; omitted defaults are resolved at run time. */
  parameters: Record<string, unknown>;
  definitionVersion: number;
  isDefault: boolean;
  /** True when the current report definition version no longer matches the view. */
  stale: boolean;
}

export interface ExportKind {
  kind: string;
  /** Permission required to create or download this export kind. */
  permission: string;
  /** Permission required to discover or inspect this export kind. */
  readPermission: string;
  formats: "csv" | "jsonl"[];
  schemaVersion: number;
  description?: string | null;
}

export interface PublicSupportMessage {
  id?: string;
  direction?: "inbound" | "outbound";
  channel?: string;
  authorName?: string | null;
  subject?: string | null;
  body?: string;
  createdAt?: string;
}

export interface PublicSupportTicket {
  id: string;
  reference: string;
  subject: string;
  category: "booking" | "payment" | "account" | "tour" | "other";
  status: "new" | "open" | "pending" | "resolved" | "closed";
  requester: {
    name?: string | null;
  };
  createdAt?: string;
  updatedAt?: string;
  lastMessageAt?: string | null;
  messages: PublicSupportMessage[];
}

export interface TravellerInvoice {
  /** Omitted from public share-link responses. */
  id?: string;
  invoiceNumber?: string;
  /** Omitted from public share-link responses. */
  booking?: string;
  currency?: "USD" | "ZiG";
  status?: string;
  subtotalMinor?: number;
  discountMinor?: number;
  totalMinor?: number;
  amountPaidMinor?: number;
  creditedMinor?: number;
  balanceMinor?: number;
  billingName?: string | null;
  /** Present only on owner-scoped responses. */
  billingEmail?: string;
  lines?: {
    description?: string;
    quantity?: number;
    unitAmountMinor?: number;
    totalMinor?: number;
    kind?: string;
  }[];
  dueAt?: string | null;
  issuedAt?: string;
  paidAt?: string | null;
  voidedAt?: string | null;
  creditNotes?: Record<string, unknown>[];
}

export interface InvoiceShareLink {
  id?: string;
  invoiceId?: string;
  expiresAt?: string;
  revokedAt?: string | null;
  createdAt?: string;
  active?: boolean;
  /** Returned once when the link is created; never stored or listed. */
  token?: string;
}

export interface InboxItem {
  id?: string;
  announcementId?: string;
  title?: string;
  body?: string;
  deliveredAt?: string;
  readAt?: string | null;
}

export interface GiftCardProduct {
  id: string;
  amountMinor: number;
  currency: "USD" | "ZiG";
  label: string;
  providers: "stripe" | "paynow"[];
}

export interface GiftCardClaim {
  /** Present on receipt-token order status after fulfilment. */
  code?: string;
  status?: "active" | "depleted" | "void" | "expired";
  currency?: "USD" | "ZiG";
  balanceMinor?: number;
  expiresAt?: string | null;
}

export interface GiftCardOrder {
  id?: string;
  reference?: string;
  status?: "pending_payment" | "paid" | "fulfilled" | "failed" | "cancelled" | "expired" | "reversed";
  amountMinor?: number;
  currency?: "USD" | "ZiG";
  provider?: "stripe" | "paynow";
  method?: string;
  purchaserName?: string;
  recipientName?: string | null;
  createdAt?: string;
  paidAt?: string | null;
  fulfilledAt?: string | null;
  reversedMinor?: number;
  shortfallMinor?: number;
  reversedAt?: string | null;
  giftCard?: GiftCardClaim;
  failureCode?: string | null;
}

export interface GiftCardCheckout {
  /** Returned only to the order creator; not stored. */
  clientSecret?: string | null;
  redirectUrl?: string | null;
  pollUrl?: string | null;
  instructions?: string | null;
  authorizationCode?: string | null;
  authorizationExpires?: string | null;
}

export interface GiftCardOrderException {
  id?: string;
  order?: string;
  giftCard?: string;
  provider?: "stripe" | "paynow";
  kind?: "refund" | "chargeback";
  providerReversalId?: string;
  shortfallMinor?: number;
  currency?: "USD" | "ZiG";
  status?: "open" | "resolved";
  resolution?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
}

export interface PaginationMeta {
  page?: number;
  limit?: number;
  totalPages?: number;
  totalResults?: number;
}

export interface CursorPaginationMeta {
  limit: number;
  /** Opaque cursor for the next page, or null on the last page. */
  nextCursor: string | null;
}

export interface V2EnvelopeMeta {
  pagination?: (PaginationMeta | CursorPaginationMeta);
  message?: string;
}

export interface V2SuccessEnvelope {
  status: "success";
  /** Resource payload, list results, or null. */
  data: unknown;
  meta?: V2EnvelopeMeta;
}

export interface V2ErrorEnvelope {
  status: "fail" | "error";
  error: {
    code: string;
    message: string;
    /** Optional structured validation details. */
    details?: unknown;
    /** Present only in development mode. */
    stack?: string;
  };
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

export type GuideProfileType = "guide" | "operator";

export type GuideAvailabilityStatus = "available" | "busy" | "unavailable";

export type GuideVerificationStatus = "unsubmitted" | "pending" | "verified" | "rejected" | "suspended";

export interface GuideProfile {
  id?: string;
  userId?: string;
  profileType?: GuideProfileType;
  displayName?: string | null;
  bio?: string | null;
  licence?: {
    number?: string | null;
    authority?: string | null;
    issuedAt?: string | null;
    expiresAt?: string | null;
  };
  languages?: string[];
  specialties?: string[];
  availability?: {
    status?: GuideAvailabilityStatus;
    availableFrom?: string | null;
    availableUntil?: string | null;
    notes?: string | null;
  };
  verification?: {
    status?: GuideVerificationStatus;
    submittedAt?: string | null;
    reviewedAt?: string | null;
    reviewedBy?: string | null;
    reason?: string | null;
  };
  user?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PublicGuide {
  id?: string;
  profileType?: GuideProfileType;
  displayName?: string | null;
  bio?: string | null;
  licence?: {
    number?: string | null;
    authority?: string | null;
    issuedAt?: string | null;
    expiresAt?: string | null;
  };
  languages?: string[];
  specialties?: string[];
  availability?: {
    status?: GuideAvailabilityStatus;
    availableFrom?: string | null;
    availableUntil?: string | null;
    notes?: string | null;
  };
  verification?: {
    status?: "verified";
    verifiedAt?: string | null;
  };
  ratings?: {
    average?: number;
    quantity?: number;
    toursCount?: number;
  };
  user?: {
    id?: string;
    username?: string;
  };
}

export type DiscoveryTargetType = "tour" | "attraction" | "destination";

export interface DiscoveryTargetInput {
  targetType: DiscoveryTargetType;
  targetId: string;
}

export interface DiscoveryTargetSummary {
  id?: string;
  type?: DiscoveryTargetType;
  name?: string;
  slug?: string | null;
  category?: string | null;
  summary?: string | null;
  ratingsAverage?: number;
  ratingsQuantity?: number;
}

export interface AutocompleteSuggestion {
  type?: DiscoveryTargetType;
  id?: string;
  name?: string;
  slug?: string | null;
  category?: string | null;
  destination?: string | null;
  difficulty?: string | null;
  duration?: number | null;
  price?: number | null;
  currency?: string | null;
}

export type SimilarTour = DiscoveryTargetSummary & {
  matchScore?: number;
  matchReasons?: string[];
};

export interface Favourite {
  id?: string;
  targetType?: DiscoveryTargetType;
  targetId?: string;
  createdAt?: string;
  target?: DiscoveryTargetSummary;
}

export interface WishlistItem {
  targetType?: DiscoveryTargetType;
  targetId?: string;
  note?: string | null;
  addedAt?: string;
  available?: boolean;
  target?: DiscoveryTargetSummary;
}

export interface Wishlist {
  id?: string;
  name?: string;
  description?: string;
  itemCount?: number;
  items?: WishlistItem[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ItineraryItem {
  targetType?: DiscoveryTargetType;
  targetId?: string;
  day?: number | null;
  order?: number;
  note?: string | null;
  addedAt?: string;
  available?: boolean;
  target?: DiscoveryTargetSummary;
}

export interface Itinerary {
  id?: string;
  name?: string;
  description?: string;
  startDate?: string | null;
  endDate?: string | null;
  itemCount?: number;
  items?: ItineraryItem[];
  createdAt?: string;
  updatedAt?: string;
}

export interface RecentlyViewedItem {
  id?: string;
  targetType?: DiscoveryTargetType;
  targetId?: string;
  viewedAt?: string;
  target?: DiscoveryTargetSummary;
}

export type ApiClientScope = "catalog:read" | "guides:read" | "usage:read";

export interface PartnerApiClient {
  clientId?: string;
  name?: string;
  description?: string;
  scopes?: ApiClientScope[];
  quotaPerMinute?: number;
  quotaPerDay?: number;
  active?: boolean;
  lastUsedAt?: string | null;
  lastTokenIssuedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ApiClientUsage {
  client?: PartnerApiClient;
  range?: {
    days?: number;
    fromDay?: string;
    toDay?: string;
  };
  summary?: {
    requests?: number;
    clientErrors?: number;
    serverErrors?: number;
    totalErrors?: number;
    totalDurationMs?: number;
    averageDurationMs?: number;
  };
  daily?: {
    day?: string;
    requests?: number;
    clientErrors?: number;
    serverErrors?: number;
    totalDurationMs?: number;
  }[];
}

export interface OAuthToken {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
}

export interface OutboundWebhook {
  id?: string;
  name?: string;
  url?: string;
  events?: string[];
  active?: boolean;
  secretPreview?: string | null;
  lastDeliveryAt?: string | null;
  lastSuccessAt?: string | null;
  lastFailureAt?: string | null;
  failureCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface OutboundWebhookAttempt {
  attempt?: number;
  at?: string;
  statusCode?: number | null;
  durationMs?: number;
  error?: string | null;
}

export interface OutboundWebhookDelivery {
  id?: string;
  webhook?: {
    id?: string;
    name?: string;
    url?: string;
  };
  eventId?: string;
  eventType?: string;
  payload?: Record<string, unknown>;
  status?: "pending" | "processing" | "retrying" | "delivered" | "dead_letter";
  attempts?: number;
  maxAttempts?: number;
  nextAttemptAt?: string | null;
  lastAttemptAt?: string | null;
  deliveredAt?: string | null;
  lastStatusCode?: number | null;
  lastError?: string | null;
  attemptsLog?: OutboundWebhookAttempt[];
}

export interface PromoCodeInput {
  code: string;
  description?: string;
  discountType: "percentage" | "fixed";
  value: number;
  currency: "USD" | "ZiG";
  minSpendMinor?: number;
  maxDiscountMinor?: number;
  usageLimit?: number;
  perUserLimit?: number;
  firstBookingOnly?: boolean;
  validFrom?: string;
  validUntil?: string;
  appliesToTours?: string[];
  active?: boolean;
}

export interface SettlementImport {
  provider: "stripe" | "paynow";
  periodStart: string;
  periodEnd: string;
  source?: string;
  entries: {
    providerTransactionId: string;
    type: "payment" | "refund" | "payout";
    amountMinor: number;
    currency: "USD" | "ZiG";
    status: "settled" | "pending" | "reversed" | "failed";
    occurredAt: string;
    feeMinor?: number;
    reference?: string;
  }[];
}

export type LegalDocumentKind = "privacy_policy" | "terms_of_service" | "refund_policy" | "partner_agreement_template" | "park_fee_notice";

export interface PublicLegalDocument {
  kind: LegalDocumentKind;
  title: string;
  version: string;
  effectiveAt: string;
  publishedAt: string | null;
  /** SHA-256 hex digest of the resolved Markdown body */
  checksum: string;
  /** Sanitised HTML rendered from the resolved Markdown body */
  content: string;
  /** Optional structured data attached to the document */
  data?: Record<string, unknown> | null;
}

export interface LegalDocument {
  id?: string;
  kind?: LegalDocumentKind;
  version?: string;
  status?: "draft" | "published" | "retired";
  effectiveAt?: string;
  publishedAt?: string | null;
  retiredAt?: string | null;
  checksum?: string | null;
  bodyMarkdown?: string;
  data?: Record<string, unknown> | null;
  publishedBy?: string | null;
  retiredBy?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
}

export interface LegalDocumentListResponse {
  status?: string;
  documents?: {
    results?: LegalDocument[];
    page?: number;
    limit?: number;
    totalPages?: number;
    totalResults?: number;
  };
}

export interface LegalDocumentResponse {
  status?: string;
  document?: LegalDocument;
}

export interface PublicLegalListResponse {
  status?: string;
  documents?: PublicLegalDocument[];
}

export interface PublicLegalDocumentResponse {
  status?: string;
  document?: PublicLegalDocument;
}

export interface LegalDocumentCreateRequest {
  kind: LegalDocumentKind;
  version: string;
  effectiveAt: string;
  bodyMarkdown: string;
  data?: Record<string, unknown> | null;
}

export interface LegalDocumentUpdateRequest {
  effectiveAt?: string;
  bodyMarkdown?: string;
  data?: Record<string, unknown> | null;
}

export interface PolicyAcceptanceRequest {
  kind: "privacy_policy" | "terms_of_service" | "refund_policy" | "park_fee_notice";
  version: string;
  /** Optional client-observed SHA-256 checksum of the current version */
  checksum?: string;
  context: "account_creation" | "checkout" | "operator_submission";
  /** Required when context is operator_submission */
  operatorId?: string;
  source?: "web" | "mobile" | "api";
}

export interface PolicyAcceptance {
  id?: string;
  kind?: LegalDocumentKind;
  version?: string;
  checksum?: string;
  context?: "account_creation" | "checkout" | "operator_submission";
  subjectType?: "user" | "operator" | "guest_contact";
  userId?: string | null;
  operatorId?: string | null;
  acceptedAt?: string;
  source?: "web" | "mobile" | "api" | "admin" | "system";
}

export interface PolicyAcceptanceResponse {
  status?: string;
  acceptance?: PolicyAcceptance;
}

export interface PlatformSettings {
  id?: string;
  legalName?: string;
  tradingName?: string;
  website?: string;
  supportWhatsApp?: string;
  supportEmail?: string;
  dpoContact?: {
    name?: string | null;
    email?: string;
    phone?: string | null;
  };
  businessHours?: {
    timezone?: "Africa/Harare";
    schedule?: {
      dayOfWeek?: number;
      open?: string;
      close?: string;
    }[];
  };
  authorisedSignatory?: {
    name?: string;
    title?: string;
  };
  updatedBy?: string | null;
}

export interface PlatformSettingsUpdateRequest {
  legalName: string;
  tradingName: string;
  website: string;
  supportWhatsApp: string;
  supportEmail: string;
  dpoContact: {
    name?: string | null;
    email: string;
    phone?: string | null;
  };
  businessHours: {
    timezone?: "Africa/Harare";
    schedule: {
      dayOfWeek: number;
      open: string;
      close: string;
    }[];
  };
  authorisedSignatory: {
    name: string;
    title: string;
  };
}

export interface PlatformSettingsResponse {
  status?: string;
  settings?: PlatformSettings;
}

export interface NotificationPreferences {
  /** Booking created/confirmed/cancelled/refunded emails */
  bookingUpdates?: boolean;
  /** Departure reminder emails */
  reminders?: boolean;
  /** Post-trip review-request emails */
  reviewRequests?: boolean;
  /** Opt in to SMS delivery (default false) */
  sms?: boolean;
  /** Opt in to WhatsApp delivery (default false) */
  whatsapp?: boolean;
}

export interface PaymentInput {
  booking: string;
  provider: "stripe" | "paynow";
  method?: "card" | "ecocash" | "onemoney" | "innbucks" | "paynow" | "other";
  /** Required for ecocash and onemoney mobile-money prompts */
  phone?: string;
  returnUrl?: string;
}

export interface Payment {
  id?: string;
  reference?: string;
  booking?: (string | Booking);
  user?: string;
  provider?: "stripe" | "paynow";
  method?: "card" | "ecocash" | "onemoney" | "innbucks" | "paynow" | "other";
  currency?: "USD" | "ZiG";
  amountMinor?: number;
  receivedAmountMinor?: number;
  refundedAmountMinor?: number;
  /** Amount reserved for pending refunds and unavailable to future refund requests */
  reservedRefundMinor?: number;
  capturedAmountMinor?: number;
  status?: "requires_payment" | "requires_action" | "processing" | "requires_capture" | "requires_reconciliation" | "succeeded" | "failed" | "cancelled" | "partially_refunded" | "refunded";
  active?: boolean;
  captureMethod?: "automatic" | "manual";
  providerPaymentId?: string | null;
  providerChargeId?: string | null;
  providerReference?: string | null;
  providerStatus?: string | null;
  pollUrl?: string | null;
  redirectUrl?: string | null;
  instructions?: string | null;
  /** InnBucks authorization code returned by Paynow express checkout */
  authorizationCode?: string | null;
  /** Expiry of the InnBucks authorization code, in Paynow's display format */
  authorizationExpires?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  lastSyncedAt?: string | null;
  paidAt?: string | null;
  failedAt?: string | null;
  cancelledAt?: string | null;
  refundedAt?: string | null;
}

export interface RefundInput {
  /** Defaults to the remaining refundable amount */
  amountMinor?: number;
  reason?: string;
  /** Allow an admin to refund beyond the cancellation policy */
  overridePolicy?: boolean;
}

export interface Refund {
  id?: string;
  reference?: string;
  payment?: string;
  booking?: string;
  user?: string;
  provider?: "stripe" | "paynow" | "manual";
  currency?: "USD" | "ZiG";
  amountMinor?: number;
  status?: "pending" | "requires_reconciliation" | "succeeded" | "failed";
  trigger?: "operator" | "cancellation" | "late_payment" | "chargeback";
  reason?: string | null;
  overridePolicy?: boolean;
  manual?: boolean;
  /** Bank or payment-provider reference supplied when an operator completes a manual refund */
  evidenceReference?: string | null;
  providerRefundId?: string | null;
  providerStatus?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  processedAt?: string | null;
}

export interface PayoutInput {
  recipient: string;
  amountMinor: number;
  currency: "USD" | "ZiG";
  provider: "stripe_connect" | "paynow" | "manual";
  /** Stripe connected account id for stripe_connect payouts */
  providerAccountId?: string;
  booking?: string;
  reference?: string;
  notes?: string;
}

export interface Payout {
  id?: string;
  reference?: string;
  recipient?: (string | User);
  booking?: string | null;
  amountMinor?: number;
  /** Cumulative amount of the transfer reversed by the provider */
  reversedAmountMinor?: number;
  currency?: "USD" | "ZiG";
  provider?: "stripe_connect" | "paynow" | "manual";
  providerAccountId?: string | null;
  providerTransferId?: string | null;
  status?: "pending" | "processing" | "paid" | "partially_reversed" | "failed";
  referenceNote?: string | null;
  notes?: string | null;
  failureReason?: string | null;
  processedAt?: string | null;
}

export interface LedgerEntry {
  id?: string;
  dedupeKey?: string;
  type?: "charge" | "refund" | "payout" | "adjustment" | "provider_fee" | "promo_discount" | "gift_card_issue" | "gift_card_purchase" | "gift_card_reversal" | "gift_card_redeem" | "gift_card_refund" | "gift_card_void";
  direction?: "in" | "out";
  account?: "platform_cash" | "operator_payable" | "customer_refund" | "operator_payout" | "gift_card_liability" | "promo_discount";
  amountMinor?: number;
  currency?: "USD" | "ZiG";
  payment?: string | null;
  booking?: string | null;
  refund?: string | null;
  payout?: string | null;
  description?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface LedgerTotals {
  currency?: string;
  chargesMinor?: number;
  refundsMinor?: number;
  payoutsMinor?: number;
  adjustmentsInMinor?: number;
  adjustmentsOutMinor?: number;
  netMinor?: number;
}

export interface ConsentUpdateRequest {
  granted: boolean;
}

export interface ConsentHistoryEntry {
  status?: "granted" | "withdrawn";
  policyVersion?: string;
  source?: string;
  at?: string;
}

export interface ConsentRecord {
  purpose?: "marketing_email" | "marketing_sms" | "marketing_whatsapp";
  status?: "granted" | "withdrawn";
  policyVersion?: string;
  source?: string | null;
  grantedAt?: string | null;
  withdrawnAt?: string | null;
  updatedAt?: string | null;
  history?: ConsentHistoryEntry[];
}

export interface ConsentListResponse {
  status?: string;
  policyVersion?: string;
  consents?: ConsentRecord[];
}

export interface ConsentResponse {
  status?: string;
  consent?: ConsentRecord;
}

export interface PrivacyErasureRequest {
  currentPassword: string;
  mfaCode?: string;
  reason?: string;
  confirm: true;
}

export interface PrivacyRequest {
  id?: string;
  user?: (string | Record<string, unknown>);
  type?: "access" | "erasure";
  status?: "pending" | "completed" | "rejected" | "cancelled";
  reason?: string | null;
  requestedAt?: string;
  dueAt?: string;
  expireAt?: string;
  decision?: "approved" | "rejected";
  decisionNote?: string | null;
  processedBy?: (string | Record<string, unknown>);
  processedAt?: string | null;
  completedAt?: string | null;
  exportFormatVersion?: string | null;
  outcome?: Record<string, unknown> | null;
}

export interface PrivacyRequestResponse {
  status?: string;
  request?: PrivacyRequest;
}

export interface PrivacyRequestListResponse {
  status?: string;
  requests?: {
    results?: PrivacyRequest[];
    page?: number;
    limit?: number;
    totalPages?: number;
    totalResults?: number;
  };
}

export interface PrivacyExport {
  generatedAt?: string;
  formatVersion?: string;
  subjectId?: string;
  account?: Record<string, unknown>;
  profile?: Record<string, unknown> | null;
  bookings?: Record<string, unknown>[];
  payments?: Record<string, unknown>[];
  refunds?: Record<string, unknown>[];
  invoices?: Record<string, unknown>[];
  creditNotes?: Record<string, unknown>[];
  payouts?: Record<string, unknown>[];
  payoutAccounts?: Record<string, unknown>[];
  reviews?: Record<string, unknown>[];
  reviewReports?: Record<string, unknown>[];
  favourites?: Record<string, unknown>[];
  wishlists?: Record<string, unknown>[];
  itineraries?: Record<string, unknown>[];
  recentlyViewed?: Record<string, unknown>[];
  guideProfile?: Record<string, unknown> | null;
  notifications?: Record<string, unknown>[];
  announcementDeliveries?: Record<string, unknown>[];
  depositSchedules?: Record<string, unknown>[];
  promoRedemptions?: Record<string, unknown>[];
  approvalRequests?: Record<string, unknown>[];
  supportTickets?: Record<string, unknown>[];
  supportMessages?: Record<string, unknown>[];
  consents?: ConsentListResponse;
  privacyRequests?: Record<string, unknown>[];
  sessions?: Record<string, unknown>[];
  mfa?: Record<string, unknown> | null;
  auditEvents?: Record<string, unknown>[];
}

export interface PrivacyAccessResponse {
  status?: string;
  request?: PrivacyRequest;
  data?: PrivacyExport;
}

