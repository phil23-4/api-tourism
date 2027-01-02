// Generated from docs/openapi.json by scripts/generate-sdk.js.
// Run `yarn openapi:generate && yarn sdk:generate` after changing routes or docs.
/* eslint-disable */

import type * as Schema from './schema';

export const DEFAULT_BASE_URL = "http://localhost:3000/v1";

export type RequestMediaType = 'json' | 'multipart' | 'form';

export interface RequestArgs {
  path?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, string | undefined>;
  body?: unknown;
  mediaType?: RequestMediaType;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  accessToken?: string | (() => string | undefined | Promise<string | undefined>);
}

export interface ApiClientErrorInit {
  code: string;
  message: string;
  details?: unknown;
  body?: unknown;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly body?: unknown;

  constructor(status: number, init: ApiClientErrorInit) {
    super(init.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = init.code;
    this.details = init.details;
    this.body = init.body;
  }
}

const queryEntries = (value: unknown, prefix: string, entries: string[]): void => {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item) => queryEntries(item, prefix + '[]', entries));
    return;
  }
  if (value instanceof Date) {
    entries.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(value.toISOString()));
    return;
  }
  if (typeof value === 'object') {
    Object.entries(value as Record<string, unknown>).forEach(([key, nested]) => {
      queryEntries(nested, prefix + '[' + key + ']', entries);
    });
    return;
  }
  entries.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(String(value)));
};

const buildQuery = (query?: Record<string, unknown>): string => {
  if (!query) return '';
  const entries: string[] = [];
  Object.entries(query).forEach(([key, value]) => queryEntries(value, key, entries));
  return entries.join('&');
};

const serializeBody = (
  body: unknown,
  mediaType: RequestMediaType
): { body: BodyInit; contentType: string } | null => {
  if (body === undefined) return null;
  if (mediaType === 'multipart') {
    const form = new FormData();
    const appendValue = (key: string, value: unknown): void => {
      if (value === undefined || value === null) return;
      if (Array.isArray(value)) {
        value.forEach((item) => appendValue(key, item));
        return;
      }
      if (typeof value === 'object' && !(value instanceof Blob)) {
        form.append(key, JSON.stringify(value));
        return;
      }
      if (value instanceof Blob) form.append(key, value);
      else form.append(key, String(value));
    };
    Object.entries(body as Record<string, unknown>).forEach(([key, value]) => appendValue(key, value));
    return { body: form, contentType: '' };
  }
  if (mediaType === 'form') {
    const form = new URLSearchParams();
    Object.entries(body as Record<string, unknown>).forEach(([key, value]) => {
      if (value !== undefined && value !== null) form.append(key, String(value));
    });
    return { body: form, contentType: 'application/x-www-form-urlencoded' };
  }
  return { body: JSON.stringify(body), contentType: 'application/json' };
};

