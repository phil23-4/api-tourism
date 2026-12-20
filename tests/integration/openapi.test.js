const request = require('supertest');
const app = require('../../src/app');

describe('OpenAPI artifact', () => {
  test('serves the generated OpenAPI document in production and development', async () => {
    const res = await request(app).get('/v1/openapi.json').expect(200);

    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.openapi).toBe('3.0.0');
    expect(res.body.info.title).toBe('Zim Tourism API');
    expect(res.body.paths['/auth/login']).toBeDefined();
    expect(res.body.paths['/admin/summary']).toBeDefined();
    expect(res.body.paths['/reviews/reports']).toBeDefined();
    expect(res.body.paths['/payout-accounts/onboarding']).toBeDefined();
    expect(res.body.paths['/auth/sessions']).toBeDefined();
    expect(res.body.paths['/users/me/permissions']).toBeDefined();
    expect(res.body.paths['/admin/overview']).toBeDefined();
    expect(res.body.paths['/admin/bulk-operations/actions']).toBeDefined();
    expect(res.body.paths['/admin/reports']).toBeDefined();
    expect(res.body.paths['/admin/reports/{reportKey}/run']).toBeDefined();
    expect(res.body.paths['/admin/report-views/{viewId}/run']).toBeDefined();
    expect(res.body.paths['/admin/analytics/ledger-summary']).toBeDefined();
    expect(res.body.paths['/admin/exports/exporters']).toBeDefined();
    expect(res.body.paths['/admin/reconciliation/imports/csv']).toBeDefined();
    expect(res.body.paths['/support/tickets']).toBeDefined();
    expect(res.body.paths['/users/me/invoices']).toBeDefined();
    expect(res.body.paths['/public/invoices/{token}']).toBeDefined();
    expect(res.body.paths['/users/me/announcements']).toBeDefined();
    expect(res.body.paths['/gift-cards/products']).toBeDefined();
    expect(res.body.paths['/gift-cards/orders']).toBeDefined();
    expect(res.body.paths['/gift-cards/orders/{orderId}']).toBeDefined();
    expect(res.body.paths['/gift-cards/balance']).toBeDefined();
    expect(res.body.components.schemas.Error.properties.errorCode).toBeDefined();
    expect(res.body.components.schemas.EffectivePermissions).toBeDefined();
    expect(res.body.components.schemas.BulkActionDescriptor).toBeDefined();
    expect(res.body.components.schemas.AdminOverview).toBeDefined();
    expect(res.body.components.schemas.ReportDefinition).toBeDefined();
    expect(res.body.components.schemas.ReportRun).toBeDefined();
    expect(res.body.components.schemas.SavedReportView).toBeDefined();
    expect(res.body.components.schemas.ExportKind).toBeDefined();
    expect(res.body.components.schemas.PublicSupportTicket).toBeDefined();
    expect(res.body.components.schemas.TravellerInvoice).toBeDefined();
    expect(res.body.components.schemas.InboxItem).toBeDefined();
    expect(res.body.components.schemas.GiftCardProduct).toBeDefined();
    expect(res.body.components.schemas.GiftCardOrder).toBeDefined();
    expect(res.body.components.schemas.GiftCardCheckout).toBeDefined();
  });
});