export const createClient = (options: ApiClientOptions = {}) => {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('No fetch implementation available; pass options.fetch');
  }

  const resolveToken = async (): Promise<string | undefined> => {
    const token = options.accessToken;
    if (typeof token === 'function') return token();
    return token;
  };

  const request = async <T>(method: string, path: string, args: RequestArgs = {}): Promise<T> => {
    const resolvedPath = path.replace(/\{([^}]+)\}/g, (_match, name: string) => {
      const value = args.path ? args.path[name] : undefined;
      if (value === undefined || value === null || value === '') {
        throw new Error('Missing required path parameter: ' + name);
      }
      return encodeURIComponent(String(value));
    });
    const query = buildQuery(args.query);
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      ...(options.headers ?? {}),
    };
    Object.entries(args.headers ?? {}).forEach(([key, value]) => {
      if (value !== undefined) headers[key] = value;
    });
    const token = await resolveToken();
    if (token && !headers.Authorization) headers.Authorization = 'Bearer ' + token;
    const serialized = serializeBody(args.body, args.mediaType ?? 'json');
    let body: BodyInit | undefined;
    if (serialized) {
      body = serialized.body;
      if (serialized.contentType && !headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = serialized.contentType;
      }
    }
    const response = await fetchImpl(baseUrl + resolvedPath + (query ? '?' + query : ''), {
      method,
      headers,
      body,
    });
    const contentType = response.headers.get('content-type') ?? '';
    const text = response.status === 204 || response.status === 205 ? '' : await response.text();
    let payload: unknown;
    if (text) {
      if (contentType.includes('json')) {
        try {
          payload = JSON.parse(text);
        } catch (_error) {
          payload = text;
        }
      } else {
        payload = text;
      }
    }
    if (!response.ok) {
      const source = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
      const nested =
        source.error && typeof source.error === 'object' ? (source.error as Record<string, unknown>) : {};
      const fallbackMessage =
        typeof payload === 'string' && payload
          ? payload
          : response.statusText || 'Request failed with status ' + String(response.status);
      throw new ApiClientError(response.status, {
        code: String(nested.code ?? source.errorCode ?? 'HTTP_' + String(response.status)),
        message: String(nested.message ?? source.message ?? fallbackMessage),
        details: nested.details ?? source.details,
        body: payload,
      });
    }
    return payload as T;
  };

  return {
    request,
    getAdminBulkOperations: (args?: GetAdminBulkOperationsRequest): Promise<GetAdminBulkOperationsResponse> => request<GetAdminBulkOperationsResponse>('GET', '/admin/bulk-operations', args),
    postAdminBulkOperations: (args: PostAdminBulkOperationsRequest): Promise<PostAdminBulkOperationsResponse> => request<PostAdminBulkOperationsResponse>('POST', '/admin/bulk-operations', args),
    getAdminBulkOperationsActions: (): Promise<GetAdminBulkOperationsActionsResponse> => request<GetAdminBulkOperationsActionsResponse>('GET', '/admin/bulk-operations/actions'),
    getAdminBulkOperationsByOperationId: (args: GetAdminBulkOperationsByOperationIdRequest): Promise<GetAdminBulkOperationsByOperationIdResponse> => request<GetAdminBulkOperationsByOperationIdResponse>('GET', '/admin/bulk-operations/{operationId}', args),
    postAdminBulkOperationsByOperationIdRetry: (args: PostAdminBulkOperationsByOperationIdRetryRequest): Promise<PostAdminBulkOperationsByOperationIdRetryResponse> => request<PostAdminBulkOperationsByOperationIdRetryResponse>('POST', '/admin/bulk-operations/{operationId}/retry', args),
    postAdminBulkOperationsByOperationIdCancel: (args: PostAdminBulkOperationsByOperationIdCancelRequest): Promise<PostAdminBulkOperationsByOperationIdCancelResponse> => request<PostAdminBulkOperationsByOperationIdCancelResponse>('POST', '/admin/bulk-operations/{operationId}/cancel', args),
    getAdminApprovals: (args?: GetAdminApprovalsRequest): Promise<GetAdminApprovalsResponse> => request<GetAdminApprovalsResponse>('GET', '/admin/approvals', args),
    getAdminApprovalsByApprovalId: (args: GetAdminApprovalsByApprovalIdRequest): Promise<GetAdminApprovalsByApprovalIdResponse> => request<GetAdminApprovalsByApprovalIdResponse>('GET', '/admin/approvals/{approvalId}', args),
    postAdminApprovalsByApprovalIdApprove: (args: PostAdminApprovalsByApprovalIdApproveRequest): Promise<PostAdminApprovalsByApprovalIdApproveResponse> => request<PostAdminApprovalsByApprovalIdApproveResponse>('POST', '/admin/approvals/{approvalId}/approve', args),
    postAdminApprovalsByApprovalIdReject: (args: PostAdminApprovalsByApprovalIdRejectRequest): Promise<PostAdminApprovalsByApprovalIdRejectResponse> => request<PostAdminApprovalsByApprovalIdRejectResponse>('POST', '/admin/approvals/{approvalId}/reject', args),
    getAdminExportsExporters: (): Promise<GetAdminExportsExportersResponse> => request<GetAdminExportsExportersResponse>('GET', '/admin/exports/exporters'),
    getAdminExports: (args?: GetAdminExportsRequest): Promise<GetAdminExportsResponse> => request<GetAdminExportsResponse>('GET', '/admin/exports', args),
    postAdminExports: (args: PostAdminExportsRequest): Promise<PostAdminExportsResponse> => request<PostAdminExportsResponse>('POST', '/admin/exports', args),
    getAdminExportsByExportId: (args: GetAdminExportsByExportIdRequest): Promise<GetAdminExportsByExportIdResponse> => request<GetAdminExportsByExportIdResponse>('GET', '/admin/exports/{exportId}', args),
    getAdminExportsByExportIdDownload: (args: GetAdminExportsByExportIdDownloadRequest): Promise<GetAdminExportsByExportIdDownloadResponse> => request<GetAdminExportsByExportIdDownloadResponse>('GET', '/admin/exports/{exportId}/download', args),
    postAdminNotificationOutboxByNotificationIdRetry: (args: PostAdminNotificationOutboxByNotificationIdRetryRequest): Promise<PostAdminNotificationOutboxByNotificationIdRetryResponse> => request<PostAdminNotificationOutboxByNotificationIdRetryResponse>('POST', '/admin/notification-outbox/{notificationId}/retry', args),
    postAdminSupportTicketsByTicketIdReply: (args: PostAdminSupportTicketsByTicketIdReplyRequest): Promise<PostAdminSupportTicketsByTicketIdReplyResponse> => request<PostAdminSupportTicketsByTicketIdReplyResponse>('POST', '/admin/support-tickets/{ticketId}/reply', args),
    postAdminWebhooksByWebhookEventIdReplay: (args: PostAdminWebhooksByWebhookEventIdReplayRequest): Promise<PostAdminWebhooksByWebhookEventIdReplayResponse> => request<PostAdminWebhooksByWebhookEventIdReplayResponse>('POST', '/admin/webhooks/{webhookEventId}/replay', args),
    postAdminDeletionBatchesByBatchIdRestore: (args: PostAdminDeletionBatchesByBatchIdRestoreRequest): Promise<PostAdminDeletionBatchesByBatchIdRestoreResponse> => request<PostAdminDeletionBatchesByBatchIdRestoreResponse>('POST', '/admin/deletion-batches/{batchId}/restore', args),
    postAdminDeletionBatchesByBatchIdPurge: (args: PostAdminDeletionBatchesByBatchIdPurgeRequest): Promise<PostAdminDeletionBatchesByBatchIdPurgeResponse> => request<PostAdminDeletionBatchesByBatchIdPurgeResponse>('POST', '/admin/deletion-batches/{batchId}/purge', args),
    getAdminMedia: (args?: GetAdminMediaRequest): Promise<GetAdminMediaResponse> => request<GetAdminMediaResponse>('GET', '/admin/media', args),
    postAdminMedia: (args: PostAdminMediaRequest): Promise<PostAdminMediaResponse> => request<PostAdminMediaResponse>('POST', '/admin/media', { ...(args ?? {}), mediaType: 'multipart' }),
    postAdminMediaCleanup: (args?: PostAdminMediaCleanupRequest): Promise<PostAdminMediaCleanupResponse> => request<PostAdminMediaCleanupResponse>('POST', '/admin/media/cleanup', args),
    getAdminMediaByAssetId: (args: GetAdminMediaByAssetIdRequest): Promise<GetAdminMediaByAssetIdResponse> => request<GetAdminMediaByAssetIdResponse>('GET', '/admin/media/{assetId}', args),
    patchAdminMediaByAssetId: (args: PatchAdminMediaByAssetIdRequest): Promise<PatchAdminMediaByAssetIdResponse> => request<PatchAdminMediaByAssetIdResponse>('PATCH', '/admin/media/{assetId}', args),
    deleteAdminMediaByAssetId: (args: DeleteAdminMediaByAssetIdRequest): Promise<DeleteAdminMediaByAssetIdResponse> => request<DeleteAdminMediaByAssetIdResponse>('DELETE', '/admin/media/{assetId}', args),
    postAdminMediaByAssetIdAttach: (args: PostAdminMediaByAssetIdAttachRequest): Promise<PostAdminMediaByAssetIdAttachResponse> => request<PostAdminMediaByAssetIdAttachResponse>('POST', '/admin/media/{assetId}/attach', args),
    deleteAdminMediaByAssetIdReferencesByReferenceId: (args: DeleteAdminMediaByAssetIdReferencesByReferenceIdRequest): Promise<DeleteAdminMediaByAssetIdReferencesByReferenceIdResponse> => request<DeleteAdminMediaByAssetIdReferencesByReferenceIdResponse>('DELETE', '/admin/media/{assetId}/references/{referenceId}', args),
    getAdminNotificationTemplates: (): Promise<GetAdminNotificationTemplatesResponse> => request<GetAdminNotificationTemplatesResponse>('GET', '/admin/notification-templates'),
    postAdminNotificationTemplates: (args: PostAdminNotificationTemplatesRequest): Promise<PostAdminNotificationTemplatesResponse> => request<PostAdminNotificationTemplatesResponse>('POST', '/admin/notification-templates', args),
    getAdminNotificationTemplatesByTemplateId: (args: GetAdminNotificationTemplatesByTemplateIdRequest): Promise<GetAdminNotificationTemplatesByTemplateIdResponse> => request<GetAdminNotificationTemplatesByTemplateIdResponse>('GET', '/admin/notification-templates/{templateId}', args),
    patchAdminNotificationTemplatesByTemplateId: (args: PatchAdminNotificationTemplatesByTemplateIdRequest): Promise<PatchAdminNotificationTemplatesByTemplateIdResponse> => request<PatchAdminNotificationTemplatesByTemplateIdResponse>('PATCH', '/admin/notification-templates/{templateId}', args),
    postAdminNotificationTemplatesByTemplateIdPublish: (args: PostAdminNotificationTemplatesByTemplateIdPublishRequest): Promise<PostAdminNotificationTemplatesByTemplateIdPublishResponse> => request<PostAdminNotificationTemplatesByTemplateIdPublishResponse>('POST', '/admin/notification-templates/{templateId}/publish', args),
    postAdminNotificationTemplatesByTemplateIdArchive: (args: PostAdminNotificationTemplatesByTemplateIdArchiveRequest): Promise<PostAdminNotificationTemplatesByTemplateIdArchiveResponse> => request<PostAdminNotificationTemplatesByTemplateIdArchiveResponse>('POST', '/admin/notification-templates/{templateId}/archive', args),
    postAdminNotificationTemplatesByTemplateIdPreview: (args: PostAdminNotificationTemplatesByTemplateIdPreviewRequest): Promise<PostAdminNotificationTemplatesByTemplateIdPreviewResponse> => request<PostAdminNotificationTemplatesByTemplateIdPreviewResponse>('POST', '/admin/notification-templates/{templateId}/preview', args),
    postAdminNotificationTemplatesByTemplateIdResend: (args: PostAdminNotificationTemplatesByTemplateIdResendRequest): Promise<PostAdminNotificationTemplatesByTemplateIdResendResponse> => request<PostAdminNotificationTemplatesByTemplateIdResendResponse>('POST', '/admin/notification-templates/{templateId}/resend', args),
    getAdminAnnouncements: (): Promise<GetAdminAnnouncementsResponse> => request<GetAdminAnnouncementsResponse>('GET', '/admin/announcements'),
    postAdminAnnouncements: (args: PostAdminAnnouncementsRequest): Promise<PostAdminAnnouncementsResponse> => request<PostAdminAnnouncementsResponse>('POST', '/admin/announcements', args),
    getAdminAnnouncementsByAnnouncementId: (args: GetAdminAnnouncementsByAnnouncementIdRequest): Promise<GetAdminAnnouncementsByAnnouncementIdResponse> => request<GetAdminAnnouncementsByAnnouncementIdResponse>('GET', '/admin/announcements/{announcementId}', args),
    patchAdminAnnouncementsByAnnouncementId: (args: PatchAdminAnnouncementsByAnnouncementIdRequest): Promise<PatchAdminAnnouncementsByAnnouncementIdResponse> => request<PatchAdminAnnouncementsByAnnouncementIdResponse>('PATCH', '/admin/announcements/{announcementId}', args),
    getAdminAnnouncementsByAnnouncementIdPreview: (args: GetAdminAnnouncementsByAnnouncementIdPreviewRequest): Promise<GetAdminAnnouncementsByAnnouncementIdPreviewResponse> => request<GetAdminAnnouncementsByAnnouncementIdPreviewResponse>('GET', '/admin/announcements/{announcementId}/preview', args),
    postAdminAnnouncementsByAnnouncementIdSend: (args: PostAdminAnnouncementsByAnnouncementIdSendRequest): Promise<PostAdminAnnouncementsByAnnouncementIdSendResponse> => request<PostAdminAnnouncementsByAnnouncementIdSendResponse>('POST', '/admin/announcements/{announcementId}/send', args),
    postAdminAnnouncementsByAnnouncementIdCancel: (args: PostAdminAnnouncementsByAnnouncementIdCancelRequest): Promise<PostAdminAnnouncementsByAnnouncementIdCancelResponse> => request<PostAdminAnnouncementsByAnnouncementIdCancelResponse>('POST', '/admin/announcements/{announcementId}/cancel', args),
    getAuthSessions: (): Promise<GetAuthSessionsResponse> => request<GetAuthSessionsResponse>('GET', '/auth/sessions'),
    deleteAuthSessions: (args?: DeleteAuthSessionsRequest): Promise<DeleteAuthSessionsResponse> => request<DeleteAuthSessionsResponse>('DELETE', '/auth/sessions', args),
    deleteAuthSessionsBySessionId: (args: DeleteAuthSessionsBySessionIdRequest): Promise<DeleteAuthSessionsBySessionIdResponse> => request<DeleteAuthSessionsBySessionIdResponse>('DELETE', '/auth/sessions/{sessionId}', args),
    patchUsersByUserIdRole: (args: PatchUsersByUserIdRoleRequest): Promise<PatchUsersByUserIdRoleResponse> => request<PatchUsersByUserIdRoleResponse>('PATCH', '/users/{userId}/role', args),
    postUsersByUserIdResetPassword: (args: PostUsersByUserIdResetPasswordRequest): Promise<PostUsersByUserIdResetPasswordResponse> => request<PostUsersByUserIdResetPasswordResponse>('POST', '/users/{userId}/reset-password', args),
    getUsersByUserIdSessions: (args: GetUsersByUserIdSessionsRequest): Promise<GetUsersByUserIdSessionsResponse> => request<GetUsersByUserIdSessionsResponse>('GET', '/users/{userId}/sessions', args),
    deleteUsersByUserIdSessions: (args: DeleteUsersByUserIdSessionsRequest): Promise<DeleteUsersByUserIdSessionsResponse> => request<DeleteUsersByUserIdSessionsResponse>('DELETE', '/users/{userId}/sessions', args),
    deleteUsersByUserIdSessionsBySessionId: (args: DeleteUsersByUserIdSessionsBySessionIdRequest): Promise<DeleteUsersByUserIdSessionsBySessionIdResponse> => request<DeleteUsersByUserIdSessionsBySessionIdResponse>('DELETE', '/users/{userId}/sessions/{sessionId}', args),
    postReviewsByReviewIdReport: (args: PostReviewsByReviewIdReportRequest): Promise<PostReviewsByReviewIdReportResponse> => request<PostReviewsByReviewIdReportResponse>('POST', '/reviews/{reviewId}/report', args),
    getReviewsReports: (args?: GetReviewsReportsRequest): Promise<GetReviewsReportsResponse> => request<GetReviewsReportsResponse>('GET', '/reviews/reports', args),
    patchReviewsReportsByReportId: (args: PatchReviewsReportsByReportIdRequest): Promise<PatchReviewsReportsByReportIdResponse> => request<PatchReviewsReportsByReportIdResponse>('PATCH', '/reviews/reports/{reportId}', args),
    patchReviewsByReviewIdStatus: (args: PatchReviewsByReviewIdStatusRequest): Promise<PatchReviewsByReviewIdStatusResponse> => request<PatchReviewsByReviewIdStatusResponse>('PATCH', '/reviews/{reviewId}/status', args),
    getAdminSummary: (): Promise<GetAdminSummaryResponse> => request<GetAdminSummaryResponse>('GET', '/admin/summary'),
    getAdminOverview: (): Promise<GetAdminOverviewResponse> => request<GetAdminOverviewResponse>('GET', '/admin/overview'),
    getAdminNotifications: (args?: GetAdminNotificationsRequest): Promise<GetAdminNotificationsResponse> => request<GetAdminNotificationsResponse>('GET', '/admin/notifications', args),
    postPayoutAccountsOnboarding: (args?: PostPayoutAccountsOnboardingRequest): Promise<PostPayoutAccountsOnboardingResponse> => request<PostPayoutAccountsOnboardingResponse>('POST', '/payout-accounts/onboarding', args),
    getPayoutAccountsMe: (): Promise<GetPayoutAccountsMeResponse> => request<GetPayoutAccountsMeResponse>('GET', '/payout-accounts/me'),
    getPayoutAccounts: (args?: GetPayoutAccountsRequest): Promise<GetPayoutAccountsResponse> => request<GetPayoutAccountsResponse>('GET', '/payout-accounts', args),
    getPayoutAccountsByAccountId: (args: GetPayoutAccountsByAccountIdRequest): Promise<GetPayoutAccountsByAccountIdResponse> => request<GetPayoutAccountsByAccountIdResponse>('GET', '/payout-accounts/{accountId}', args),
    postPayoutAccountsByAccountIdOnboardingLink: (args: PostPayoutAccountsByAccountIdOnboardingLinkRequest): Promise<PostPayoutAccountsByAccountIdOnboardingLinkResponse> => request<PostPayoutAccountsByAccountIdOnboardingLinkResponse>('POST', '/payout-accounts/{accountId}/onboarding-link', args),
    postPayoutAccountsByAccountIdSync: (args: PostPayoutAccountsByAccountIdSyncRequest): Promise<PostPayoutAccountsByAccountIdSyncResponse> => request<PostPayoutAccountsByAccountIdSyncResponse>('POST', '/payout-accounts/{accountId}/sync', args),
    getBookings: (args?: GetBookingsRequest): Promise<GetBookingsResponse> => request<GetBookingsResponse>('GET', '/bookings', args),
    postBookings: (args: PostBookingsRequest): Promise<PostBookingsResponse> => request<PostBookingsResponse>('POST', '/bookings', args),
    getBookingsAvailabilityByTourId: (args: GetBookingsAvailabilityByTourIdRequest): Promise<GetBookingsAvailabilityByTourIdResponse> => request<GetBookingsAvailabilityByTourIdResponse>('GET', '/bookings/availability/{tourId}', args),
    getBookingsByBookingId: (args: GetBookingsByBookingIdRequest): Promise<GetBookingsByBookingIdResponse> => request<GetBookingsByBookingIdResponse>('GET', '/bookings/{bookingId}', args),
    postBookingsByBookingIdCancel: (args: PostBookingsByBookingIdCancelRequest): Promise<PostBookingsByBookingIdCancelResponse> => request<PostBookingsByBookingIdCancelResponse>('POST', '/bookings/{bookingId}/cancel', args),
    postBookingsByBookingIdConfirm: (args: PostBookingsByBookingIdConfirmRequest): Promise<PostBookingsByBookingIdConfirmResponse> => request<PostBookingsByBookingIdConfirmResponse>('POST', '/bookings/{bookingId}/confirm', args),
    postBookingsByBookingIdComplete: (args: PostBookingsByBookingIdCompleteRequest): Promise<PostBookingsByBookingIdCompleteResponse> => request<PostBookingsByBookingIdCompleteResponse>('POST', '/bookings/{bookingId}/complete', args),
    postBookingsByBookingIdNoShow: (args: PostBookingsByBookingIdNoShowRequest): Promise<PostBookingsByBookingIdNoShowResponse> => request<PostBookingsByBookingIdNoShowResponse>('POST', '/bookings/{bookingId}/no-show', args),
    getUsersMe: (): Promise<GetUsersMeResponse> => request<GetUsersMeResponse>('GET', '/users/me'),
    getUsersMePermissions: (): Promise<GetUsersMePermissionsResponse> => request<GetUsersMePermissionsResponse>('GET', '/users/me/permissions'),
    getUsersMeReviews: (args?: GetUsersMeReviewsRequest): Promise<GetUsersMeReviewsResponse> => request<GetUsersMeReviewsResponse>('GET', '/users/me/reviews', args),
    postUsersDeactivate: (): Promise<PostUsersDeactivateResponse> => request<PostUsersDeactivateResponse>('POST', '/users/deactivate'),
    postProfiles: (args: PostProfilesRequest): Promise<PostProfilesResponse> => request<PostProfilesResponse>('POST', '/profiles', { ...(args ?? {}), mediaType: 'multipart' }),
    getProfilesByProfileId: (args: GetProfilesByProfileIdRequest): Promise<GetProfilesByProfileIdResponse> => request<GetProfilesByProfileIdResponse>('GET', '/profiles/{profileId}', args),
    patchProfilesByProfileId: (args: PatchProfilesByProfileIdRequest): Promise<PatchProfilesByProfileIdResponse> => request<PatchProfilesByProfileIdResponse>('PATCH', '/profiles/{profileId}', { ...(args ?? {}), mediaType: 'multipart' }),
    deleteProfilesByProfileId: (args: DeleteProfilesByProfileIdRequest): Promise<DeleteProfilesByProfileIdResponse> => request<DeleteProfilesByProfileIdResponse>('DELETE', '/profiles/{profileId}', args),
    getDestinations: (args?: GetDestinationsRequest): Promise<GetDestinationsResponse> => request<GetDestinationsResponse>('GET', '/destinations', args),
    postDestinations: (args: PostDestinationsRequest): Promise<PostDestinationsResponse> => request<PostDestinationsResponse>('POST', '/destinations', { ...(args ?? {}), mediaType: 'multipart' }),
    getDestinationsByDestinationId: (args: GetDestinationsByDestinationIdRequest): Promise<GetDestinationsByDestinationIdResponse> => request<GetDestinationsByDestinationIdResponse>('GET', '/destinations/{destinationId}', args),
    patchDestinationsByDestinationId: (args: PatchDestinationsByDestinationIdRequest): Promise<PatchDestinationsByDestinationIdResponse> => request<PatchDestinationsByDestinationIdResponse>('PATCH', '/destinations/{destinationId}', { ...(args ?? {}), mediaType: 'multipart' }),
    deleteDestinationsByDestinationId: (args: DeleteDestinationsByDestinationIdRequest): Promise<DeleteDestinationsByDestinationIdResponse> => request<DeleteDestinationsByDestinationIdResponse>('DELETE', '/destinations/{destinationId}', args),
    getDestinationsDestinationsWithinByDistanceCenterByLatLngUnitByUnit: (args: GetDestinationsDestinationsWithinByDistanceCenterByLatLngUnitByUnitRequest): Promise<GetDestinationsDestinationsWithinByDistanceCenterByLatLngUnitByUnitResponse> => request<GetDestinationsDestinationsWithinByDistanceCenterByLatLngUnitByUnitResponse>('GET', '/destinations/destinations-within/{distance}/center/{latLng}/unit/{unit}', args),
    getDestinationsDistancesByLatLngUnitByUnit: (args: GetDestinationsDistancesByLatLngUnitByUnitRequest): Promise<GetDestinationsDistancesByLatLngUnitByUnitResponse> => request<GetDestinationsDistancesByLatLngUnitByUnitResponse>('GET', '/destinations/distances/{latLng}/unit/{unit}', args),
    getAttractions: (args?: GetAttractionsRequest): Promise<GetAttractionsResponse> => request<GetAttractionsResponse>('GET', '/attractions', args),
    postAttractions: (args: PostAttractionsRequest): Promise<PostAttractionsResponse> => request<PostAttractionsResponse>('POST', '/attractions', { ...(args ?? {}), mediaType: 'multipart' }),
    getAttractionsByAttractionId: (args: GetAttractionsByAttractionIdRequest): Promise<GetAttractionsByAttractionIdResponse> => request<GetAttractionsByAttractionIdResponse>('GET', '/attractions/{attractionId}', args),
    patchAttractionsByAttractionId: (args: PatchAttractionsByAttractionIdRequest): Promise<PatchAttractionsByAttractionIdResponse> => request<PatchAttractionsByAttractionIdResponse>('PATCH', '/attractions/{attractionId}', { ...(args ?? {}), mediaType: 'multipart' }),
    deleteAttractionsByAttractionId: (args: DeleteAttractionsByAttractionIdRequest): Promise<DeleteAttractionsByAttractionIdResponse> => request<DeleteAttractionsByAttractionIdResponse>('DELETE', '/attractions/{attractionId}', args),
    getAttractionsTop5: (): Promise<GetAttractionsTop5Response> => request<GetAttractionsTop5Response>('GET', '/attractions/top-5'),
    getAttractionsAttractionStats: (): Promise<GetAttractionsAttractionStatsResponse> => request<GetAttractionsAttractionStatsResponse>('GET', '/attractions/attraction-stats'),
    getAttractionsCategories: (): Promise<GetAttractionsCategoriesResponse> => request<GetAttractionsCategoriesResponse>('GET', '/attractions/categories'),
    getAttractionsSlugBySlug: (args: GetAttractionsSlugBySlugRequest): Promise<GetAttractionsSlugBySlugResponse> => request<GetAttractionsSlugBySlugResponse>('GET', '/attractions/slug/{slug}', args),
    getAttractionsAttractionsWithinByDistanceCenterByLatLngUnitByUnit: (args: GetAttractionsAttractionsWithinByDistanceCenterByLatLngUnitByUnitRequest): Promise<GetAttractionsAttractionsWithinByDistanceCenterByLatLngUnitByUnitResponse> => request<GetAttractionsAttractionsWithinByDistanceCenterByLatLngUnitByUnitResponse>('GET', '/attractions/attractions-within/{distance}/center/{latLng}/unit/{unit}', args),
    getAttractionsDistancesByLatLngUnitByUnit: (args: GetAttractionsDistancesByLatLngUnitByUnitRequest): Promise<GetAttractionsDistancesByLatLngUnitByUnitResponse> => request<GetAttractionsDistancesByLatLngUnitByUnitResponse>('GET', '/attractions/distances/{latLng}/unit/{unit}', args),
    getAttractionsByAttractionIdTours: (args: GetAttractionsByAttractionIdToursRequest): Promise<GetAttractionsByAttractionIdToursResponse> => request<GetAttractionsByAttractionIdToursResponse>('GET', '/attractions/{attractionId}/tours', args),
    postAttractionsByAttractionIdTours: (args: PostAttractionsByAttractionIdToursRequest): Promise<PostAttractionsByAttractionIdToursResponse> => request<PostAttractionsByAttractionIdToursResponse>('POST', '/attractions/{attractionId}/tours', { ...(args ?? {}), mediaType: 'multipart' }),
    getAttractionsByAttractionIdReviews: (args: GetAttractionsByAttractionIdReviewsRequest): Promise<GetAttractionsByAttractionIdReviewsResponse> => request<GetAttractionsByAttractionIdReviewsResponse>('GET', '/attractions/{attractionId}/reviews', args),
    postAttractionsByAttractionIdReviews: (args: PostAttractionsByAttractionIdReviewsRequest): Promise<PostAttractionsByAttractionIdReviewsResponse> => request<PostAttractionsByAttractionIdReviewsResponse>('POST', '/attractions/{attractionId}/reviews', args),
    getTours: (args?: GetToursRequest): Promise<GetToursResponse> => request<GetToursResponse>('GET', '/tours', args),
    postTours: (args: PostToursRequest): Promise<PostToursResponse> => request<PostToursResponse>('POST', '/tours', { ...(args ?? {}), mediaType: 'multipart' }),
    getToursByTourId: (args: GetToursByTourIdRequest): Promise<GetToursByTourIdResponse> => request<GetToursByTourIdResponse>('GET', '/tours/{tourId}', args),
    patchToursByTourId: (args: PatchToursByTourIdRequest): Promise<PatchToursByTourIdResponse> => request<PatchToursByTourIdResponse>('PATCH', '/tours/{tourId}', { ...(args ?? {}), mediaType: 'multipart' }),
    deleteToursByTourId: (args: DeleteToursByTourIdRequest): Promise<DeleteToursByTourIdResponse> => request<DeleteToursByTourIdResponse>('DELETE', '/tours/{tourId}', args),
    getToursTop5: (): Promise<GetToursTop5Response> => request<GetToursTop5Response>('GET', '/tours/top-5'),
    getToursTourStats: (): Promise<GetToursTourStatsResponse> => request<GetToursTourStatsResponse>('GET', '/tours/tour-stats'),
    getToursMonthlyPlanByYear: (args: GetToursMonthlyPlanByYearRequest): Promise<GetToursMonthlyPlanByYearResponse> => request<GetToursMonthlyPlanByYearResponse>('GET', '/tours/monthly-plan/{year}', args),
    getToursSlugBySlug: (args: GetToursSlugBySlugRequest): Promise<GetToursSlugBySlugResponse> => request<GetToursSlugBySlugResponse>('GET', '/tours/slug/{slug}', args),
    getToursToursWithinByDistanceCenterByLatLngUnitByUnit: (args: GetToursToursWithinByDistanceCenterByLatLngUnitByUnitRequest): Promise<GetToursToursWithinByDistanceCenterByLatLngUnitByUnitResponse> => request<GetToursToursWithinByDistanceCenterByLatLngUnitByUnitResponse>('GET', '/tours/tours-within/{distance}/center/{latLng}/unit/{unit}', args),
    getToursDistancesByLatLngUnitByUnit: (args: GetToursDistancesByLatLngUnitByUnitRequest): Promise<GetToursDistancesByLatLngUnitByUnitResponse> => request<GetToursDistancesByLatLngUnitByUnitResponse>('GET', '/tours/distances/{latLng}/unit/{unit}', args),
    getToursByTourIdReviews: (args: GetToursByTourIdReviewsRequest): Promise<GetToursByTourIdReviewsResponse> => request<GetToursByTourIdReviewsResponse>('GET', '/tours/{tourId}/reviews', args),
    postToursByTourIdReviews: (args: PostToursByTourIdReviewsRequest): Promise<PostToursByTourIdReviewsResponse> => request<PostToursByTourIdReviewsResponse>('POST', '/tours/{tourId}/reviews', args),
    getReviews: (args?: GetReviewsRequest): Promise<GetReviewsResponse> => request<GetReviewsResponse>('GET', '/reviews', args),
    getReviewsByReviewId: (args: GetReviewsByReviewIdRequest): Promise<GetReviewsByReviewIdResponse> => request<GetReviewsByReviewIdResponse>('GET', '/reviews/{reviewId}', args),
    patchReviewsByReviewId: (args: PatchReviewsByReviewIdRequest): Promise<PatchReviewsByReviewIdResponse> => request<PatchReviewsByReviewIdResponse>('PATCH', '/reviews/{reviewId}', args),
    deleteReviewsByReviewId: (args: DeleteReviewsByReviewIdRequest): Promise<DeleteReviewsByReviewIdResponse> => request<DeleteReviewsByReviewIdResponse>('DELETE', '/reviews/{reviewId}', args),
    getSearchAutocomplete: (args: GetSearchAutocompleteRequest): Promise<GetSearchAutocompleteResponse> => request<GetSearchAutocompleteResponse>('GET', '/search/autocomplete', args),
    getToursByTourIdSimilar: (args: GetToursByTourIdSimilarRequest): Promise<GetToursByTourIdSimilarResponse> => request<GetToursByTourIdSimilarResponse>('GET', '/tours/{tourId}/similar', args),
    getGuides: (args?: GetGuidesRequest): Promise<GetGuidesResponse> => request<GetGuidesResponse>('GET', '/guides', args),
    getGuidesMe: (): Promise<GetGuidesMeResponse> => request<GetGuidesMeResponse>('GET', '/guides/me'),
    putGuidesMe: (args: PutGuidesMeRequest): Promise<PutGuidesMeResponse> => request<PutGuidesMeResponse>('PUT', '/guides/me', args),
    postGuidesMeVerification: (): Promise<PostGuidesMeVerificationResponse> => request<PostGuidesMeVerificationResponse>('POST', '/guides/me/verification'),
    getGuidesByGuideId: (args: GetGuidesByGuideIdRequest): Promise<GetGuidesByGuideIdResponse> => request<GetGuidesByGuideIdResponse>('GET', '/guides/{guideId}', args),
    getAdminGuides: (args?: GetAdminGuidesRequest): Promise<GetAdminGuidesResponse> => request<GetAdminGuidesResponse>('GET', '/admin/guides', args),
    postAdminGuidesByGuideIdVerify: (args: PostAdminGuidesByGuideIdVerifyRequest): Promise<PostAdminGuidesByGuideIdVerifyResponse> => request<PostAdminGuidesByGuideIdVerifyResponse>('POST', '/admin/guides/{guideId}/verify', args),
    postAdminGuidesByGuideIdReject: (args: PostAdminGuidesByGuideIdRejectRequest): Promise<PostAdminGuidesByGuideIdRejectResponse> => request<PostAdminGuidesByGuideIdRejectResponse>('POST', '/admin/guides/{guideId}/reject', args),
    postAdminGuidesByGuideIdSuspend: (args: PostAdminGuidesByGuideIdSuspendRequest): Promise<PostAdminGuidesByGuideIdSuspendResponse> => request<PostAdminGuidesByGuideIdSuspendResponse>('POST', '/admin/guides/{guideId}/suspend', args),
    getUsersMeFavourites: (args?: GetUsersMeFavouritesRequest): Promise<GetUsersMeFavouritesResponse> => request<GetUsersMeFavouritesResponse>('GET', '/users/me/favourites', args),
    postUsersMeFavourites: (args: PostUsersMeFavouritesRequest): Promise<PostUsersMeFavouritesResponse> => request<PostUsersMeFavouritesResponse>('POST', '/users/me/favourites', args),
    deleteUsersMeFavouritesByTargetTypeByTargetId: (args: DeleteUsersMeFavouritesByTargetTypeByTargetIdRequest): Promise<DeleteUsersMeFavouritesByTargetTypeByTargetIdResponse> => request<DeleteUsersMeFavouritesByTargetTypeByTargetIdResponse>('DELETE', '/users/me/favourites/{targetType}/{targetId}', args),
    getUsersMeWishlists: (): Promise<GetUsersMeWishlistsResponse> => request<GetUsersMeWishlistsResponse>('GET', '/users/me/wishlists'),
    postUsersMeWishlists: (args: PostUsersMeWishlistsRequest): Promise<PostUsersMeWishlistsResponse> => request<PostUsersMeWishlistsResponse>('POST', '/users/me/wishlists', args),
    getUsersMeWishlistsByWishlistId: (args: GetUsersMeWishlistsByWishlistIdRequest): Promise<GetUsersMeWishlistsByWishlistIdResponse> => request<GetUsersMeWishlistsByWishlistIdResponse>('GET', '/users/me/wishlists/{wishlistId}', args),
    patchUsersMeWishlistsByWishlistId: (args: PatchUsersMeWishlistsByWishlistIdRequest): Promise<PatchUsersMeWishlistsByWishlistIdResponse> => request<PatchUsersMeWishlistsByWishlistIdResponse>('PATCH', '/users/me/wishlists/{wishlistId}', args),
    deleteUsersMeWishlistsByWishlistId: (args: DeleteUsersMeWishlistsByWishlistIdRequest): Promise<DeleteUsersMeWishlistsByWishlistIdResponse> => request<DeleteUsersMeWishlistsByWishlistIdResponse>('DELETE', '/users/me/wishlists/{wishlistId}', args),
    postUsersMeWishlistsByWishlistIdItems: (args: PostUsersMeWishlistsByWishlistIdItemsRequest): Promise<PostUsersMeWishlistsByWishlistIdItemsResponse> => request<PostUsersMeWishlistsByWishlistIdItemsResponse>('POST', '/users/me/wishlists/{wishlistId}/items', args),
    deleteUsersMeWishlistsByWishlistIdItemsByTargetTypeByTargetId: (args: DeleteUsersMeWishlistsByWishlistIdItemsByTargetTypeByTargetIdRequest): Promise<DeleteUsersMeWishlistsByWishlistIdItemsByTargetTypeByTargetIdResponse> => request<DeleteUsersMeWishlistsByWishlistIdItemsByTargetTypeByTargetIdResponse>('DELETE', '/users/me/wishlists/{wishlistId}/items/{targetType}/{targetId}', args),
    getUsersMeItineraries: (): Promise<GetUsersMeItinerariesResponse> => request<GetUsersMeItinerariesResponse>('GET', '/users/me/itineraries'),
    postUsersMeItineraries: (args: PostUsersMeItinerariesRequest): Promise<PostUsersMeItinerariesResponse> => request<PostUsersMeItinerariesResponse>('POST', '/users/me/itineraries', args),
    getUsersMeItinerariesByItineraryId: (args: GetUsersMeItinerariesByItineraryIdRequest): Promise<GetUsersMeItinerariesByItineraryIdResponse> => request<GetUsersMeItinerariesByItineraryIdResponse>('GET', '/users/me/itineraries/{itineraryId}', args),
    patchUsersMeItinerariesByItineraryId: (args: PatchUsersMeItinerariesByItineraryIdRequest): Promise<PatchUsersMeItinerariesByItineraryIdResponse> => request<PatchUsersMeItinerariesByItineraryIdResponse>('PATCH', '/users/me/itineraries/{itineraryId}', args),
    deleteUsersMeItinerariesByItineraryId: (args: DeleteUsersMeItinerariesByItineraryIdRequest): Promise<DeleteUsersMeItinerariesByItineraryIdResponse> => request<DeleteUsersMeItinerariesByItineraryIdResponse>('DELETE', '/users/me/itineraries/{itineraryId}', args),
    postUsersMeItinerariesByItineraryIdItems: (args: PostUsersMeItinerariesByItineraryIdItemsRequest): Promise<PostUsersMeItinerariesByItineraryIdItemsResponse> => request<PostUsersMeItinerariesByItineraryIdItemsResponse>('POST', '/users/me/itineraries/{itineraryId}/items', args),
    patchUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetId: (args: PatchUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdRequest): Promise<PatchUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdResponse> => request<PatchUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdResponse>('PATCH', '/users/me/itineraries/{itineraryId}/items/{targetType}/{targetId}', args),
    deleteUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetId: (args: DeleteUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdRequest): Promise<DeleteUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdResponse> => request<DeleteUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdResponse>('DELETE', '/users/me/itineraries/{itineraryId}/items/{targetType}/{targetId}', args),
    getUsersMeRecentlyViewed: (args?: GetUsersMeRecentlyViewedRequest): Promise<GetUsersMeRecentlyViewedResponse> => request<GetUsersMeRecentlyViewedResponse>('GET', '/users/me/recently-viewed', args),
    postUsersMeRecentlyViewed: (args: PostUsersMeRecentlyViewedRequest): Promise<PostUsersMeRecentlyViewedResponse> => request<PostUsersMeRecentlyViewedResponse>('POST', '/users/me/recently-viewed', args),
    deleteUsersMeRecentlyViewed: (): Promise<DeleteUsersMeRecentlyViewedResponse> => request<DeleteUsersMeRecentlyViewedResponse>('DELETE', '/users/me/recently-viewed'),
    deleteUsersMeRecentlyViewedByTargetTypeByTargetId: (args: DeleteUsersMeRecentlyViewedByTargetTypeByTargetIdRequest): Promise<DeleteUsersMeRecentlyViewedByTargetTypeByTargetIdResponse> => request<DeleteUsersMeRecentlyViewedByTargetTypeByTargetIdResponse>('DELETE', '/users/me/recently-viewed/{targetType}/{targetId}', args),
    getAdminPromoCodes: (): Promise<GetAdminPromoCodesResponse> => request<GetAdminPromoCodesResponse>('GET', '/admin/promo-codes'),
    postAdminPromoCodes: (args: PostAdminPromoCodesRequest): Promise<PostAdminPromoCodesResponse> => request<PostAdminPromoCodesResponse>('POST', '/admin/promo-codes', args),
    getAdminPromoCodesByPromoCodeId: (args: GetAdminPromoCodesByPromoCodeIdRequest): Promise<GetAdminPromoCodesByPromoCodeIdResponse> => request<GetAdminPromoCodesByPromoCodeIdResponse>('GET', '/admin/promo-codes/{promoCodeId}', args),
    patchAdminPromoCodesByPromoCodeId: (args: PatchAdminPromoCodesByPromoCodeIdRequest): Promise<PatchAdminPromoCodesByPromoCodeIdResponse> => request<PatchAdminPromoCodesByPromoCodeIdResponse>('PATCH', '/admin/promo-codes/{promoCodeId}', args),
    postAdminPromoCodesByPromoCodeIdDeactivate: (args: PostAdminPromoCodesByPromoCodeIdDeactivateRequest): Promise<PostAdminPromoCodesByPromoCodeIdDeactivateResponse> => request<PostAdminPromoCodesByPromoCodeIdDeactivateResponse>('POST', '/admin/promo-codes/{promoCodeId}/deactivate', args),
    getAdminGiftCards: (): Promise<GetAdminGiftCardsResponse> => request<GetAdminGiftCardsResponse>('GET', '/admin/gift-cards'),
    postAdminGiftCards: (args: PostAdminGiftCardsRequest): Promise<PostAdminGiftCardsResponse> => request<PostAdminGiftCardsResponse>('POST', '/admin/gift-cards', args),
    getAdminGiftCardsByGiftCardId: (args: GetAdminGiftCardsByGiftCardIdRequest): Promise<GetAdminGiftCardsByGiftCardIdResponse> => request<GetAdminGiftCardsByGiftCardIdResponse>('GET', '/admin/gift-cards/{giftCardId}', args),
    patchAdminGiftCardsByGiftCardId: (args: PatchAdminGiftCardsByGiftCardIdRequest): Promise<PatchAdminGiftCardsByGiftCardIdResponse> => request<PatchAdminGiftCardsByGiftCardIdResponse>('PATCH', '/admin/gift-cards/{giftCardId}', args),
    postAdminGiftCardsByGiftCardIdVoid: (args: PostAdminGiftCardsByGiftCardIdVoidRequest): Promise<PostAdminGiftCardsByGiftCardIdVoidResponse> => request<PostAdminGiftCardsByGiftCardIdVoidResponse>('POST', '/admin/gift-cards/{giftCardId}/void', args),
    getAdminDepositSchedules: (): Promise<GetAdminDepositSchedulesResponse> => request<GetAdminDepositSchedulesResponse>('GET', '/admin/deposit-schedules'),
    postAdminDepositSchedules: (args: PostAdminDepositSchedulesRequest): Promise<PostAdminDepositSchedulesResponse> => request<PostAdminDepositSchedulesResponse>('POST', '/admin/deposit-schedules', args),
    getAdminDepositSchedulesByScheduleId: (args: GetAdminDepositSchedulesByScheduleIdRequest): Promise<GetAdminDepositSchedulesByScheduleIdResponse> => request<GetAdminDepositSchedulesByScheduleIdResponse>('GET', '/admin/deposit-schedules/{scheduleId}', args),
    getBookingsByBookingIdPaymentSchedule: (args: GetBookingsByBookingIdPaymentScheduleRequest): Promise<GetBookingsByBookingIdPaymentScheduleResponse> => request<GetBookingsByBookingIdPaymentScheduleResponse>('GET', '/bookings/{bookingId}/payment-schedule', args),
    postBookingsByBookingIdPaymentSchedule: (args: PostBookingsByBookingIdPaymentScheduleRequest): Promise<PostBookingsByBookingIdPaymentScheduleResponse> => request<PostBookingsByBookingIdPaymentScheduleResponse>('POST', '/bookings/{bookingId}/payment-schedule', args),
    postBookingsByBookingIdGiftCards: (args: PostBookingsByBookingIdGiftCardsRequest): Promise<PostBookingsByBookingIdGiftCardsResponse> => request<PostBookingsByBookingIdGiftCardsResponse>('POST', '/bookings/{bookingId}/gift-cards', args),
    postAdminReconciliationImportsCsv: (args: PostAdminReconciliationImportsCsvRequest): Promise<PostAdminReconciliationImportsCsvResponse> => request<PostAdminReconciliationImportsCsvResponse>('POST', '/admin/reconciliation/imports/csv', { ...(args ?? {}), mediaType: 'multipart' }),
    postAdminReconciliationImports: (args: PostAdminReconciliationImportsRequest): Promise<PostAdminReconciliationImportsResponse> => request<PostAdminReconciliationImportsResponse>('POST', '/admin/reconciliation/imports', args),
    getAdminReconciliationReports: (): Promise<GetAdminReconciliationReportsResponse> => request<GetAdminReconciliationReportsResponse>('GET', '/admin/reconciliation/reports'),
    getAdminReconciliationReportsByReportId: (args: GetAdminReconciliationReportsByReportIdRequest): Promise<GetAdminReconciliationReportsByReportIdResponse> => request<GetAdminReconciliationReportsByReportIdResponse>('GET', '/admin/reconciliation/reports/{reportId}', args),
    getAdminReconciliationRuns: (): Promise<GetAdminReconciliationRunsResponse> => request<GetAdminReconciliationRunsResponse>('GET', '/admin/reconciliation/runs'),
    postAdminReconciliationRuns: (args: PostAdminReconciliationRunsRequest): Promise<PostAdminReconciliationRunsResponse> => request<PostAdminReconciliationRunsResponse>('POST', '/admin/reconciliation/runs', args),
    getAdminReconciliationRunsByRunId: (args: GetAdminReconciliationRunsByRunIdRequest): Promise<GetAdminReconciliationRunsByRunIdResponse> => request<GetAdminReconciliationRunsByRunIdResponse>('GET', '/admin/reconciliation/runs/{runId}', args),
    getAdminReconciliationExceptions: (): Promise<GetAdminReconciliationExceptionsResponse> => request<GetAdminReconciliationExceptionsResponse>('GET', '/admin/reconciliation/exceptions'),
    getAdminReconciliationExceptionsByExceptionId: (args: GetAdminReconciliationExceptionsByExceptionIdRequest): Promise<GetAdminReconciliationExceptionsByExceptionIdResponse> => request<GetAdminReconciliationExceptionsByExceptionIdResponse>('GET', '/admin/reconciliation/exceptions/{exceptionId}', args),
    postAdminReconciliationExceptionsByExceptionIdResolve: (args: PostAdminReconciliationExceptionsByExceptionIdResolveRequest): Promise<PostAdminReconciliationExceptionsByExceptionIdResolveResponse> => request<PostAdminReconciliationExceptionsByExceptionIdResolveResponse>('POST', '/admin/reconciliation/exceptions/{exceptionId}/resolve', args),
    getAdminInvoices: (): Promise<GetAdminInvoicesResponse> => request<GetAdminInvoicesResponse>('GET', '/admin/invoices'),
    postAdminInvoices: (args: PostAdminInvoicesRequest): Promise<PostAdminInvoicesResponse> => request<PostAdminInvoicesResponse>('POST', '/admin/invoices', args),
    getAdminInvoicesByInvoiceId: (args: GetAdminInvoicesByInvoiceIdRequest): Promise<GetAdminInvoicesByInvoiceIdResponse> => request<GetAdminInvoicesByInvoiceIdResponse>('GET', '/admin/invoices/{invoiceId}', args),
    postAdminInvoicesByInvoiceIdVoid: (args: PostAdminInvoicesByInvoiceIdVoidRequest): Promise<PostAdminInvoicesByInvoiceIdVoidResponse> => request<PostAdminInvoicesByInvoiceIdVoidResponse>('POST', '/admin/invoices/{invoiceId}/void', args),
    postAdminInvoicesByInvoiceIdCreditNotes: (args: PostAdminInvoicesByInvoiceIdCreditNotesRequest): Promise<PostAdminInvoicesByInvoiceIdCreditNotesResponse> => request<PostAdminInvoicesByInvoiceIdCreditNotesResponse>('POST', '/admin/invoices/{invoiceId}/credit-notes', args),
    getAdminAccountingIntegrity: (args?: GetAdminAccountingIntegrityRequest): Promise<GetAdminAccountingIntegrityResponse> => request<GetAdminAccountingIntegrityResponse>('GET', '/admin/accounting/integrity', args),
    getAdminAccountingExporters: (): Promise<GetAdminAccountingExportersResponse> => request<GetAdminAccountingExportersResponse>('GET', '/admin/accounting/exporters'),
    getAdminAccountingExports: (): Promise<GetAdminAccountingExportsResponse> => request<GetAdminAccountingExportsResponse>('GET', '/admin/accounting/exports'),
    postAdminAccountingExports: (args: PostAdminAccountingExportsRequest): Promise<PostAdminAccountingExportsResponse> => request<PostAdminAccountingExportsResponse>('POST', '/admin/accounting/exports', args),
    getAdminAccountingExportsByExportId: (args: GetAdminAccountingExportsByExportIdRequest): Promise<GetAdminAccountingExportsByExportIdResponse> => request<GetAdminAccountingExportsByExportIdResponse>('GET', '/admin/accounting/exports/{exportId}', args),
    getAdminAccountingExportsByExportIdDownload: (args: GetAdminAccountingExportsByExportIdDownloadRequest): Promise<GetAdminAccountingExportsByExportIdDownloadResponse> => request<GetAdminAccountingExportsByExportIdDownloadResponse>('GET', '/admin/accounting/exports/{exportId}/download', args),
    getLegal: (): Promise<GetLegalResponse> => request<GetLegalResponse>('GET', '/legal'),
    getLegalByKind: (args: GetLegalByKindRequest): Promise<GetLegalByKindResponse> => request<GetLegalByKindResponse>('GET', '/legal/{kind}', args),
    postLegalAcceptances: (args: PostLegalAcceptancesRequest): Promise<PostLegalAcceptancesResponse> => request<PostLegalAcceptancesResponse>('POST', '/legal/acceptances', args),
    getAdminLegalDocuments: (args?: GetAdminLegalDocumentsRequest): Promise<GetAdminLegalDocumentsResponse> => request<GetAdminLegalDocumentsResponse>('GET', '/admin/legal/documents', args),
    postAdminLegalDocuments: (args: PostAdminLegalDocumentsRequest): Promise<PostAdminLegalDocumentsResponse> => request<PostAdminLegalDocumentsResponse>('POST', '/admin/legal/documents', args),
    getAdminLegalDocumentsByDocumentId: (args: GetAdminLegalDocumentsByDocumentIdRequest): Promise<GetAdminLegalDocumentsByDocumentIdResponse> => request<GetAdminLegalDocumentsByDocumentIdResponse>('GET', '/admin/legal/documents/{documentId}', args),
    patchAdminLegalDocumentsByDocumentId: (args: PatchAdminLegalDocumentsByDocumentIdRequest): Promise<PatchAdminLegalDocumentsByDocumentIdResponse> => request<PatchAdminLegalDocumentsByDocumentIdResponse>('PATCH', '/admin/legal/documents/{documentId}', args),
    postAdminLegalDocumentsByDocumentIdPublish: (args: PostAdminLegalDocumentsByDocumentIdPublishRequest): Promise<PostAdminLegalDocumentsByDocumentIdPublishResponse> => request<PostAdminLegalDocumentsByDocumentIdPublishResponse>('POST', '/admin/legal/documents/{documentId}/publish', args),
    postAdminLegalDocumentsByDocumentIdRetire: (args: PostAdminLegalDocumentsByDocumentIdRetireRequest): Promise<PostAdminLegalDocumentsByDocumentIdRetireResponse> => request<PostAdminLegalDocumentsByDocumentIdRetireResponse>('POST', '/admin/legal/documents/{documentId}/retire', args),
    getAdminLegalSettings: (): Promise<GetAdminLegalSettingsResponse> => request<GetAdminLegalSettingsResponse>('GET', '/admin/legal/settings'),
    putAdminLegalSettings: (args: PutAdminLegalSettingsRequest): Promise<PutAdminLegalSettingsResponse> => request<PutAdminLegalSettingsResponse>('PUT', '/admin/legal/settings', args),
    getNotificationsPreferences: (): Promise<GetNotificationsPreferencesResponse> => request<GetNotificationsPreferencesResponse>('GET', '/notifications/preferences'),
    patchNotificationsPreferences: (args: PatchNotificationsPreferencesRequest): Promise<PatchNotificationsPreferencesResponse> => request<PatchNotificationsPreferencesResponse>('PATCH', '/notifications/preferences', args),
    getNotificationsUnsubscribe: (args: GetNotificationsUnsubscribeRequest): Promise<GetNotificationsUnsubscribeResponse> => request<GetNotificationsUnsubscribeResponse>('GET', '/notifications/unsubscribe', args),
    getAdminDeletionBatches: (args?: GetAdminDeletionBatchesRequest): Promise<GetAdminDeletionBatchesResponse> => request<GetAdminDeletionBatchesResponse>('GET', '/admin/deletion-batches', args),
    getAdminDeletionBatchesByBatchId: (args: GetAdminDeletionBatchesByBatchIdRequest): Promise<GetAdminDeletionBatchesByBatchIdResponse> => request<GetAdminDeletionBatchesByBatchIdResponse>('GET', '/admin/deletion-batches/{batchId}', args),
    getAdminNotificationOutbox: (args?: GetAdminNotificationOutboxRequest): Promise<GetAdminNotificationOutboxResponse> => request<GetAdminNotificationOutboxResponse>('GET', '/admin/notification-outbox', args),
    getAdminNotificationOutboxByNotificationId: (args: GetAdminNotificationOutboxByNotificationIdRequest): Promise<GetAdminNotificationOutboxByNotificationIdResponse> => request<GetAdminNotificationOutboxByNotificationIdResponse>('GET', '/admin/notification-outbox/{notificationId}', args),
    getAdminWebhooks: (args?: GetAdminWebhooksRequest): Promise<GetAdminWebhooksResponse> => request<GetAdminWebhooksResponse>('GET', '/admin/webhooks', args),
    getAdminWebhooksByWebhookEventId: (args: GetAdminWebhooksByWebhookEventIdRequest): Promise<GetAdminWebhooksByWebhookEventIdResponse> => request<GetAdminWebhooksByWebhookEventIdResponse>('GET', '/admin/webhooks/{webhookEventId}', args),
    getAdminJobs: (args?: GetAdminJobsRequest): Promise<GetAdminJobsResponse> => request<GetAdminJobsResponse>('GET', '/admin/jobs', args),
    getAdminJobsByName: (args: GetAdminJobsByNameRequest): Promise<GetAdminJobsByNameResponse> => request<GetAdminJobsByNameResponse>('GET', '/admin/jobs/{name}', args),
    getAdminSupportTickets: (args?: GetAdminSupportTicketsRequest): Promise<GetAdminSupportTicketsResponse> => request<GetAdminSupportTicketsResponse>('GET', '/admin/support-tickets', args),
    getAdminSupportTicketsByTicketId: (args: GetAdminSupportTicketsByTicketIdRequest): Promise<GetAdminSupportTicketsByTicketIdResponse> => request<GetAdminSupportTicketsByTicketIdResponse>('GET', '/admin/support-tickets/{ticketId}', args),
    patchAdminSupportTicketsByTicketId: (args: PatchAdminSupportTicketsByTicketIdRequest): Promise<PatchAdminSupportTicketsByTicketIdResponse> => request<PatchAdminSupportTicketsByTicketIdResponse>('PATCH', '/admin/support-tickets/{ticketId}', args),
    getAdminAnalyticsRevenue: (args?: GetAdminAnalyticsRevenueRequest): Promise<GetAdminAnalyticsRevenueResponse> => request<GetAdminAnalyticsRevenueResponse>('GET', '/admin/analytics/revenue', args),
    getAdminAnalyticsTopTours: (args?: GetAdminAnalyticsTopToursRequest): Promise<GetAdminAnalyticsTopToursResponse> => request<GetAdminAnalyticsTopToursResponse>('GET', '/admin/analytics/top-tours', args),
    getAdminAnalyticsTopDestinations: (args?: GetAdminAnalyticsTopDestinationsRequest): Promise<GetAdminAnalyticsTopDestinationsResponse> => request<GetAdminAnalyticsTopDestinationsResponse>('GET', '/admin/analytics/top-destinations', args),
    getAdminAnalyticsConversion: (args?: GetAdminAnalyticsConversionRequest): Promise<GetAdminAnalyticsConversionResponse> => request<GetAdminAnalyticsConversionResponse>('GET', '/admin/analytics/conversion', args),
    getAdminAnalyticsCancellations: (args?: GetAdminAnalyticsCancellationsRequest): Promise<GetAdminAnalyticsCancellationsResponse> => request<GetAdminAnalyticsCancellationsResponse>('GET', '/admin/analytics/cancellations', args),
    getAdminAnalyticsGuideEarnings: (args?: GetAdminAnalyticsGuideEarningsRequest): Promise<GetAdminAnalyticsGuideEarningsResponse> => request<GetAdminAnalyticsGuideEarningsResponse>('GET', '/admin/analytics/guide-earnings', args),
    getPayments: (args?: GetPaymentsRequest): Promise<GetPaymentsResponse> => request<GetPaymentsResponse>('GET', '/payments', args),
    postPayments: (args: PostPaymentsRequest): Promise<PostPaymentsResponse> => request<PostPaymentsResponse>('POST', '/payments', args),
    getPaymentsLedger: (args?: GetPaymentsLedgerRequest): Promise<GetPaymentsLedgerResponse> => request<GetPaymentsLedgerResponse>('GET', '/payments/ledger', args),
    getPaymentsByPaymentId: (args: GetPaymentsByPaymentIdRequest): Promise<GetPaymentsByPaymentIdResponse> => request<GetPaymentsByPaymentIdResponse>('GET', '/payments/{paymentId}', args),
    postPaymentsByPaymentIdSync: (args: PostPaymentsByPaymentIdSyncRequest): Promise<PostPaymentsByPaymentIdSyncResponse> => request<PostPaymentsByPaymentIdSyncResponse>('POST', '/payments/{paymentId}/sync', args),
    postPaymentsByPaymentIdCancel: (args: PostPaymentsByPaymentIdCancelRequest): Promise<PostPaymentsByPaymentIdCancelResponse> => request<PostPaymentsByPaymentIdCancelResponse>('POST', '/payments/{paymentId}/cancel', args),
    postPaymentsByPaymentIdCapture: (args: PostPaymentsByPaymentIdCaptureRequest): Promise<PostPaymentsByPaymentIdCaptureResponse> => request<PostPaymentsByPaymentIdCaptureResponse>('POST', '/payments/{paymentId}/capture', args),
    postPaymentsByPaymentIdRefund: (args: PostPaymentsByPaymentIdRefundRequest): Promise<PostPaymentsByPaymentIdRefundResponse> => request<PostPaymentsByPaymentIdRefundResponse>('POST', '/payments/{paymentId}/refund', args),
    getPaymentsByPaymentIdRefunds: (args: GetPaymentsByPaymentIdRefundsRequest): Promise<GetPaymentsByPaymentIdRefundsResponse> => request<GetPaymentsByPaymentIdRefundsResponse>('GET', '/payments/{paymentId}/refunds', args),
    postPaymentsByPaymentIdRefunds: (args: PostPaymentsByPaymentIdRefundsRequest): Promise<PostPaymentsByPaymentIdRefundsResponse> => request<PostPaymentsByPaymentIdRefundsResponse>('POST', '/payments/{paymentId}/refunds', args),
    postRefundsByRefundIdComplete: (args: PostRefundsByRefundIdCompleteRequest): Promise<PostRefundsByRefundIdCompleteResponse> => request<PostRefundsByRefundIdCompleteResponse>('POST', '/refunds/{refundId}/complete', args),
    getPayouts: (args?: GetPayoutsRequest): Promise<GetPayoutsResponse> => request<GetPayoutsResponse>('GET', '/payouts', args),
    postPayouts: (args: PostPayoutsRequest): Promise<PostPayoutsResponse> => request<PostPayoutsResponse>('POST', '/payouts', args),
    getPayoutsByPayoutId: (args: GetPayoutsByPayoutIdRequest): Promise<GetPayoutsByPayoutIdResponse> => request<GetPayoutsByPayoutIdResponse>('GET', '/payouts/{payoutId}', args),
    postPayoutsByPayoutIdMarkPaid: (args: PostPayoutsByPayoutIdMarkPaidRequest): Promise<PostPayoutsByPayoutIdMarkPaidResponse> => request<PostPayoutsByPayoutIdMarkPaidResponse>('POST', '/payouts/{payoutId}/mark-paid', args),
    postPayoutsByPayoutIdFail: (args: PostPayoutsByPayoutIdFailRequest): Promise<PostPayoutsByPayoutIdFailResponse> => request<PostPayoutsByPayoutIdFailResponse>('POST', '/payouts/{payoutId}/fail', args),
    postWebhooksStripe: (args: PostWebhooksStripeRequest): Promise<PostWebhooksStripeResponse> => request<PostWebhooksStripeResponse>('POST', '/webhooks/stripe', args),
    postWebhooksPaynow: (args: PostWebhooksPaynowRequest): Promise<PostWebhooksPaynowResponse> => request<PostWebhooksPaynowResponse>('POST', '/webhooks/paynow', { ...(args ?? {}), mediaType: 'form' }),
    postOauthToken: (args: PostOauthTokenRequest): Promise<PostOauthTokenResponse> => request<PostOauthTokenResponse>('POST', '/oauth/token', args),
    getPartnerMe: (): Promise<GetPartnerMeResponse> => request<GetPartnerMeResponse>('GET', '/partner/me'),
    getPartnerMeUsage: (args?: GetPartnerMeUsageRequest): Promise<GetPartnerMeUsageResponse> => request<GetPartnerMeUsageResponse>('GET', '/partner/me/usage', args),
    getPartnerTours: (): Promise<GetPartnerToursResponse> => request<GetPartnerToursResponse>('GET', '/partner/tours'),
    getPartnerToursByTourId: (args: GetPartnerToursByTourIdRequest): Promise<GetPartnerToursByTourIdResponse> => request<GetPartnerToursByTourIdResponse>('GET', '/partner/tours/{tourId}', args),
    getPartnerAttractions: (): Promise<GetPartnerAttractionsResponse> => request<GetPartnerAttractionsResponse>('GET', '/partner/attractions'),
    getPartnerAttractionsByAttractionId: (args: GetPartnerAttractionsByAttractionIdRequest): Promise<GetPartnerAttractionsByAttractionIdResponse> => request<GetPartnerAttractionsByAttractionIdResponse>('GET', '/partner/attractions/{attractionId}', args),
    getPartnerDestinations: (): Promise<GetPartnerDestinationsResponse> => request<GetPartnerDestinationsResponse>('GET', '/partner/destinations'),
    getPartnerDestinationsByDestinationId: (args: GetPartnerDestinationsByDestinationIdRequest): Promise<GetPartnerDestinationsByDestinationIdResponse> => request<GetPartnerDestinationsByDestinationIdResponse>('GET', '/partner/destinations/{destinationId}', args),
    getPartnerGuides: (): Promise<GetPartnerGuidesResponse> => request<GetPartnerGuidesResponse>('GET', '/partner/guides'),
    getAdminApiClients: (args?: GetAdminApiClientsRequest): Promise<GetAdminApiClientsResponse> => request<GetAdminApiClientsResponse>('GET', '/admin/api-clients', args),
    postAdminApiClients: (args: PostAdminApiClientsRequest): Promise<PostAdminApiClientsResponse> => request<PostAdminApiClientsResponse>('POST', '/admin/api-clients', args),
    getAdminApiClientsByClientId: (args: GetAdminApiClientsByClientIdRequest): Promise<GetAdminApiClientsByClientIdResponse> => request<GetAdminApiClientsByClientIdResponse>('GET', '/admin/api-clients/{clientId}', args),
    patchAdminApiClientsByClientId: (args: PatchAdminApiClientsByClientIdRequest): Promise<PatchAdminApiClientsByClientIdResponse> => request<PatchAdminApiClientsByClientIdResponse>('PATCH', '/admin/api-clients/{clientId}', args),
    postAdminApiClientsByClientIdRotateSecret: (args: PostAdminApiClientsByClientIdRotateSecretRequest): Promise<PostAdminApiClientsByClientIdRotateSecretResponse> => request<PostAdminApiClientsByClientIdRotateSecretResponse>('POST', '/admin/api-clients/{clientId}/rotate-secret', args),
    postAdminApiClientsByClientIdDeactivate: (args: PostAdminApiClientsByClientIdDeactivateRequest): Promise<PostAdminApiClientsByClientIdDeactivateResponse> => request<PostAdminApiClientsByClientIdDeactivateResponse>('POST', '/admin/api-clients/{clientId}/deactivate', args),
    getAdminApiClientsByClientIdUsage: (args: GetAdminApiClientsByClientIdUsageRequest): Promise<GetAdminApiClientsByClientIdUsageResponse> => request<GetAdminApiClientsByClientIdUsageResponse>('GET', '/admin/api-clients/{clientId}/usage', args),
    getAdminOutboundWebhooks: (args?: GetAdminOutboundWebhooksRequest): Promise<GetAdminOutboundWebhooksResponse> => request<GetAdminOutboundWebhooksResponse>('GET', '/admin/outbound-webhooks', args),
    postAdminOutboundWebhooks: (args: PostAdminOutboundWebhooksRequest): Promise<PostAdminOutboundWebhooksResponse> => request<PostAdminOutboundWebhooksResponse>('POST', '/admin/outbound-webhooks', args),
    getAdminOutboundWebhooksDeliveries: (args?: GetAdminOutboundWebhooksDeliveriesRequest): Promise<GetAdminOutboundWebhooksDeliveriesResponse> => request<GetAdminOutboundWebhooksDeliveriesResponse>('GET', '/admin/outbound-webhooks/deliveries', args),
    getAdminOutboundWebhooksDeliveriesByDeliveryId: (args: GetAdminOutboundWebhooksDeliveriesByDeliveryIdRequest): Promise<GetAdminOutboundWebhooksDeliveriesByDeliveryIdResponse> => request<GetAdminOutboundWebhooksDeliveriesByDeliveryIdResponse>('GET', '/admin/outbound-webhooks/deliveries/{deliveryId}', args),
    postAdminOutboundWebhooksDeliveriesByDeliveryIdRetry: (args: PostAdminOutboundWebhooksDeliveriesByDeliveryIdRetryRequest): Promise<PostAdminOutboundWebhooksDeliveriesByDeliveryIdRetryResponse> => request<PostAdminOutboundWebhooksDeliveriesByDeliveryIdRetryResponse>('POST', '/admin/outbound-webhooks/deliveries/{deliveryId}/retry', args),
    getAdminOutboundWebhooksByWebhookId: (args: GetAdminOutboundWebhooksByWebhookIdRequest): Promise<GetAdminOutboundWebhooksByWebhookIdResponse> => request<GetAdminOutboundWebhooksByWebhookIdResponse>('GET', '/admin/outbound-webhooks/{webhookId}', args),
    patchAdminOutboundWebhooksByWebhookId: (args: PatchAdminOutboundWebhooksByWebhookIdRequest): Promise<PatchAdminOutboundWebhooksByWebhookIdResponse> => request<PatchAdminOutboundWebhooksByWebhookIdResponse>('PATCH', '/admin/outbound-webhooks/{webhookId}', args),
    deleteAdminOutboundWebhooksByWebhookId: (args: DeleteAdminOutboundWebhooksByWebhookIdRequest): Promise<DeleteAdminOutboundWebhooksByWebhookIdResponse> => request<DeleteAdminOutboundWebhooksByWebhookIdResponse>('DELETE', '/admin/outbound-webhooks/{webhookId}', args),
    postAdminOutboundWebhooksByWebhookIdRotateSecret: (args: PostAdminOutboundWebhooksByWebhookIdRotateSecretRequest): Promise<PostAdminOutboundWebhooksByWebhookIdRotateSecretResponse> => request<PostAdminOutboundWebhooksByWebhookIdRotateSecretResponse>('POST', '/admin/outbound-webhooks/{webhookId}/rotate-secret', args),
    getPrivacyConsents: (): Promise<GetPrivacyConsentsResponse> => request<GetPrivacyConsentsResponse>('GET', '/privacy/consents'),
    putPrivacyConsentsByPurpose: (args: PutPrivacyConsentsByPurposeRequest): Promise<PutPrivacyConsentsByPurposeResponse> => request<PutPrivacyConsentsByPurposeResponse>('PUT', '/privacy/consents/{purpose}', args),
    postPrivacyAccessRequests: (args?: PostPrivacyAccessRequestsRequest): Promise<PostPrivacyAccessRequestsResponse> => request<PostPrivacyAccessRequestsResponse>('POST', '/privacy/access-requests', args),
    postPrivacyErasureRequests: (args: PostPrivacyErasureRequestsRequest): Promise<PostPrivacyErasureRequestsResponse> => request<PostPrivacyErasureRequestsResponse>('POST', '/privacy/erasure-requests', args),
    getPrivacyRequests: (args?: GetPrivacyRequestsRequest): Promise<GetPrivacyRequestsResponse> => request<GetPrivacyRequestsResponse>('GET', '/privacy/requests', args),
    getPrivacyRequestsByRequestId: (args: GetPrivacyRequestsByRequestIdRequest): Promise<GetPrivacyRequestsByRequestIdResponse> => request<GetPrivacyRequestsByRequestIdResponse>('GET', '/privacy/requests/{requestId}', args),
    postPrivacyRequestsByRequestIdCancel: (args: PostPrivacyRequestsByRequestIdCancelRequest): Promise<PostPrivacyRequestsByRequestIdCancelResponse> => request<PostPrivacyRequestsByRequestIdCancelResponse>('POST', '/privacy/requests/{requestId}/cancel', args),
    getAdminPrivacyRequests: (args?: GetAdminPrivacyRequestsRequest): Promise<GetAdminPrivacyRequestsResponse> => request<GetAdminPrivacyRequestsResponse>('GET', '/admin/privacy/requests', args),
    getAdminPrivacyRequestsByRequestId: (args: GetAdminPrivacyRequestsByRequestIdRequest): Promise<GetAdminPrivacyRequestsByRequestIdResponse> => request<GetAdminPrivacyRequestsByRequestIdResponse>('GET', '/admin/privacy/requests/{requestId}', args),
    postAdminPrivacyRequestsByRequestIdDecision: (args: PostAdminPrivacyRequestsByRequestIdDecisionRequest): Promise<PostAdminPrivacyRequestsByRequestIdDecisionResponse> => request<PostAdminPrivacyRequestsByRequestIdDecisionResponse>('POST', '/admin/privacy/requests/{requestId}/decision', args),
    getGiftCardsProducts: (): Promise<GetGiftCardsProductsResponse> => request<GetGiftCardsProductsResponse>('GET', '/gift-cards/products'),
    postGiftCardsOrders: (args: PostGiftCardsOrdersRequest): Promise<PostGiftCardsOrdersResponse> => request<PostGiftCardsOrdersResponse>('POST', '/gift-cards/orders', args),
    getGiftCardsOrdersByOrderId: (args: GetGiftCardsOrdersByOrderIdRequest): Promise<GetGiftCardsOrdersByOrderIdResponse> => request<GetGiftCardsOrdersByOrderIdResponse>('GET', '/gift-cards/orders/{orderId}', args),
    postGiftCardsBalance: (args: PostGiftCardsBalanceRequest): Promise<PostGiftCardsBalanceResponse> => request<PostGiftCardsBalanceResponse>('POST', '/gift-cards/balance', args),
    getAdminGiftCardOrdersExceptions: (args?: GetAdminGiftCardOrdersExceptionsRequest): Promise<GetAdminGiftCardOrdersExceptionsResponse> => request<GetAdminGiftCardOrdersExceptionsResponse>('GET', '/admin/gift-card-orders/exceptions', args),
    postAdminGiftCardOrdersExceptionsByExceptionIdResolve: (args: PostAdminGiftCardOrdersExceptionsByExceptionIdResolveRequest): Promise<PostAdminGiftCardOrdersExceptionsByExceptionIdResolveResponse> => request<PostAdminGiftCardOrdersExceptionsByExceptionIdResolveResponse>('POST', '/admin/gift-card-orders/exceptions/{exceptionId}/resolve', args),
    getAdminReports: (): Promise<GetAdminReportsResponse> => request<GetAdminReportsResponse>('GET', '/admin/reports'),
    getAdminReportsByReportKeyRun: (args: GetAdminReportsByReportKeyRunRequest): Promise<GetAdminReportsByReportKeyRunResponse> => request<GetAdminReportsByReportKeyRunResponse>('GET', '/admin/reports/{reportKey}/run', args),
    getAdminAnalyticsLedgerSummary: (args?: GetAdminAnalyticsLedgerSummaryRequest): Promise<GetAdminAnalyticsLedgerSummaryResponse> => request<GetAdminAnalyticsLedgerSummaryResponse>('GET', '/admin/analytics/ledger-summary', args),
    getAdminReportViews: (args?: GetAdminReportViewsRequest): Promise<GetAdminReportViewsResponse> => request<GetAdminReportViewsResponse>('GET', '/admin/report-views', args),
    postAdminReportViews: (args: PostAdminReportViewsRequest): Promise<PostAdminReportViewsResponse> => request<PostAdminReportViewsResponse>('POST', '/admin/report-views', args),
    getAdminReportViewsByViewId: (args: GetAdminReportViewsByViewIdRequest): Promise<GetAdminReportViewsByViewIdResponse> => request<GetAdminReportViewsByViewIdResponse>('GET', '/admin/report-views/{viewId}', args),
    patchAdminReportViewsByViewId: (args: PatchAdminReportViewsByViewIdRequest): Promise<PatchAdminReportViewsByViewIdResponse> => request<PatchAdminReportViewsByViewIdResponse>('PATCH', '/admin/report-views/{viewId}', args),
    deleteAdminReportViewsByViewId: (args: DeleteAdminReportViewsByViewIdRequest): Promise<DeleteAdminReportViewsByViewIdResponse> => request<DeleteAdminReportViewsByViewIdResponse>('DELETE', '/admin/report-views/{viewId}', args),
    getAdminReportViewsByViewIdRun: (args: GetAdminReportViewsByViewIdRunRequest): Promise<GetAdminReportViewsByViewIdRunResponse> => request<GetAdminReportViewsByViewIdRunResponse>('GET', '/admin/report-views/{viewId}/run', args),
    postAuthMfaVerify: (args: PostAuthMfaVerifyRequest): Promise<PostAuthMfaVerifyResponse> => request<PostAuthMfaVerifyResponse>('POST', '/auth/mfa/verify', args),
    getAuthMfaStatus: (): Promise<GetAuthMfaStatusResponse> => request<GetAuthMfaStatusResponse>('GET', '/auth/mfa/status'),
    postAuthMfaSetup: (args: PostAuthMfaSetupRequest): Promise<PostAuthMfaSetupResponse> => request<PostAuthMfaSetupResponse>('POST', '/auth/mfa/setup', args),
    postAuthMfaConfirm: (args: PostAuthMfaConfirmRequest): Promise<PostAuthMfaConfirmResponse> => request<PostAuthMfaConfirmResponse>('POST', '/auth/mfa/confirm', args),
    postAuthMfaDisable: (args: PostAuthMfaDisableRequest): Promise<PostAuthMfaDisableResponse> => request<PostAuthMfaDisableResponse>('POST', '/auth/mfa/disable', args),
    postAuthMfaRecoveryCodes: (args: PostAuthMfaRecoveryCodesRequest): Promise<PostAuthMfaRecoveryCodesResponse> => request<PostAuthMfaRecoveryCodesResponse>('POST', '/auth/mfa/recovery-codes', args),
    getAdminSecurityPolicy: (): Promise<GetAdminSecurityPolicyResponse> => request<GetAdminSecurityPolicyResponse>('GET', '/admin/security/policy'),
    patchAdminSecurityPolicy: (args: PatchAdminSecurityPolicyRequest): Promise<PatchAdminSecurityPolicyResponse> => request<PatchAdminSecurityPolicyResponse>('PATCH', '/admin/security/policy', args),
    postAdminSecurityAuditExports: (args: PostAdminSecurityAuditExportsRequest): Promise<PostAdminSecurityAuditExportsResponse> => request<PostAdminSecurityAuditExportsResponse>('POST', '/admin/security/audit-exports', args),
    getAdminRoles: (): Promise<GetAdminRolesResponse> => request<GetAdminRolesResponse>('GET', '/admin/roles'),
    postAdminRoles: (args: PostAdminRolesRequest): Promise<PostAdminRolesResponse> => request<PostAdminRolesResponse>('POST', '/admin/roles', args),
    getAdminRolesPermissions: (): Promise<GetAdminRolesPermissionsResponse> => request<GetAdminRolesPermissionsResponse>('GET', '/admin/roles/permissions'),
    getAdminRolesByRoleKey: (args: GetAdminRolesByRoleKeyRequest): Promise<GetAdminRolesByRoleKeyResponse> => request<GetAdminRolesByRoleKeyResponse>('GET', '/admin/roles/{roleKey}', args),
    patchAdminRolesByRoleKey: (args: PatchAdminRolesByRoleKeyRequest): Promise<PatchAdminRolesByRoleKeyResponse> => request<PatchAdminRolesByRoleKeyResponse>('PATCH', '/admin/roles/{roleKey}', args),
    deleteAdminRolesByRoleKey: (args: DeleteAdminRolesByRoleKeyRequest): Promise<DeleteAdminRolesByRoleKeyResponse> => request<DeleteAdminRolesByRoleKeyResponse>('DELETE', '/admin/roles/{roleKey}', args),
    postAuthRestoreAccount: (args: PostAuthRestoreAccountRequest): Promise<PostAuthRestoreAccountResponse> => request<PostAuthRestoreAccountResponse>('POST', '/auth/restore-account', args),
    postAuthRestoreAccountConfirm: (args: PostAuthRestoreAccountConfirmRequest): Promise<PostAuthRestoreAccountConfirmResponse> => request<PostAuthRestoreAccountConfirmResponse>('POST', '/auth/restore-account/confirm', args),
    getRestoreRequests: (args?: GetRestoreRequestsRequest): Promise<GetRestoreRequestsResponse> => request<GetRestoreRequestsResponse>('GET', '/restore-requests', args),
    postRestoreRequests: (args: PostRestoreRequestsRequest): Promise<PostRestoreRequestsResponse> => request<PostRestoreRequestsResponse>('POST', '/restore-requests', args),
    getRestoreRequestsMine: (): Promise<GetRestoreRequestsMineResponse> => request<GetRestoreRequestsMineResponse>('GET', '/restore-requests/mine'),
    patchRestoreRequestsByRequestId: (args: PatchRestoreRequestsByRequestIdRequest): Promise<PatchRestoreRequestsByRequestIdResponse> => request<PatchRestoreRequestsByRequestIdResponse>('PATCH', '/restore-requests/{requestId}', args),
    deleteRestoreRequestsByRequestId: (args: DeleteRestoreRequestsByRequestIdRequest): Promise<DeleteRestoreRequestsByRequestIdResponse> => request<DeleteRestoreRequestsByRequestIdResponse>('DELETE', '/restore-requests/{requestId}', args),
    getRestoreRequestsDeleted: (args: GetRestoreRequestsDeletedRequest): Promise<GetRestoreRequestsDeletedResponse> => request<GetRestoreRequestsDeletedResponse>('GET', '/restore-requests/deleted', args),
    getRestoreRequestsDeletedByResourceTypeById: (args: GetRestoreRequestsDeletedByResourceTypeByIdRequest): Promise<GetRestoreRequestsDeletedByResourceTypeByIdResponse> => request<GetRestoreRequestsDeletedByResourceTypeByIdResponse>('GET', '/restore-requests/deleted/{resourceType}/{id}', args),
    deleteRestoreRequestsPurgeByResourceTypeById: (args: DeleteRestoreRequestsPurgeByResourceTypeByIdRequest): Promise<DeleteRestoreRequestsPurgeByResourceTypeByIdResponse> => request<DeleteRestoreRequestsPurgeByResourceTypeByIdResponse>('DELETE', '/restore-requests/purge/{resourceType}/{id}', args),
    getAuditEvents: (args?: GetAuditEventsRequest): Promise<GetAuditEventsResponse> => request<GetAuditEventsResponse>('GET', '/audit-events', args),
    postSupportTickets: (args: PostSupportTicketsRequest): Promise<PostSupportTicketsResponse> => request<PostSupportTicketsResponse>('POST', '/support/tickets', args),
    getSupportTicketsByTicketId: (args: GetSupportTicketsByTicketIdRequest): Promise<GetSupportTicketsByTicketIdResponse> => request<GetSupportTicketsByTicketIdResponse>('GET', '/support/tickets/{ticketId}', args),
    postSupportTicketsByTicketIdMessages: (args: PostSupportTicketsByTicketIdMessagesRequest): Promise<PostSupportTicketsByTicketIdMessagesResponse> => request<PostSupportTicketsByTicketIdMessagesResponse>('POST', '/support/tickets/{ticketId}/messages', args),
    getUsersMeInvoices: (args?: GetUsersMeInvoicesRequest): Promise<GetUsersMeInvoicesResponse> => request<GetUsersMeInvoicesResponse>('GET', '/users/me/invoices', args),
    getUsersMeInvoicesByInvoiceId: (args: GetUsersMeInvoicesByInvoiceIdRequest): Promise<GetUsersMeInvoicesByInvoiceIdResponse> => request<GetUsersMeInvoicesByInvoiceIdResponse>('GET', '/users/me/invoices/{invoiceId}', args),
    getUsersMeInvoicesByInvoiceIdShareLinks: (args: GetUsersMeInvoicesByInvoiceIdShareLinksRequest): Promise<GetUsersMeInvoicesByInvoiceIdShareLinksResponse> => request<GetUsersMeInvoicesByInvoiceIdShareLinksResponse>('GET', '/users/me/invoices/{invoiceId}/share-links', args),
    postUsersMeInvoicesByInvoiceIdShareLinks: (args: PostUsersMeInvoicesByInvoiceIdShareLinksRequest): Promise<PostUsersMeInvoicesByInvoiceIdShareLinksResponse> => request<PostUsersMeInvoicesByInvoiceIdShareLinksResponse>('POST', '/users/me/invoices/{invoiceId}/share-links', args),
    deleteUsersMeInvoicesByInvoiceIdShareLinksByShareId: (args: DeleteUsersMeInvoicesByInvoiceIdShareLinksByShareIdRequest): Promise<DeleteUsersMeInvoicesByInvoiceIdShareLinksByShareIdResponse> => request<DeleteUsersMeInvoicesByInvoiceIdShareLinksByShareIdResponse>('DELETE', '/users/me/invoices/{invoiceId}/share-links/{shareId}', args),
    getPublicInvoicesByToken: (args: GetPublicInvoicesByTokenRequest): Promise<GetPublicInvoicesByTokenResponse> => request<GetPublicInvoicesByTokenResponse>('GET', '/public/invoices/{token}', args),
    getUsersMeAnnouncements: (args?: GetUsersMeAnnouncementsRequest): Promise<GetUsersMeAnnouncementsResponse> => request<GetUsersMeAnnouncementsResponse>('GET', '/users/me/announcements', args),
    postUsersMeAnnouncementsByAnnouncementIdRead: (args: PostUsersMeAnnouncementsByAnnouncementIdReadRequest): Promise<PostUsersMeAnnouncementsByAnnouncementIdReadResponse> => request<PostUsersMeAnnouncementsByAnnouncementIdReadResponse>('POST', '/users/me/announcements/{announcementId}/read', args),
    postAuthRegister: (args: PostAuthRegisterRequest): Promise<PostAuthRegisterResponse> => request<PostAuthRegisterResponse>('POST', '/auth/register', args),
    postAuthLogin: (args: PostAuthLoginRequest): Promise<PostAuthLoginResponse> => request<PostAuthLoginResponse>('POST', '/auth/login', args),
    postAuthLogout: (args: PostAuthLogoutRequest): Promise<PostAuthLogoutResponse> => request<PostAuthLogoutResponse>('POST', '/auth/logout', args),
    postAuthRefreshTokens: (args: PostAuthRefreshTokensRequest): Promise<PostAuthRefreshTokensResponse> => request<PostAuthRefreshTokensResponse>('POST', '/auth/refresh-tokens', args),
    postAuthForgotPassword: (args: PostAuthForgotPasswordRequest): Promise<PostAuthForgotPasswordResponse> => request<PostAuthForgotPasswordResponse>('POST', '/auth/forgot-password', args),
    postAuthResetPassword: (args: PostAuthResetPasswordRequest): Promise<PostAuthResetPasswordResponse> => request<PostAuthResetPasswordResponse>('POST', '/auth/reset-password', args),
    postAuthSendVerificationEmail: (): Promise<PostAuthSendVerificationEmailResponse> => request<PostAuthSendVerificationEmailResponse>('POST', '/auth/send-verification-email'),
    postAuthVerifyEmail: (args?: PostAuthVerifyEmailRequest): Promise<PostAuthVerifyEmailResponse> => request<PostAuthVerifyEmailResponse>('POST', '/auth/verify-email', args),
    patchAuthChangePassword: (args: PatchAuthChangePasswordRequest): Promise<PatchAuthChangePasswordResponse> => request<PatchAuthChangePasswordResponse>('PATCH', '/auth/change-password', args),
    getAuthEmailChange: (): Promise<GetAuthEmailChangeResponse> => request<GetAuthEmailChangeResponse>('GET', '/auth/email-change'),
    postAuthEmailChange: (args: PostAuthEmailChangeRequest): Promise<PostAuthEmailChangeResponse> => request<PostAuthEmailChangeResponse>('POST', '/auth/email-change', args),
    deleteAuthEmailChange: (): Promise<DeleteAuthEmailChangeResponse> => request<DeleteAuthEmailChangeResponse>('DELETE', '/auth/email-change'),
    postAuthEmailChangeConfirm: (args?: PostAuthEmailChangeConfirmRequest): Promise<PostAuthEmailChangeConfirmResponse> => request<PostAuthEmailChangeConfirmResponse>('POST', '/auth/email-change/confirm', args),
    getUsers: (args?: GetUsersRequest): Promise<GetUsersResponse> => request<GetUsersResponse>('GET', '/users', args),
    postUsers: (args: PostUsersRequest): Promise<PostUsersResponse> => request<PostUsersResponse>('POST', '/users', args),
    getUsersByUserId: (args: GetUsersByUserIdRequest): Promise<GetUsersByUserIdResponse> => request<GetUsersByUserIdResponse>('GET', '/users/{userId}', args),
    patchUsersByUserId: (args: PatchUsersByUserIdRequest): Promise<PatchUsersByUserIdResponse> => request<PatchUsersByUserIdResponse>('PATCH', '/users/{userId}', args),
    deleteUsersByUserId: (args: DeleteUsersByUserIdRequest): Promise<DeleteUsersByUserIdResponse> => request<DeleteUsersByUserIdResponse>('DELETE', '/users/{userId}', args),
    postUsersByUserIdEmailChange: (args: PostUsersByUserIdEmailChangeRequest): Promise<PostUsersByUserIdEmailChangeResponse> => request<PostUsersByUserIdEmailChangeResponse>('POST', '/users/{userId}/email-change', args),
  };
};

export type ApiClient = ReturnType<typeof createClient>;

export interface GetAdminBulkOperationsRequest {
  query?: {
    status?: string;
    action?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminBulkOperationsResponse = unknown;

export interface PostAdminBulkOperationsRequest {
  body: {
    /** Server-registered action key */
    action: string;
    /** Action-specific target selection */
    selection?: Record<string, unknown>;
    /** Action-specific options */
    options?: Record<string, unknown>;
    reason?: string;
    dryRun?: boolean;
  };
}

export type PostAdminBulkOperationsResponse = unknown;

export type GetAdminBulkOperationsActionsResponse = {
    status?: string;
    actions?: Schema.BulkActionDescriptor[];
  };

export interface GetAdminBulkOperationsByOperationIdRequest {
  path: {
    operationId: string;
  };
}

export type GetAdminBulkOperationsByOperationIdResponse = unknown;

export interface PostAdminBulkOperationsByOperationIdRetryRequest {
  path: {
    operationId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminBulkOperationsByOperationIdRetryResponse = unknown;

export interface PostAdminBulkOperationsByOperationIdCancelRequest {
  path: {
    operationId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminBulkOperationsByOperationIdCancelResponse = unknown;

export interface GetAdminApprovalsRequest {
  query?: {
    status?: string;
    action?: string;
    operation?: string;
  };
}

export type GetAdminApprovalsResponse = unknown;

export interface GetAdminApprovalsByApprovalIdRequest {
  path: {
    approvalId: string;
  };
}

export type GetAdminApprovalsByApprovalIdResponse = unknown;

export interface PostAdminApprovalsByApprovalIdApproveRequest {
  path: {
    approvalId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminApprovalsByApprovalIdApproveResponse = unknown;

export interface PostAdminApprovalsByApprovalIdRejectRequest {
  path: {
    approvalId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminApprovalsByApprovalIdRejectResponse = unknown;

export type GetAdminExportsExportersResponse = {
    status?: string;
    exporters?: Schema.ExportKind[];
  };

export interface GetAdminExportsRequest {
  query?: {
    status?: string;
    kind?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminExportsResponse = unknown;

export interface PostAdminExportsRequest {
  body: {
    kind: string;
    format?: "csv" | "jsonl";
    filters?: Record<string, unknown>;
  };
}

export type PostAdminExportsResponse = unknown;

export interface GetAdminExportsByExportIdRequest {
  path: {
    exportId: string;
  };
}

export type GetAdminExportsByExportIdResponse = unknown;

export interface GetAdminExportsByExportIdDownloadRequest {
  path: {
    exportId: string;
  };
}

export type GetAdminExportsByExportIdDownloadResponse = string;

export interface PostAdminNotificationOutboxByNotificationIdRetryRequest {
  path: {
    notificationId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminNotificationOutboxByNotificationIdRetryResponse = unknown;

export interface PostAdminSupportTicketsByTicketIdReplyRequest {
  path: {
    ticketId: string;
  };
  body: {
    subject?: string;
    body: string;
  };
}

export type PostAdminSupportTicketsByTicketIdReplyResponse = unknown;

export interface PostAdminWebhooksByWebhookEventIdReplayRequest {
  path: {
    webhookEventId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminWebhooksByWebhookEventIdReplayResponse = unknown;

export interface PostAdminDeletionBatchesByBatchIdRestoreRequest {
  path: {
    batchId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminDeletionBatchesByBatchIdRestoreResponse = unknown;

export interface PostAdminDeletionBatchesByBatchIdPurgeRequest {
  path: {
    batchId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminDeletionBatchesByBatchIdPurgeResponse = unknown;

export interface GetAdminMediaRequest {
  query?: {
    folder?: string;
    tag?: string;
    status?: "active" | "orphaned" | "deleted";
    search?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminMediaResponse = unknown;

export interface PostAdminMediaRequest {
  body: {
    file: Blob;
    altText?: string;
    /** JSON array of tag strings */
    tags?: string;
  };
}

export type PostAdminMediaResponse = unknown;

export interface PostAdminMediaCleanupRequest {
  body?: {
    dryRun?: boolean;
  };
}

export type PostAdminMediaCleanupResponse = unknown;

export interface GetAdminMediaByAssetIdRequest {
  path: {
    assetId: string;
  };
}

export type GetAdminMediaByAssetIdResponse = unknown;

export interface PatchAdminMediaByAssetIdRequest {
  path: {
    assetId: string;
  };
  body?: {
    altText?: string;
    tags?: string[];
  };
}

export type PatchAdminMediaByAssetIdResponse = unknown;

export interface DeleteAdminMediaByAssetIdRequest {
  path: {
    assetId: string;
  };
}

export type DeleteAdminMediaByAssetIdResponse = unknown;

export interface PostAdminMediaByAssetIdAttachRequest {
  path: {
    assetId: string;
  };
  body: {
    resourceType: "tour" | "attraction" | "destination" | "profile";
    resourceId: string;
    field: "mainImage" | "images" | "cover" | "photo";
  };
}

export type PostAdminMediaByAssetIdAttachResponse = unknown;

export interface DeleteAdminMediaByAssetIdReferencesByReferenceIdRequest {
  path: {
    assetId: string;
    referenceId: string;
  };
}

export type DeleteAdminMediaByAssetIdReferencesByReferenceIdResponse = unknown;

export type GetAdminNotificationTemplatesResponse = unknown;

export interface PostAdminNotificationTemplatesRequest {
  body: {
    key: string;
    channel: "email" | "sms" | "whatsapp";
    locale?: string;
    subject?: string;
    text: string;
    html?: string;
    variables?: string[];
  };
}

export type PostAdminNotificationTemplatesResponse = unknown;

export interface GetAdminNotificationTemplatesByTemplateIdRequest {
  path: {
    templateId: string;
  };
}

export type GetAdminNotificationTemplatesByTemplateIdResponse = unknown;

export interface PatchAdminNotificationTemplatesByTemplateIdRequest {
  path: {
    templateId: string;
  };
  body?: {
    subject?: string;
    text?: string;
    html?: string;
    variables?: string[];
  };
}

export type PatchAdminNotificationTemplatesByTemplateIdResponse = unknown;

export interface PostAdminNotificationTemplatesByTemplateIdPublishRequest {
  path: {
    templateId: string;
  };
}

export type PostAdminNotificationTemplatesByTemplateIdPublishResponse = unknown;

export interface PostAdminNotificationTemplatesByTemplateIdArchiveRequest {
  path: {
    templateId: string;
  };
}

export type PostAdminNotificationTemplatesByTemplateIdArchiveResponse = unknown;

export interface PostAdminNotificationTemplatesByTemplateIdPreviewRequest {
  path: {
    templateId: string;
  };
  body?: {
    payload?: Record<string, unknown>;
  };
}

export type PostAdminNotificationTemplatesByTemplateIdPreviewResponse = unknown;

export interface PostAdminNotificationTemplatesByTemplateIdResendRequest {
  path: {
    templateId: string;
  };
  body: {
    recipient: string;
    payload?: Record<string, unknown>;
  };
}

export type PostAdminNotificationTemplatesByTemplateIdResendResponse = unknown;

export type GetAdminAnnouncementsResponse = unknown;

export interface PostAdminAnnouncementsRequest {
  body: {
    title: string;
    body: string;
    audience?: {
      roles?: string[];
      userIds?: string[];
    };
  };
}

export type PostAdminAnnouncementsResponse = unknown;

export interface GetAdminAnnouncementsByAnnouncementIdRequest {
  path: {
    announcementId: string;
  };
}

export type GetAdminAnnouncementsByAnnouncementIdResponse = unknown;

export interface PatchAdminAnnouncementsByAnnouncementIdRequest {
  path: {
    announcementId: string;
  };
}

export type PatchAdminAnnouncementsByAnnouncementIdResponse = unknown;

export interface GetAdminAnnouncementsByAnnouncementIdPreviewRequest {
  path: {
    announcementId: string;
  };
}

export type GetAdminAnnouncementsByAnnouncementIdPreviewResponse = unknown;

export interface PostAdminAnnouncementsByAnnouncementIdSendRequest {
  path: {
    announcementId: string;
  };
  body: {
    confirm: boolean;
    scheduledAt?: string;
  };
}

export type PostAdminAnnouncementsByAnnouncementIdSendResponse = unknown;

export interface PostAdminAnnouncementsByAnnouncementIdCancelRequest {
  path: {
    announcementId: string;
  };
}

export type PostAdminAnnouncementsByAnnouncementIdCancelResponse = unknown;

export type GetAuthSessionsResponse = {
    status?: string;
    sessions?: {
      id?: string;
      userAgent?: string | null;
      ipAddress?: string | null;
      createdAt?: string;
      lastUsedAt?: string;
      expiresAt?: string;
      current?: boolean;
    }[];
  };

export interface DeleteAuthSessionsRequest {
  query?: {
    keepCurrent?: boolean;
  };
}

export type DeleteAuthSessionsResponse = {
    status?: string;
    revoked?: number;
  };

export interface DeleteAuthSessionsBySessionIdRequest {
  path: {
    sessionId: string;
  };
}

export type DeleteAuthSessionsBySessionIdResponse = void;

export interface PatchUsersByUserIdRoleRequest {
  path: {
    userId: string;
  };
  body: {
    role: "user" | "guide" | "leadGuide" | "admin";
  };
}

export type PatchUsersByUserIdRoleResponse = unknown;

export interface PostUsersByUserIdResetPasswordRequest {
  path: {
    userId: string;
  };
}

export type PostUsersByUserIdResetPasswordResponse = unknown;

export interface GetUsersByUserIdSessionsRequest {
  path: {
    userId: string;
  };
}

export type GetUsersByUserIdSessionsResponse = unknown;

export interface DeleteUsersByUserIdSessionsRequest {
  path: {
    userId: string;
  };
}

export type DeleteUsersByUserIdSessionsResponse = unknown;

export interface DeleteUsersByUserIdSessionsBySessionIdRequest {
  path: {
    userId: string;
    sessionId: string;
  };
}

export type DeleteUsersByUserIdSessionsBySessionIdResponse = void;

export interface PostReviewsByReviewIdReportRequest {
  path: {
    reviewId: string;
  };
  body: {
    reason: "spam" | "abuse" | "off_topic" | "false_information" | "other";
    details?: string;
  };
}

export type PostReviewsByReviewIdReportResponse = unknown;

export interface GetReviewsReportsRequest {
  query?: {
    status?: "pending" | "resolved" | "dismissed";
    reason?: "spam" | "abuse" | "off_topic" | "false_information" | "other";
    review?: string;
    reporter?: string;
    page?: number;
    limit?: number;
  };
}

export type GetReviewsReportsResponse = unknown;

export interface PatchReviewsReportsByReportIdRequest {
  path: {
    reportId: string;
  };
  body: {
    status: "resolved" | "dismissed";
    action?: "hide" | "restore" | "none";
    resolution?: string;
  };
}

export type PatchReviewsReportsByReportIdResponse = unknown;

export interface PatchReviewsByReviewIdStatusRequest {
  path: {
    reviewId: string;
  };
  body: {
    status: "published" | "hidden";
    reason?: string;
  };
}

export type PatchReviewsByReviewIdStatusResponse = unknown;

export type GetAdminSummaryResponse = unknown;

export type GetAdminOverviewResponse = {
    status?: string;
    overview?: Schema.AdminOverview;
  };

export interface GetAdminNotificationsRequest {
  query?: {
    page?: number;
    limit?: number;
  };
}

export type GetAdminNotificationsResponse = unknown;

export interface PostPayoutAccountsOnboardingRequest {
  body?: {
    /** Admin only; onboard another user */
    user?: string;
  };
}

export type PostPayoutAccountsOnboardingResponse = unknown;

export type GetPayoutAccountsMeResponse = unknown;

export interface GetPayoutAccountsRequest {
  query?: {
    status?: "pending" | "onboarding" | "active" | "restricted" | "disabled";
    user?: string;
    page?: number;
    limit?: number;
  };
}

export type GetPayoutAccountsResponse = unknown;

export interface GetPayoutAccountsByAccountIdRequest {
  path: {
    accountId: string;
  };
}

export type GetPayoutAccountsByAccountIdResponse = unknown;

export interface PostPayoutAccountsByAccountIdOnboardingLinkRequest {
  path: {
    accountId: string;
  };
}

export type PostPayoutAccountsByAccountIdOnboardingLinkResponse = unknown;

export interface PostPayoutAccountsByAccountIdSyncRequest {
  path: {
    accountId: string;
  };
}

export type PostPayoutAccountsByAccountIdSyncResponse = unknown;

export interface GetBookingsRequest {
  query?: {
    status?: "pending" | "confirmed" | "completed" | "cancelled" | "no-show";
    tour?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetBookingsResponse = unknown;

export interface PostBookingsRequest {
  headers?: {
    "Idempotency-Key"?: string;
  };
  body: Schema.BookingInput;
}

export type PostBookingsResponse = {
    status?: string;
    booking?: Schema.Booking;
  };

export interface GetBookingsAvailabilityByTourIdRequest {
  path: {
    tourId: string;
  };
  query?: {
    /** Exact YYYY-MM-DD calendar date */
    date?: string;
  };
}

export type GetBookingsAvailabilityByTourIdResponse = unknown;

export interface GetBookingsByBookingIdRequest {
  path: {
    bookingId: string;
  };
}

export type GetBookingsByBookingIdResponse = unknown;

export interface PostBookingsByBookingIdCancelRequest {
  path: {
    bookingId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostBookingsByBookingIdCancelResponse = unknown;

export interface PostBookingsByBookingIdConfirmRequest {
  path: {
    bookingId: string;
  };
}

export type PostBookingsByBookingIdConfirmResponse = unknown;

export interface PostBookingsByBookingIdCompleteRequest {
  path: {
    bookingId: string;
  };
}

export type PostBookingsByBookingIdCompleteResponse = unknown;

export interface PostBookingsByBookingIdNoShowRequest {
  path: {
    bookingId: string;
  };
}

export type PostBookingsByBookingIdNoShowResponse = unknown;

export type GetUsersMeResponse = {
    status?: string;
    user?: Schema.User;
  };

export type GetUsersMePermissionsResponse = Schema.EffectivePermissions & {
    status?: string;
  };

export interface GetUsersMeReviewsRequest {
  query?: {
    rating?: number;
    user?: string;
    tour?: string;
    attraction?: string;
    sortBy?: "rating" | "-rating" | "createdAt" | "-createdAt" | "popularity";
    limit?: number;
    page?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetUsersMeReviewsResponse = {
    status?: string;
    review?: Schema.PaginationMeta & {
      results?: Schema.Review[];
    };
  };

export type PostUsersDeactivateResponse = void;

export interface PostProfilesRequest {
  body: {
    /** JSON object with firstName, lastName, age */
    personal_info?: string;
    /** JSON object with phone, email, and social_media */
    contact_details?: string;
    /** JSON array of emergency contacts */
    emergency_contacts?: string;
    /** Profile photo, up to 4 MB */
    photo?: Blob;
  };
}

export type PostProfilesResponse = {
    status?: string;
    newProfile?: Schema.Profile;
  };

export interface GetProfilesByProfileIdRequest {
  path: {
    profileId: string;
  };
}

export type GetProfilesByProfileIdResponse = {
    status?: string;
    data?: Schema.Profile;
  };

export interface PatchProfilesByProfileIdRequest {
  path: {
    profileId: string;
  };
  body: {
    personal_info?: string;
    contact_details?: string;
    emergency_contacts?: string;
    /** Profile photo, up to 4 MB */
    photo?: Blob;
  };
}

export type PatchProfilesByProfileIdResponse = unknown;

export interface DeleteProfilesByProfileIdRequest {
  path: {
    profileId: string;
  };
  query?: {
    reason?: string;
  };
}

export type DeleteProfilesByProfileIdResponse = void;

export interface GetDestinationsRequest {
  query?: {
    name?: string;
    sortBy?: string;
    limit?: number;
    page?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetDestinationsResponse = {
    status?: string;
    destinations?: Schema.PaginationMeta & {
      results?: Schema.Destination[];
    };
  };

export interface PostDestinationsRequest {
  body: {
    name: string;
    summary: string;
    description?: string;
    /** JSON array of strings */
    keywords?: string;
    /** JSON GeoJSON Point in [longitude, latitude] order */
    location: string;
    cover?: Blob;
  };
}

export type PostDestinationsResponse = Schema.Destination;

export interface GetDestinationsByDestinationIdRequest {
  path: {
    destinationId: string;
  };
}

export type GetDestinationsByDestinationIdResponse = Schema.Destination;

export interface PatchDestinationsByDestinationIdRequest {
  path: {
    destinationId: string;
  };
  body: {
    name?: string;
    summary?: string;
    description?: string;
    keywords?: string;
    location?: string;
    cover?: Blob;
  };
}

export type PatchDestinationsByDestinationIdResponse = unknown;

export interface DeleteDestinationsByDestinationIdRequest {
  path: {
    destinationId: string;
  };
}

export type DeleteDestinationsByDestinationIdResponse = void;

export interface GetDestinationsDestinationsWithinByDistanceCenterByLatLngUnitByUnitRequest {
  path: {
    distance: number;
    latLng: string;
    unit: "km" | "mi";
  };
}

export type GetDestinationsDestinationsWithinByDistanceCenterByLatLngUnitByUnitResponse = unknown;

export interface GetDestinationsDistancesByLatLngUnitByUnitRequest {
  path: {
    latLng: string;
    unit: "km" | "mi";
  };
}

export type GetDestinationsDistancesByLatLngUnitByUnitResponse = unknown;

export interface GetAttractionsRequest {
  query?: {
    attractionName?: string;
    category?: string;
    slug?: string;
    destination?: string;
    ratingsAverage?: number;
    sortBy?: string;
    limit?: number;
    page?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetAttractionsResponse = {
    status?: string;
    attractions?: Schema.PaginationMeta & {
      results?: Schema.Attraction[];
    };
  };

export interface PostAttractionsRequest {
  body: {
    attractionName: string;
    altName?: string;
    category?: string;
    summary?: string;
    description?: string;
    openingHours?: string;
    slogan?: string;
    isAccessibleForFree?: boolean;
    publicAccess?: boolean;
    destination?: string;
    /** JSON GeoJSON Point */
    location: string;
    /** JSON array of up to 5 spots */
    highlightSpots?: string;
    mainImage?: Blob;
    images?: Blob[];
    highlightImages?: Blob[];
  };
}

export type PostAttractionsResponse = unknown;

export interface GetAttractionsByAttractionIdRequest {
  path: {
    attractionId: string;
  };
}

export type GetAttractionsByAttractionIdResponse = {
    status?: string;
    attraction?: Schema.Attraction;
  };

export interface PatchAttractionsByAttractionIdRequest {
  path: {
    attractionId: string;
  };
  body: {
    attractionName?: string;
    altName?: string;
    category?: string;
    summary?: string;
    description?: string;
    openingHours?: string;
    slogan?: string;
    isAccessibleForFree?: boolean;
    publicAccess?: boolean;
    destination?: string;
    location?: string;
    highlightSpots?: string;
    mainImage?: Blob;
    images?: Blob[];
    highlightImages?: Blob[];
  };
}

export type PatchAttractionsByAttractionIdResponse = unknown;

export interface DeleteAttractionsByAttractionIdRequest {
  path: {
    attractionId: string;
  };
}

export type DeleteAttractionsByAttractionIdResponse = void;

export type GetAttractionsTop5Response = unknown;

export type GetAttractionsAttractionStatsResponse = unknown;

export type GetAttractionsCategoriesResponse = {
    status?: string;
    results?: number;
    categories?: string[];
  };

export interface GetAttractionsSlugBySlugRequest {
  path: {
    slug: string;
  };
}

export type GetAttractionsSlugBySlugResponse = unknown;

export interface GetAttractionsAttractionsWithinByDistanceCenterByLatLngUnitByUnitRequest {
  path: {
    distance: number;
    latLng: string;
    unit: "km" | "mi";
  };
}

export type GetAttractionsAttractionsWithinByDistanceCenterByLatLngUnitByUnitResponse = unknown;

export interface GetAttractionsDistancesByLatLngUnitByUnitRequest {
  path: {
    latLng: string;
    unit: "km" | "mi";
  };
}

export type GetAttractionsDistancesByLatLngUnitByUnitResponse = unknown;

export interface GetAttractionsByAttractionIdToursRequest {
  path: {
    attractionId: string;
  };
}

export type GetAttractionsByAttractionIdToursResponse = unknown;

export interface PostAttractionsByAttractionIdToursRequest {
  path: {
    attractionId: string;
  };
  body: {
    name: string;
    duration: number;
    maxGroupSize: number;
    difficulty: "easy" | "medium" | "difficult";
    price: number;
    description: string;
    /** JSON array of ISO dates */
    startDates: string;
    /** JSON array of locations */
    locations: string;
    /** JSON array of user ids */
    guides: string;
    mainImage?: Blob;
    images?: Blob[];
  };
}

export type PostAttractionsByAttractionIdToursResponse = unknown;

export interface GetAttractionsByAttractionIdReviewsRequest {
  path: {
    attractionId: string;
  };
}

export type GetAttractionsByAttractionIdReviewsResponse = unknown;

export interface PostAttractionsByAttractionIdReviewsRequest {
  path: {
    attractionId: string;
  };
  body: {
    /** trimmed before length checks */
    review: string;
    rating: number;
  };
}

export type PostAttractionsByAttractionIdReviewsResponse = unknown;

export interface GetToursRequest {
  query?: {
    name?: string;
    category?: string;
    difficulty?: "easy" | "medium" | "difficult";
    attraction?: string;
    duration?: number;
    maxGroupSize?: number;
    price?: number;
    ratingsAverage?: number;
    sortBy?: string;
    limit?: number;
    page?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetToursResponse = {
    status?: string;
    tour?: Schema.PaginationMeta & {
      results?: Schema.Tour[];
    };
  };

export interface PostToursRequest {
  body: {
    name: string;
    category?: string;
    duration: number;
    maxGroupSize: number;
    difficulty: "easy" | "medium" | "difficult";
    price: number;
    priceDiscount?: number;
    summary?: string;
    description: string;
    secretTour?: boolean;
    /** JSON array of ISO dates */
    startDates: string;
    /** JSON array of locations */
    locations: string;
    /** JSON array of user ids */
    guides: string;
    attraction: string;
    /** JSON GeoJSON Point */
    location?: string;
    mainImage?: Blob;
    images?: Blob[];
  };
}

export type PostToursResponse = unknown;

export interface GetToursByTourIdRequest {
  path: {
    tourId: string;
  };
}

export type GetToursByTourIdResponse = {
    status?: string;
    tour?: Schema.Tour;
  };

export interface PatchToursByTourIdRequest {
  path: {
    tourId: string;
  };
  body: {
    name?: string;
    category?: string;
    duration?: number;
    maxGroupSize?: number;
    difficulty?: "easy" | "medium" | "difficult";
    price?: number;
    priceDiscount?: number;
    summary?: string;
    description?: string;
    secretTour?: boolean;
    startDates?: string;
    locations?: string;
    guides?: string;
    attraction?: string;
    location?: string;
    mainImage?: Blob;
    images?: Blob[];
  };
}

export type PatchToursByTourIdResponse = unknown;

export interface DeleteToursByTourIdRequest {
  path: {
    tourId: string;
  };
}

export type DeleteToursByTourIdResponse = void;

export type GetToursTop5Response = unknown;

export type GetToursTourStatsResponse = unknown;

export interface GetToursMonthlyPlanByYearRequest {
  path: {
    year: number;
  };
}

export type GetToursMonthlyPlanByYearResponse = unknown;

export interface GetToursSlugBySlugRequest {
  path: {
    slug: string;
  };
}

export type GetToursSlugBySlugResponse = unknown;

export interface GetToursToursWithinByDistanceCenterByLatLngUnitByUnitRequest {
  path: {
    distance: number;
    latLng: string;
    unit: "km" | "mi";
  };
}

export type GetToursToursWithinByDistanceCenterByLatLngUnitByUnitResponse = unknown;

export interface GetToursDistancesByLatLngUnitByUnitRequest {
  path: {
    latLng: string;
    unit: "km" | "mi";
  };
}

export type GetToursDistancesByLatLngUnitByUnitResponse = unknown;

export interface GetToursByTourIdReviewsRequest {
  path: {
    tourId: string;
  };
}

export type GetToursByTourIdReviewsResponse = unknown;

export interface PostToursByTourIdReviewsRequest {
  path: {
    tourId: string;
  };
  body: {
    /** trimmed before length checks */
    review: string;
    rating: number;
  };
}

export type PostToursByTourIdReviewsResponse = unknown;

export interface GetReviewsRequest {
  query?: {
    rating?: number;
    user?: string;
    tour?: string;
    attraction?: string;
    sortBy?: "rating" | "-rating" | "createdAt" | "-createdAt" | "popularity";
    limit?: number;
    page?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetReviewsResponse = {
    status?: string;
    review?: Schema.PaginationMeta & {
      results?: Schema.Review[];
    };
  };

export interface GetReviewsByReviewIdRequest {
  path: {
    reviewId: string;
  };
}

export type GetReviewsByReviewIdResponse = {
    status?: string;
    review?: Schema.Review;
  };

export interface PatchReviewsByReviewIdRequest {
  path: {
    reviewId: string;
  };
  body: {
    /** trimmed before length checks */
    review?: string;
    rating?: number;
  };
}

export type PatchReviewsByReviewIdResponse = unknown;

export interface DeleteReviewsByReviewIdRequest {
  path: {
    reviewId: string;
  };
  query?: {
    reason?: string;
  };
}

export type DeleteReviewsByReviewIdResponse = unknown;

export interface GetSearchAutocompleteRequest {
  query: {
    q: string;
    limit?: number;
    type?: Schema.DiscoveryTargetType;
  };
}

export type GetSearchAutocompleteResponse = {
    status?: string;
    query?: string;
    suggestions?: {
      tours?: Schema.AutocompleteSuggestion[];
      attractions?: Schema.AutocompleteSuggestion[];
      destinations?: Schema.AutocompleteSuggestion[];
    };
  };

export interface GetToursByTourIdSimilarRequest {
  path: {
    tourId: string;
  };
  query?: {
    limit?: number;
  };
}

export type GetToursByTourIdSimilarResponse = {
    status?: string;
    source?: {
      id?: string;
      name?: string;
      slug?: string | null;
    };
    similarTours?: Schema.SimilarTour[];
  };

export interface GetGuidesRequest {
  query?: {
    type?: "guide" | "operator";
    language?: string;
    specialty?: string;
    availability?: Schema.GuideAvailabilityStatus;
    page?: number;
    limit?: number;
  };
}

export type GetGuidesResponse = {
    status?: string;
    guides?: Schema.PaginationMeta & {
      results?: Schema.PublicGuide[];
    };
  };

export type GetGuidesMeResponse = {
    status?: string;
    guide?: Schema.GuideProfile;
  };

export interface PutGuidesMeRequest {
  body: {
    profileType?: "guide" | "operator";
    displayName?: string;
    bio?: string;
    licence?: {
      number?: string;
      authority?: string;
      issuedAt?: string | null;
      expiresAt?: string | null;
    };
    languages?: string[];
    specialties?: string[];
    availability?: {
      status?: Schema.GuideAvailabilityStatus;
      availableFrom?: string | null;
      availableUntil?: string | null;
      notes?: string;
    };
  };
}

export type PutGuidesMeResponse = unknown;

export type PostGuidesMeVerificationResponse = {
    status?: string;
    guide?: Schema.GuideProfile;
  };

export interface GetGuidesByGuideIdRequest {
  path: {
    guideId: string;
  };
}

export type GetGuidesByGuideIdResponse = {
    status?: string;
    guide?: Schema.PublicGuide;
  };

export interface GetAdminGuidesRequest {
  query?: {
    status?: Schema.GuideVerificationStatus;
    type?: "guide" | "operator";
    language?: string;
    specialty?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminGuidesResponse = {
    status?: string;
    guides?: Schema.PaginationMeta & {
      results?: Schema.GuideProfile[];
    };
  };

export interface PostAdminGuidesByGuideIdVerifyRequest {
  path: {
    guideId: string;
  };
}

export type PostAdminGuidesByGuideIdVerifyResponse = unknown;

export interface PostAdminGuidesByGuideIdRejectRequest {
  path: {
    guideId: string;
  };
  body: {
    reason: string;
  };
}

export type PostAdminGuidesByGuideIdRejectResponse = unknown;

export interface PostAdminGuidesByGuideIdSuspendRequest {
  path: {
    guideId: string;
  };
  body: {
    reason: string;
  };
}

export type PostAdminGuidesByGuideIdSuspendResponse = unknown;

export interface GetUsersMeFavouritesRequest {
  query?: {
    type?: Schema.DiscoveryTargetType;
    page?: number;
    limit?: number;
  };
}

export type GetUsersMeFavouritesResponse = {
    status?: string;
    favourites?: Schema.PaginationMeta & {
      results?: Schema.Favourite[];
    };
  };

export interface PostUsersMeFavouritesRequest {
  body: Schema.DiscoveryTargetInput;
}

export type PostUsersMeFavouritesResponse = unknown;

export interface DeleteUsersMeFavouritesByTargetTypeByTargetIdRequest {
  path: {
    targetType: Schema.DiscoveryTargetType;
    targetId: string;
  };
}

export type DeleteUsersMeFavouritesByTargetTypeByTargetIdResponse = void;

export type GetUsersMeWishlistsResponse = {
    status?: string;
    wishlists?: Schema.PaginationMeta & {
      results?: Schema.Wishlist[];
    };
  };

export interface PostUsersMeWishlistsRequest {
  body: {
    name: string;
    description?: string;
  };
}

export type PostUsersMeWishlistsResponse = unknown;

export interface GetUsersMeWishlistsByWishlistIdRequest {
  path: {
    wishlistId: string;
  };
}

export type GetUsersMeWishlistsByWishlistIdResponse = {
    status?: string;
    wishlist?: Schema.Wishlist;
  };

export interface PatchUsersMeWishlistsByWishlistIdRequest {
  path: {
    wishlistId: string;
  };
  body: {
    name?: string;
    description?: string;
  };
}

export type PatchUsersMeWishlistsByWishlistIdResponse = unknown;

export interface DeleteUsersMeWishlistsByWishlistIdRequest {
  path: {
    wishlistId: string;
  };
}

export type DeleteUsersMeWishlistsByWishlistIdResponse = void;

export interface PostUsersMeWishlistsByWishlistIdItemsRequest {
  path: {
    wishlistId: string;
  };
  body: Schema.DiscoveryTargetInput & {
    note?: string;
  };
}

export type PostUsersMeWishlistsByWishlistIdItemsResponse = unknown;

export interface DeleteUsersMeWishlistsByWishlistIdItemsByTargetTypeByTargetIdRequest {
  path: {
    wishlistId: string;
    targetType: Schema.DiscoveryTargetType;
    targetId: string;
  };
}

export type DeleteUsersMeWishlistsByWishlistIdItemsByTargetTypeByTargetIdResponse = unknown;

export type GetUsersMeItinerariesResponse = {
    status?: string;
    itineraries?: Schema.PaginationMeta & {
      results?: Schema.Itinerary[];
    };
  };

export interface PostUsersMeItinerariesRequest {
  body: {
    name: string;
    description?: string;
    startDate?: string | null;
    endDate?: string | null;
  };
}

export type PostUsersMeItinerariesResponse = unknown;

export interface GetUsersMeItinerariesByItineraryIdRequest {
  path: {
    itineraryId: string;
  };
}

export type GetUsersMeItinerariesByItineraryIdResponse = {
    status?: string;
    itinerary?: Schema.Itinerary;
  };

export interface PatchUsersMeItinerariesByItineraryIdRequest {
  path: {
    itineraryId: string;
  };
  body: {
    name?: string;
    description?: string;
    startDate?: string | null;
    endDate?: string | null;
  };
}

export type PatchUsersMeItinerariesByItineraryIdResponse = unknown;

export interface DeleteUsersMeItinerariesByItineraryIdRequest {
  path: {
    itineraryId: string;
  };
}

export type DeleteUsersMeItinerariesByItineraryIdResponse = void;

export interface PostUsersMeItinerariesByItineraryIdItemsRequest {
  path: {
    itineraryId: string;
  };
  body: Schema.DiscoveryTargetInput & {
    day?: number | null;
    order?: number;
    note?: string;
  };
}

export type PostUsersMeItinerariesByItineraryIdItemsResponse = unknown;

export interface PatchUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdRequest {
  path: {
    itineraryId: string;
    targetType: Schema.DiscoveryTargetType;
    targetId: string;
  };
  body: {
    day?: number | null;
    order?: number;
    note?: string;
  };
}

export type PatchUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdResponse = unknown;

export interface DeleteUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdRequest {
  path: {
    itineraryId: string;
    targetType: Schema.DiscoveryTargetType;
    targetId: string;
  };
}

export type DeleteUsersMeItinerariesByItineraryIdItemsByTargetTypeByTargetIdResponse = unknown;

export interface GetUsersMeRecentlyViewedRequest {
  query?: {
    type?: Schema.DiscoveryTargetType;
    limit?: number;
  };
}

export type GetUsersMeRecentlyViewedResponse = {
    status?: string;
    recentlyViewed?: Schema.RecentlyViewedItem[];
  };

export interface PostUsersMeRecentlyViewedRequest {
  body: Schema.DiscoveryTargetInput;
}

export type PostUsersMeRecentlyViewedResponse = {
    status?: string;
    viewed?: Schema.RecentlyViewedItem;
  };

export type DeleteUsersMeRecentlyViewedResponse = void;

export interface DeleteUsersMeRecentlyViewedByTargetTypeByTargetIdRequest {
  path: {
    targetType: Schema.DiscoveryTargetType;
    targetId: string;
  };
}

export type DeleteUsersMeRecentlyViewedByTargetTypeByTargetIdResponse = void;

export type GetAdminPromoCodesResponse = unknown;

export interface PostAdminPromoCodesRequest {
  body: Schema.PromoCodeInput;
}

export type PostAdminPromoCodesResponse = unknown;

export interface GetAdminPromoCodesByPromoCodeIdRequest {
  path: {
    promoCodeId: string;
  };
}

export type GetAdminPromoCodesByPromoCodeIdResponse = unknown;

export interface PatchAdminPromoCodesByPromoCodeIdRequest {
  path: {
    promoCodeId: string;
  };
  body: Schema.PromoCodeInput;
}

export type PatchAdminPromoCodesByPromoCodeIdResponse = unknown;

export interface PostAdminPromoCodesByPromoCodeIdDeactivateRequest {
  path: {
    promoCodeId: string;
  };
}

export type PostAdminPromoCodesByPromoCodeIdDeactivateResponse = unknown;

export type GetAdminGiftCardsResponse = unknown;

export interface PostAdminGiftCardsRequest {
  body: {
    code?: string;
    amountMinor: number;
    currency: "USD" | "ZiG";
    recipientName?: string;
    recipientEmail?: string;
    purchaserName?: string;
    purchaserEmail?: string;
    issuedTo?: string;
    expiresAt?: string;
  };
}

export type PostAdminGiftCardsResponse = unknown;

export interface GetAdminGiftCardsByGiftCardIdRequest {
  path: {
    giftCardId: string;
  };
}

export type GetAdminGiftCardsByGiftCardIdResponse = unknown;

export interface PatchAdminGiftCardsByGiftCardIdRequest {
  path: {
    giftCardId: string;
  };
}

export type PatchAdminGiftCardsByGiftCardIdResponse = unknown;

export interface PostAdminGiftCardsByGiftCardIdVoidRequest {
  path: {
    giftCardId: string;
  };
}

export type PostAdminGiftCardsByGiftCardIdVoidResponse = unknown;

export type GetAdminDepositSchedulesResponse = unknown;

export interface PostAdminDepositSchedulesRequest {
  body: {
    booking: string;
    depositPercentage: number;
    balanceDueAt?: string;
  };
}

export type PostAdminDepositSchedulesResponse = unknown;

export interface GetAdminDepositSchedulesByScheduleIdRequest {
  path: {
    scheduleId: string;
  };
}

export type GetAdminDepositSchedulesByScheduleIdResponse = unknown;

export interface GetBookingsByBookingIdPaymentScheduleRequest {
  path: {
    bookingId: string;
  };
}

export type GetBookingsByBookingIdPaymentScheduleResponse = unknown;

export interface PostBookingsByBookingIdPaymentScheduleRequest {
  path: {
    bookingId: string;
  };
  body: {
    depositPercentage: number;
    balanceDueAt?: string;
  };
}

export type PostBookingsByBookingIdPaymentScheduleResponse = unknown;

export interface PostBookingsByBookingIdGiftCardsRequest {
  path: {
    bookingId: string;
  };
  body: {
    code: string;
  };
}

export type PostBookingsByBookingIdGiftCardsResponse = unknown;

export interface PostAdminReconciliationImportsCsvRequest {
  body: {
    provider: "stripe" | "paynow";
    periodStart: string;
    periodEnd: string;
    source?: string;
    file: Blob;
  };
}

export type PostAdminReconciliationImportsCsvResponse = unknown;

export interface PostAdminReconciliationImportsRequest {
  body: Schema.SettlementImport;
}

export type PostAdminReconciliationImportsResponse = unknown;

export type GetAdminReconciliationReportsResponse = unknown;

export interface GetAdminReconciliationReportsByReportIdRequest {
  path: {
    reportId: string;
  };
}

export type GetAdminReconciliationReportsByReportIdResponse = unknown;

export type GetAdminReconciliationRunsResponse = unknown;

export interface PostAdminReconciliationRunsRequest {
  body: {
    reportId: string;
    includeUnreportedLocal?: boolean;
  };
}

export type PostAdminReconciliationRunsResponse = unknown;

export interface GetAdminReconciliationRunsByRunIdRequest {
  path: {
    runId: string;
  };
}

export type GetAdminReconciliationRunsByRunIdResponse = unknown;

export type GetAdminReconciliationExceptionsResponse = unknown;

export interface GetAdminReconciliationExceptionsByExceptionIdRequest {
  path: {
    exceptionId: string;
  };
}

export type GetAdminReconciliationExceptionsByExceptionIdResponse = unknown;

export interface PostAdminReconciliationExceptionsByExceptionIdResolveRequest {
  path: {
    exceptionId: string;
  };
  body: {
    resolution: string;
  };
}

export type PostAdminReconciliationExceptionsByExceptionIdResolveResponse = unknown;

export type GetAdminInvoicesResponse = unknown;

export interface PostAdminInvoicesRequest {
  body: {
    bookingId: string;
    dueAt?: string;
  };
}

export type PostAdminInvoicesResponse = unknown;

export interface GetAdminInvoicesByInvoiceIdRequest {
  path: {
    invoiceId: string;
  };
}

export type GetAdminInvoicesByInvoiceIdResponse = unknown;

export interface PostAdminInvoicesByInvoiceIdVoidRequest {
  path: {
    invoiceId: string;
  };
}

export type PostAdminInvoicesByInvoiceIdVoidResponse = unknown;

export interface PostAdminInvoicesByInvoiceIdCreditNotesRequest {
  path: {
    invoiceId: string;
  };
  body: {
    amountMinor: number;
    reason: string;
  };
}

export type PostAdminInvoicesByInvoiceIdCreditNotesResponse = unknown;

export interface GetAdminAccountingIntegrityRequest {
  query?: {
    currency?: "USD" | "ZiG";
    limit?: number;
  };
}

export type GetAdminAccountingIntegrityResponse = unknown;

export type GetAdminAccountingExportersResponse = unknown;

export type GetAdminAccountingExportsResponse = unknown;

export interface PostAdminAccountingExportsRequest {
  body: {
    kind: "accounting.ledger" | "accounting.invoices" | "accounting.credit-notes";
    format?: "csv" | "jsonl";
    filters?: Record<string, unknown>;
  };
}

export type PostAdminAccountingExportsResponse = unknown;

export interface GetAdminAccountingExportsByExportIdRequest {
  path: {
    exportId: string;
  };
}

export type GetAdminAccountingExportsByExportIdResponse = unknown;

export interface GetAdminAccountingExportsByExportIdDownloadRequest {
  path: {
    exportId: string;
  };
}

export type GetAdminAccountingExportsByExportIdDownloadResponse = unknown;

export type GetLegalResponse = Schema.PublicLegalListResponse;

export interface GetLegalByKindRequest {
  path: {
    kind: "privacy_policy" | "terms_of_service" | "refund_policy" | "partner_agreement_template" | "park_fee_notice";
  };
}

export type GetLegalByKindResponse = Schema.PublicLegalDocumentResponse;

export interface PostLegalAcceptancesRequest {
  body: Schema.PolicyAcceptanceRequest;
}

export type PostLegalAcceptancesResponse = Schema.PolicyAcceptanceResponse;

export interface GetAdminLegalDocumentsRequest {
  query?: {
    kind?: "privacy_policy" | "terms_of_service" | "refund_policy" | "partner_agreement_template" | "park_fee_notice";
    version?: string;
    status?: "draft" | "published" | "retired";
    page?: number;
    limit?: number;
  };
}

export type GetAdminLegalDocumentsResponse = Schema.LegalDocumentListResponse;

export interface PostAdminLegalDocumentsRequest {
  body: Schema.LegalDocumentCreateRequest;
}

export type PostAdminLegalDocumentsResponse = Schema.LegalDocumentResponse;

export interface GetAdminLegalDocumentsByDocumentIdRequest {
  path: {
    documentId: string;
  };
}

export type GetAdminLegalDocumentsByDocumentIdResponse = Schema.LegalDocumentResponse;

export interface PatchAdminLegalDocumentsByDocumentIdRequest {
  path: {
    documentId: string;
  };
  body: Schema.LegalDocumentUpdateRequest;
}

export type PatchAdminLegalDocumentsByDocumentIdResponse = Schema.LegalDocumentResponse;

export interface PostAdminLegalDocumentsByDocumentIdPublishRequest {
  path: {
    documentId: string;
  };
}

export type PostAdminLegalDocumentsByDocumentIdPublishResponse = Schema.LegalDocumentResponse;

export interface PostAdminLegalDocumentsByDocumentIdRetireRequest {
  path: {
    documentId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostAdminLegalDocumentsByDocumentIdRetireResponse = Schema.LegalDocumentResponse;

export type GetAdminLegalSettingsResponse = Schema.PlatformSettingsResponse;

export interface PutAdminLegalSettingsRequest {
  body: Schema.PlatformSettingsUpdateRequest;
}

export type PutAdminLegalSettingsResponse = Schema.PlatformSettingsResponse;

export type GetNotificationsPreferencesResponse = {
    status?: string;
    preferences?: Schema.NotificationPreferences;
  };

export interface PatchNotificationsPreferencesRequest {
  body: Schema.NotificationPreferences;
}

export type PatchNotificationsPreferencesResponse = {
    status?: string;
    preferences?: Schema.NotificationPreferences;
  };

export interface GetNotificationsUnsubscribeRequest {
  query: {
    token: string;
  };
}

export type GetNotificationsUnsubscribeResponse = string;

export interface GetAdminDeletionBatchesRequest {
  query?: {
    status?: "in_progress" | "completed" | "failed";
    rootResourceType?: "user" | "profile" | "attraction" | "tour" | "destination" | "review";
    actorId?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminDeletionBatchesResponse = unknown;

export interface GetAdminDeletionBatchesByBatchIdRequest {
  path: {
    batchId: string;
  };
}

export type GetAdminDeletionBatchesByBatchIdResponse = unknown;

export interface GetAdminNotificationOutboxRequest {
  query?: {
    status?: "pending" | "processing" | "sent" | "failed" | "skipped";
    type?: string;
    channel?: "email" | "sms" | "whatsapp";
    recipient?: string;
    template?: string;
    booking?: string;
    user?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminNotificationOutboxResponse = unknown;

export interface GetAdminNotificationOutboxByNotificationIdRequest {
  path: {
    notificationId: string;
  };
}

export type GetAdminNotificationOutboxByNotificationIdResponse = unknown;

export interface GetAdminWebhooksRequest {
  query?: {
    provider?: "stripe" | "paynow";
    status?: "processing" | "processed" | "failed" | "ignored";
    type?: string;
    eventId?: string;
    payment?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminWebhooksResponse = unknown;

export interface GetAdminWebhooksByWebhookEventIdRequest {
  path: {
    webhookEventId: string;
  };
}

export type GetAdminWebhooksByWebhookEventIdResponse = unknown;

export interface GetAdminJobsRequest {
  query?: {
    status?: "healthy" | "degraded" | "stale" | "running" | "never_run";
  };
}

export type GetAdminJobsResponse = unknown;

export interface GetAdminJobsByNameRequest {
  path: {
    name: string;
  };
}

export type GetAdminJobsByNameResponse = unknown;

export interface GetAdminSupportTicketsRequest {
  query?: {
    status?: "new" | "open" | "pending" | "resolved" | "closed";
    priority?: "low" | "normal" | "high" | "urgent";
    source?: "contact" | "booking_inquiry" | "email" | "admin" | "other";
    assignee?: string;
    user?: string;
    booking?: string;
    email?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminSupportTicketsResponse = unknown;

export interface GetAdminSupportTicketsByTicketIdRequest {
  path: {
    ticketId: string;
  };
  query?: {
    messagesPage?: number;
    messagesLimit?: number;
  };
}

export type GetAdminSupportTicketsByTicketIdResponse = unknown;

export interface PatchAdminSupportTicketsByTicketIdRequest {
  path: {
    ticketId: string;
  };
  body: {
    status?: "new" | "open" | "pending" | "resolved" | "closed";
    expectedStatus?: "new" | "open" | "pending" | "resolved" | "closed";
    priority?: "low" | "normal" | "high" | "urgent";
    assigneeId?: string | null;
  };
}

export type PatchAdminSupportTicketsByTicketIdResponse = unknown;

export interface GetAdminAnalyticsRevenueRequest {
  query?: {
    from?: string;
    to?: string;
    granularity?: "day" | "week" | "month";
    currency?: "USD" | "ZiG";
  };
}

export type GetAdminAnalyticsRevenueResponse = unknown;

export interface GetAdminAnalyticsTopToursRequest {
  query?: {
    from?: string;
    to?: string;
    currency?: "USD" | "ZiG";
    limit?: number;
  };
}

export type GetAdminAnalyticsTopToursResponse = unknown;

export interface GetAdminAnalyticsTopDestinationsRequest {
  query?: {
    from?: string;
    to?: string;
    currency?: "USD" | "ZiG";
    limit?: number;
  };
}

export type GetAdminAnalyticsTopDestinationsResponse = unknown;

export interface GetAdminAnalyticsConversionRequest {
  query?: {
    from?: string;
    to?: string;
  };
}

export type GetAdminAnalyticsConversionResponse = unknown;

export interface GetAdminAnalyticsCancellationsRequest {
  query?: {
    from?: string;
    to?: string;
    currency?: "USD" | "ZiG";
  };
}

export type GetAdminAnalyticsCancellationsResponse = unknown;

export interface GetAdminAnalyticsGuideEarningsRequest {
  query?: {
    from?: string;
    to?: string;
    currency?: "USD" | "ZiG";
    limit?: number;
  };
}

export type GetAdminAnalyticsGuideEarningsResponse = unknown;

export interface GetPaymentsRequest {
  query?: {
    status?: "requires_payment" | "requires_action" | "processing" | "requires_capture" | "requires_reconciliation" | "succeeded" | "failed" | "cancelled" | "partially_refunded" | "refunded";
    provider?: "stripe" | "paynow";
    booking?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetPaymentsResponse = unknown;

export interface PostPaymentsRequest {
  headers?: {
    "Idempotency-Key"?: string;
  };
  body: Schema.PaymentInput;
}

export type PostPaymentsResponse = {
    status?: string;
    payment?: Schema.Payment;
    clientSecret?: string | null;
  };

export interface GetPaymentsLedgerRequest {
  query?: {
    type?: "charge" | "refund" | "payout" | "adjustment";
    currency?: "USD" | "ZiG";
    direction?: "in" | "out";
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  };
}

export type GetPaymentsLedgerResponse = {
    status?: string;
    ledger?: {
      results?: Schema.LedgerEntry[];
      page?: number;
      limit?: number;
      totalPages?: number;
      totalResults?: number;
    } & {
      totals?: Schema.LedgerTotals[];
    };
  };

export interface GetPaymentsByPaymentIdRequest {
  path: {
    paymentId: string;
  };
}

export type GetPaymentsByPaymentIdResponse = unknown;

export interface PostPaymentsByPaymentIdSyncRequest {
  path: {
    paymentId: string;
  };
}

export type PostPaymentsByPaymentIdSyncResponse = unknown;

export interface PostPaymentsByPaymentIdCancelRequest {
  path: {
    paymentId: string;
  };
}

export type PostPaymentsByPaymentIdCancelResponse = unknown;

export interface PostPaymentsByPaymentIdCaptureRequest {
  path: {
    paymentId: string;
  };
}

export type PostPaymentsByPaymentIdCaptureResponse = unknown;

export interface PostPaymentsByPaymentIdRefundRequest {
  path: {
    paymentId: string;
  };
  body?: Schema.RefundInput;
}

export type PostPaymentsByPaymentIdRefundResponse = {
    status?: string;
    refund?: Schema.Refund;
  };

export interface GetPaymentsByPaymentIdRefundsRequest {
  path: {
    paymentId: string;
  };
  query?: {
    status?: "pending" | "requires_reconciliation" | "succeeded" | "failed";
    page?: number;
    limit?: number;
  };
}

export type GetPaymentsByPaymentIdRefundsResponse = unknown;

export interface PostPaymentsByPaymentIdRefundsRequest {
  path: {
    paymentId: string;
  };
}

export type PostPaymentsByPaymentIdRefundsResponse = unknown;

export interface PostRefundsByRefundIdCompleteRequest {
  path: {
    refundId: string;
  };
  body: {
    /** Bank or payment-provider reference proving the refund was paid */
    evidenceReference: string;
  };
}

export type PostRefundsByRefundIdCompleteResponse = unknown;

export interface GetPayoutsRequest {
  query?: {
    status?: "pending" | "processing" | "paid" | "partially_reversed" | "failed";
    provider?: "stripe_connect" | "paynow" | "manual";
    currency?: "USD" | "ZiG";
    page?: number;
    limit?: number;
  };
}

export type GetPayoutsResponse = unknown;

export interface PostPayoutsRequest {
  headers?: {
    "Idempotency-Key"?: string;
  };
  body: Schema.PayoutInput;
}

export type PostPayoutsResponse = {
    status?: string;
    payout?: Schema.Payout;
  };

export interface GetPayoutsByPayoutIdRequest {
  path: {
    payoutId: string;
  };
}

export type GetPayoutsByPayoutIdResponse = unknown;

export interface PostPayoutsByPayoutIdMarkPaidRequest {
  path: {
    payoutId: string;
  };
  body?: {
    reference?: string;
  };
}

export type PostPayoutsByPayoutIdMarkPaidResponse = unknown;

export interface PostPayoutsByPayoutIdFailRequest {
  path: {
    payoutId: string;
  };
  body?: {
    reason?: string;
  };
}

export type PostPayoutsByPayoutIdFailResponse = unknown;

export interface PostWebhooksStripeRequest {
  headers: {
    "Stripe-Signature": string;
  };
  body: Record<string, unknown>;
}

export type PostWebhooksStripeResponse = unknown;

export interface PostWebhooksPaynowRequest {
  body: Record<string, string>;
}

export type PostWebhooksPaynowResponse = unknown;

export interface PostOauthTokenRequest {
  body: {
    grant_type: "client_credentials";
    client_id?: string;
    client_secret?: string;
    scope?: string;
  };
}

export type PostOauthTokenResponse = Schema.OAuthToken;

export type GetPartnerMeResponse = {
    status?: string;
    client?: Schema.PartnerApiClient;
  };

export interface GetPartnerMeUsageRequest {
  query?: {
    days?: number;
  };
}

export type GetPartnerMeUsageResponse = {
    status?: string;
    usage?: Schema.ApiClientUsage;
  };

export type GetPartnerToursResponse = unknown;

export interface GetPartnerToursByTourIdRequest {
  path: {
    tourId: string;
  };
}

export type GetPartnerToursByTourIdResponse = unknown;

export type GetPartnerAttractionsResponse = unknown;

export interface GetPartnerAttractionsByAttractionIdRequest {
  path: {
    attractionId: string;
  };
}

export type GetPartnerAttractionsByAttractionIdResponse = unknown;

export type GetPartnerDestinationsResponse = unknown;

export interface GetPartnerDestinationsByDestinationIdRequest {
  path: {
    destinationId: string;
  };
}

export type GetPartnerDestinationsByDestinationIdResponse = unknown;

export type GetPartnerGuidesResponse = unknown;

export interface GetAdminApiClientsRequest {
  query?: {
    active?: boolean;
    scope?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminApiClientsResponse = unknown;

export interface PostAdminApiClientsRequest {
  body: {
    name: string;
    description?: string;
    scopes?: Schema.ApiClientScope[];
    quotaPerMinute?: number;
    quotaPerDay?: number;
  };
}

export type PostAdminApiClientsResponse = unknown;

export interface GetAdminApiClientsByClientIdRequest {
  path: {
    clientId: string;
  };
}

export type GetAdminApiClientsByClientIdResponse = unknown;

export interface PatchAdminApiClientsByClientIdRequest {
  path: {
    clientId: string;
  };
  body: {
    name?: string;
    description?: string;
    scopes?: Schema.ApiClientScope[];
    quotaPerMinute?: number;
    quotaPerDay?: number;
    active?: boolean;
  };
}

export type PatchAdminApiClientsByClientIdResponse = unknown;

export interface PostAdminApiClientsByClientIdRotateSecretRequest {
  path: {
    clientId: string;
  };
}

export type PostAdminApiClientsByClientIdRotateSecretResponse = unknown;

export interface PostAdminApiClientsByClientIdDeactivateRequest {
  path: {
    clientId: string;
  };
}

export type PostAdminApiClientsByClientIdDeactivateResponse = unknown;

export interface GetAdminApiClientsByClientIdUsageRequest {
  path: {
    clientId: string;
  };
  query?: {
    days?: number;
  };
}

export type GetAdminApiClientsByClientIdUsageResponse = {
    status?: string;
    usage?: Schema.ApiClientUsage;
  };

export interface GetAdminOutboundWebhooksRequest {
  query?: {
    active?: boolean;
    event?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminOutboundWebhooksResponse = unknown;

export interface PostAdminOutboundWebhooksRequest {
  body: {
    name: string;
    url: string;
    events: string[];
    active?: boolean;
  };
}

export type PostAdminOutboundWebhooksResponse = unknown;

export interface GetAdminOutboundWebhooksDeliveriesRequest {
  query?: {
    webhook?: string;
    eventType?: string;
    status?: "pending" | "processing" | "retrying" | "delivered" | "dead_letter";
    eventId?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminOutboundWebhooksDeliveriesResponse = {
    status?: string;
    deliveries?: {
      results?: Schema.OutboundWebhookDelivery[];
      page?: number;
      limit?: number;
      totalPages?: number;
      totalResults?: number;
    };
  };

export interface GetAdminOutboundWebhooksDeliveriesByDeliveryIdRequest {
  path: {
    deliveryId: string;
  };
}

export type GetAdminOutboundWebhooksDeliveriesByDeliveryIdResponse = {
    status?: string;
    delivery?: Schema.OutboundWebhookDelivery;
  };

export interface PostAdminOutboundWebhooksDeliveriesByDeliveryIdRetryRequest {
  path: {
    deliveryId: string;
  };
}

export type PostAdminOutboundWebhooksDeliveriesByDeliveryIdRetryResponse = unknown;

export interface GetAdminOutboundWebhooksByWebhookIdRequest {
  path: {
    webhookId: string;
  };
}

export type GetAdminOutboundWebhooksByWebhookIdResponse = unknown;

export interface PatchAdminOutboundWebhooksByWebhookIdRequest {
  path: {
    webhookId: string;
  };
  body: {
    name?: string;
    url?: string;
    events?: string[];
    active?: boolean;
  };
}

export type PatchAdminOutboundWebhooksByWebhookIdResponse = unknown;

export interface DeleteAdminOutboundWebhooksByWebhookIdRequest {
  path: {
    webhookId: string;
  };
}

export type DeleteAdminOutboundWebhooksByWebhookIdResponse = void;

export interface PostAdminOutboundWebhooksByWebhookIdRotateSecretRequest {
  path: {
    webhookId: string;
  };
}

export type PostAdminOutboundWebhooksByWebhookIdRotateSecretResponse = unknown;

export type GetPrivacyConsentsResponse = Schema.ConsentListResponse;

export interface PutPrivacyConsentsByPurposeRequest {
  path: {
    purpose: "marketing_email" | "marketing_sms" | "marketing_whatsapp";
  };
  body: Schema.ConsentUpdateRequest;
}

export type PutPrivacyConsentsByPurposeResponse = Schema.ConsentResponse;

export interface PostPrivacyAccessRequestsRequest {
  body?: {
    reason?: string;
  };
}

export type PostPrivacyAccessRequestsResponse = Schema.PrivacyAccessResponse;

export interface PostPrivacyErasureRequestsRequest {
  body: Schema.PrivacyErasureRequest;
}

export type PostPrivacyErasureRequestsResponse = Schema.PrivacyRequestResponse;

export interface GetPrivacyRequestsRequest {
  query?: {
    status?: "pending" | "completed" | "rejected" | "cancelled";
    type?: "access" | "erasure";
    page?: number;
    limit?: number;
  };
}

export type GetPrivacyRequestsResponse = Schema.PrivacyRequestListResponse;

export interface GetPrivacyRequestsByRequestIdRequest {
  path: {
    requestId: string;
  };
}

export type GetPrivacyRequestsByRequestIdResponse = Schema.PrivacyRequestResponse;

export interface PostPrivacyRequestsByRequestIdCancelRequest {
  path: {
    requestId: string;
  };
}

export type PostPrivacyRequestsByRequestIdCancelResponse = Schema.PrivacyRequestResponse;

export interface GetAdminPrivacyRequestsRequest {
  query?: {
    status?: "pending" | "completed" | "rejected" | "cancelled";
    type?: "access" | "erasure";
    page?: number;
    limit?: number;
  };
}

export type GetAdminPrivacyRequestsResponse = Schema.PrivacyRequestListResponse;

export interface GetAdminPrivacyRequestsByRequestIdRequest {
  path: {
    requestId: string;
  };
}

export type GetAdminPrivacyRequestsByRequestIdResponse = Schema.PrivacyRequestResponse;

export interface PostAdminPrivacyRequestsByRequestIdDecisionRequest {
  path: {
    requestId: string;
  };
  body: {
    decision: "approve" | "reject";
    note?: string;
  };
}

export type PostAdminPrivacyRequestsByRequestIdDecisionResponse = Schema.PrivacyRequestResponse;

export type GetGiftCardsProductsResponse = {
    status?: string;
    products?: Schema.GiftCardProduct[];
  };

export interface PostGiftCardsOrdersRequest {
  headers?: {
    "Idempotency-Key"?: string;
  };
  body: {
    productId: string;
    provider: "stripe" | "paynow";
    method?: string;
    phone?: string;
    purchaserName: string;
    purchaserEmail: string;
    recipientName?: string;
    recipientEmail?: string;
  };
}

export type PostGiftCardsOrdersResponse = {
    status?: string;
    replayed?: boolean;
    order?: Schema.GiftCardOrder;
    checkout?: Schema.GiftCardCheckout;
    receiptToken?: string;
    receiptTokenExpiresAt?: string;
  };

export interface GetGiftCardsOrdersByOrderIdRequest {
  path: {
    orderId: string;
  };
  headers: {
    "X-Gift-Card-Receipt-Token": string;
  };
}

export type GetGiftCardsOrdersByOrderIdResponse = {
    status?: string;
    order?: Schema.GiftCardOrder;
    giftCard?: Schema.GiftCardClaim;
  };

export interface PostGiftCardsBalanceRequest {
  body: {
    code: string;
    email: string;
  };
}

export type PostGiftCardsBalanceResponse = {
    status?: string;
    giftCard?: Schema.GiftCardClaim;
  };

export interface GetAdminGiftCardOrdersExceptionsRequest {
  query?: {
    status?: "open" | "resolved";
    order?: string;
    page?: number;
    limit?: number;
  };
}

export type GetAdminGiftCardOrdersExceptionsResponse = {
    status?: string;
    exceptions?: {
      results?: Schema.GiftCardOrderException[];
    };
  };

export interface PostAdminGiftCardOrdersExceptionsByExceptionIdResolveRequest {
  path: {
    exceptionId: string;
  };
  body: {
    resolution: string;
  };
}

export type PostAdminGiftCardOrdersExceptionsByExceptionIdResolveResponse = {
    status?: string;
    exception?: Schema.GiftCardOrderException;
  };

export type GetAdminReportsResponse = {
    status?: string;
    reports?: Schema.ReportDefinition[];
  };

export interface GetAdminReportsByReportKeyRunRequest {
  path: {
    reportKey: string;
  };
  query?: {
    from?: string;
    to?: string;
    relativeRange?: "7d" | "30d" | "90d" | "180d" | "365d";
    timezone?: string;
    currency?: "USD" | "ZiG";
    granularity?: "day" | "week" | "month";
    limit?: number;
  };
}

export type GetAdminReportsByReportKeyRunResponse = {
    status?: string;
    report?: Schema.ReportRun;
  };

export interface GetAdminAnalyticsLedgerSummaryRequest {
  query?: {
    from?: string;
    to?: string;
    relativeRange?: "7d" | "30d" | "90d" | "180d" | "365d";
    timezone?: string;
    currency?: "USD" | "ZiG";
    granularity?: "day" | "week" | "month";
  };
}

export type GetAdminAnalyticsLedgerSummaryResponse = {
    status?: string;
    report?: Schema.ReportRun;
  };

export interface GetAdminReportViewsRequest {
  query?: {
    reportKey?: string;
  };
}

export type GetAdminReportViewsResponse = {
    status?: string;
    views?: Schema.SavedReportView[];
  };

export interface PostAdminReportViewsRequest {
  body: {
    reportKey: string;
    name: string;
    /** Validated by the named report definition. */
    parameters?: Record<string, unknown>;
    isDefault?: boolean;
  };
}

export type PostAdminReportViewsResponse = {
    status?: string;
    view?: Schema.SavedReportView;
  };

export interface GetAdminReportViewsByViewIdRequest {
  path: {
    viewId: string;
  };
}

export type GetAdminReportViewsByViewIdResponse = {
    status?: string;
    view?: Schema.SavedReportView;
  };

export interface PatchAdminReportViewsByViewIdRequest {
  path: {
    viewId: string;
  };
  body: {
    name?: string;
    /** Revalidated against the current definition and refreshes definitionVersion. */
    parameters?: Record<string, unknown>;
    isDefault?: boolean;
  };
}

export type PatchAdminReportViewsByViewIdResponse = {
    status?: string;
    view?: Schema.SavedReportView;
  };

export interface DeleteAdminReportViewsByViewIdRequest {
  path: {
    viewId: string;
  };
}

export type DeleteAdminReportViewsByViewIdResponse = void;

export interface GetAdminReportViewsByViewIdRunRequest {
  path: {
    viewId: string;
  };
}

export type GetAdminReportViewsByViewIdRunResponse = {
    status?: string;
    report?: Schema.ReportRun;
    view?: Schema.SavedReportView;
  };

export interface PostAuthMfaVerifyRequest {
  body: {
    mfaToken: string;
    code: string;
  };
}

export type PostAuthMfaVerifyResponse = {
    user?: Schema.User;
    tokens?: Schema.AuthTokens;
  };

export type GetAuthMfaStatusResponse = unknown;

export interface PostAuthMfaSetupRequest {
  body: {
    password: string;
  };
}

export type PostAuthMfaSetupResponse = unknown;

export interface PostAuthMfaConfirmRequest {
  body: {
    code: string;
  };
}

export type PostAuthMfaConfirmResponse = unknown;

export interface PostAuthMfaDisableRequest {
  body: {
    password: string;
    code: string;
  };
}

export type PostAuthMfaDisableResponse = unknown;

export interface PostAuthMfaRecoveryCodesRequest {
  body: {
    password: string;
    code: string;
  };
}

export type PostAuthMfaRecoveryCodesResponse = unknown;

export type GetAdminSecurityPolicyResponse = unknown;

export interface PatchAdminSecurityPolicyRequest {
  body: {
    mfa?: {
      requiredRoles?: string[];
      challengeExpiryMinutes?: number;
      maxAttempts?: number;
    };
    adminIpAllowlist?: {
      enabled?: boolean;
      cidrs?: string[];
      roles?: string[];
    };
    session?: {
      accessTokenMinutes?: number;
      refreshTokenDays?: number;
      idleTimeoutMinutes?: number;
      maxActiveSessions?: number;
    };
    audit?: {
      retentionDays?: number;
    };
  };
}

export type PatchAdminSecurityPolicyResponse = unknown;

export interface PostAdminSecurityAuditExportsRequest {
  body: {
    format?: "csv" | "jsonl";
    filters?: Record<string, unknown>;
  };
}

export type PostAdminSecurityAuditExportsResponse = unknown;

export type GetAdminRolesResponse = unknown;

export interface PostAdminRolesRequest {
  body: {
    key: string;
    name: string;
    description?: string;
    permissions?: string[];
  };
}

export type PostAdminRolesResponse = unknown;

export type GetAdminRolesPermissionsResponse = unknown;

export interface GetAdminRolesByRoleKeyRequest {
  path: {
    roleKey: string;
  };
}

export type GetAdminRolesByRoleKeyResponse = unknown;

export interface PatchAdminRolesByRoleKeyRequest {
  path: {
    roleKey: string;
  };
  body: {
    name?: string;
    description?: string;
    permissions?: string[];
  };
}

export type PatchAdminRolesByRoleKeyResponse = unknown;

export interface DeleteAdminRolesByRoleKeyRequest {
  path: {
    roleKey: string;
  };
}

export type DeleteAdminRolesByRoleKeyResponse = void;

export interface PostAuthRestoreAccountRequest {
  body: {
    /** trimmed and lowercased */
    email: string;
  };
}

export type PostAuthRestoreAccountResponse = void;

export interface PostAuthRestoreAccountConfirmRequest {
  body: {
    token: string;
  };
}

export type PostAuthRestoreAccountConfirmResponse = unknown;

export interface GetRestoreRequestsRequest {
  query?: {
    status?: "pending" | "approved" | "rejected" | "cancelled";
  };
}

export type GetRestoreRequestsResponse = unknown;

export interface PostRestoreRequestsRequest {
  body: {
    resourceType: "user" | "profile" | "attraction" | "tour" | "destination" | "review";
    resourceId: string;
    reason: string;
  };
}

export type PostRestoreRequestsResponse = unknown;

export type GetRestoreRequestsMineResponse = unknown;

export interface PatchRestoreRequestsByRequestIdRequest {
  path: {
    requestId: string;
  };
  body: {
    status: "approved" | "rejected";
    decisionReason?: string;
  };
}

export type PatchRestoreRequestsByRequestIdResponse = unknown;

export interface DeleteRestoreRequestsByRequestIdRequest {
  path: {
    requestId: string;
  };
}

export type DeleteRestoreRequestsByRequestIdResponse = unknown;

export interface GetRestoreRequestsDeletedRequest {
  query: {
    resourceType: "user" | "profile" | "attraction" | "tour" | "destination" | "review";
    page?: number;
    limit?: number;
  };
}

export type GetRestoreRequestsDeletedResponse = unknown;

export interface GetRestoreRequestsDeletedByResourceTypeByIdRequest {
  path: {
    resourceType: string;
    id: string;
  };
}

export type GetRestoreRequestsDeletedByResourceTypeByIdResponse = unknown;

export interface DeleteRestoreRequestsPurgeByResourceTypeByIdRequest {
  path: {
    resourceType: string;
    id: string;
  };
}

export type DeleteRestoreRequestsPurgeByResourceTypeByIdResponse = unknown;

export interface GetAuditEventsRequest {
  query?: {
    action?: string;
    resourceType?: string;
    batchId?: string;
    sortBy?: "createdAt" | "-createdAt";
    page?: number;
    limit?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetAuditEventsResponse = unknown;

export interface PostSupportTicketsRequest {
  body: {
    subject: string;
    category?: "booking" | "payment" | "account" | "tour" | "other";
    message: string;
    name?: string;
    email?: string;
    phone?: string;
  };
}

export type PostSupportTicketsResponse = {
    status?: string;
    ticket?: Schema.PublicSupportTicket;
    accessToken?: string;
    accessTokenExpiresAt?: string;
  };

export interface GetSupportTicketsByTicketIdRequest {
  path: {
    ticketId: string;
  };
  headers?: {
    "X-Support-Access-Token"?: string;
  };
}

export type GetSupportTicketsByTicketIdResponse = {
    status?: string;
    ticket?: Schema.PublicSupportTicket;
  };

export interface PostSupportTicketsByTicketIdMessagesRequest {
  path: {
    ticketId: string;
  };
  headers?: {
    "X-Support-Access-Token"?: string;
  };
  body: {
    body: string;
  };
}

export type PostSupportTicketsByTicketIdMessagesResponse = {
    status?: string;
    ticket?: Schema.PublicSupportTicket;
    message?: Schema.PublicSupportMessage;
  };

export interface GetUsersMeInvoicesRequest {
  query?: {
    status?: string;
    currency?: "USD" | "ZiG";
    page?: number;
    limit?: number;
  };
}

export type GetUsersMeInvoicesResponse = {
    status?: string;
    invoices?: {
      results?: Schema.TravellerInvoice[];
    };
  };

export interface GetUsersMeInvoicesByInvoiceIdRequest {
  path: {
    invoiceId: string;
  };
}

export type GetUsersMeInvoicesByInvoiceIdResponse = {
    status?: string;
    invoice?: Schema.TravellerInvoice;
  };

export interface GetUsersMeInvoicesByInvoiceIdShareLinksRequest {
  path: {
    invoiceId: string;
  };
}

export type GetUsersMeInvoicesByInvoiceIdShareLinksResponse = {
    status?: string;
    results?: Schema.InvoiceShareLink[];
  };

export interface PostUsersMeInvoicesByInvoiceIdShareLinksRequest {
  path: {
    invoiceId: string;
  };
  body?: {
    expiresInDays?: number;
  };
}

export type PostUsersMeInvoicesByInvoiceIdShareLinksResponse = {
    status?: string;
    shareLink?: Schema.InvoiceShareLink;
  };

export interface DeleteUsersMeInvoicesByInvoiceIdShareLinksByShareIdRequest {
  path: {
    invoiceId: string;
    shareId: string;
  };
}

export type DeleteUsersMeInvoicesByInvoiceIdShareLinksByShareIdResponse = void;

export interface GetPublicInvoicesByTokenRequest {
  path: {
    token: string;
  };
}

export type GetPublicInvoicesByTokenResponse = {
    status?: string;
    invoice?: Schema.TravellerInvoice;
    share?: {
      expiresAt?: string;
    };
  };

export interface GetUsersMeAnnouncementsRequest {
  query?: {
    cursor?: string;
    limit?: number;
  };
}

export type GetUsersMeAnnouncementsResponse = {
    status?: string;
    results?: Schema.InboxItem[];
    nextCursor?: string | null;
    unreadCount?: number;
  };

export interface PostUsersMeAnnouncementsByAnnouncementIdReadRequest {
  path: {
    announcementId: string;
  };
}

export type PostUsersMeAnnouncementsByAnnouncementIdReadResponse = {
    status?: string;
    delivery?: Schema.InboxItem;
    unreadCount?: number;
  };

export interface PostAuthRegisterRequest {
  body: {
    /** trimmed */
    username: string;
    /** trimmed and lowercased; must be unique */
    email: string;
    /** At least one number and one letter */
    password: string;
  };
}

export type PostAuthRegisterResponse = {
    status?: string;
    message?: string;
  };

export interface PostAuthLoginRequest {
  body: {
    /** Plain required string; malformed addresses are not rejected here. */
    email: string;
    password: string;
  };
}

export type PostAuthLoginResponse = {
    user?: Schema.User;
    tokens?: Schema.AuthTokens;
  };

export interface PostAuthLogoutRequest {
  body: {
    refreshToken: string;
  };
}

export type PostAuthLogoutResponse = void;

export interface PostAuthRefreshTokensRequest {
  body: {
    refreshToken: string;
  };
}

export type PostAuthRefreshTokensResponse = Schema.AuthTokens;

export interface PostAuthForgotPasswordRequest {
  body: {
    /** trimmed and lowercased */
    email: string;
  };
}

export type PostAuthForgotPasswordResponse = void;

export interface PostAuthResetPasswordRequest {
  query?: {
    token?: string;
  };
  body: {
    /** The reset password token (preferred over the query parameter) */
    token?: string;
    /** At least one number and one letter */
    password: string;
  };
}

export type PostAuthResetPasswordResponse = void;

export type PostAuthSendVerificationEmailResponse = void;

export interface PostAuthVerifyEmailRequest {
  query?: {
    token?: string;
  };
  body?: {
    /** The verify email token */
    token?: string;
  };
}

export type PostAuthVerifyEmailResponse = void;

export interface PatchAuthChangePasswordRequest {
  body: {
    currentPassword: string;
    /** At least one number and one letter */
    password: string;
  };
}

export type PatchAuthChangePasswordResponse = unknown;

export type GetAuthEmailChangeResponse = unknown;

export interface PostAuthEmailChangeRequest {
  body: {
    newEmail: string;
    currentPassword: string;
    /** TOTP or recovery code when MFA is enabled */
    mfaCode?: string;
  };
}

export type PostAuthEmailChangeResponse = unknown;

export type DeleteAuthEmailChangeResponse = void;

export interface PostAuthEmailChangeConfirmRequest {
  query?: {
    token?: string;
  };
  body?: {
    token?: string;
  };
}

export type PostAuthEmailChangeConfirmResponse = unknown;

export interface GetUsersRequest {
  query?: {
    username?: string;
    role?: string;
    sortBy?: string;
    limit?: number;
    page?: number;
    cursor?: string;
    pagination?: "page" | "cursor";
  };
}

export type GetUsersResponse = {
    status?: string;
    users?: Schema.PaginationMeta & {
      results?: Schema.User[];
    };
  };

export interface PostUsersRequest {
  body: {
    /** trimmed */
    username: string;
    /** trimmed and lowercased; must be unique */
    email: string;
    /** At least one number and one letter */
    password: string;
    role: "user" | "guide" | "leadGuide" | "admin";
  };
}

export type PostUsersResponse = {
    status?: string;
    user?: Schema.User;
  };

export interface GetUsersByUserIdRequest {
  path: {
    userId: string;
  };
}

export type GetUsersByUserIdResponse = {
    status?: string;
    user?: Schema.User;
  };

export interface PatchUsersByUserIdRequest {
  path: {
    userId: string;
  };
  body: {
    /** trimmed */
    username?: string;
  };
}

export type PatchUsersByUserIdResponse = Schema.User;

export interface DeleteUsersByUserIdRequest {
  path: {
    userId: string;
  };
}

export type DeleteUsersByUserIdResponse = void;

export interface PostUsersByUserIdEmailChangeRequest {
  path: {
    userId: string;
  };
  body: {
    newEmail: string;
    /** The administrator's own current password */
    currentPassword: string;
    /** The administrator's TOTP or recovery code when MFA is enabled */
    mfaCode?: string;
  };
}

export type PostUsersByUserIdEmailChangeResponse = unknown;
