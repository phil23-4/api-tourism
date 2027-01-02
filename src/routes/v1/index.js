const express = require('express');
const authRoute = require('./auth.route');
const userRoute = require('./user.route');
const profileRoute = require('./profile.route');
const destinationRoute = require('./destination.route');
const attractionRoute = require('./attraction.route');
const tourRoute = require('./tour.route');
const reviewRoute = require('./review.route');
const docsRoute = require('./docs.route');
const restoreRequestRoute = require('./restoreRequest.route');
const auditEventRoute = require('./auditEvent.route');
const openapiRoute = require('./openapi.route');
const bookingRoute = require('./booking.route');
const paymentRoute = require('./payment.route');
const refundRoute = require('./refund.route');
const payoutRoute = require('./payout.route');
const notificationRoute = require('./notification.route');
const adminRoute = require('./admin.route');
const supportPublicRoute = require('./supportPublic.route');
const publicInvoiceRoute = require('./publicInvoice.route');
const giftCardPublicRoute = require('./giftCardPublic.route');
const searchRoute = require('./search.route');
const guideRoute = require('./guide.route');
const oauthRoute = require('./oauth.route');
const partnerRoute = require('./partner.route');
const payoutAccountRoute = require('./payoutAccount.route');
const privacyRoute = require('./privacy.route');
const legalRoute = require('./legal.route');
const config = require('../../config/config');

const router = express.Router();

const defaultRoutes = [
  {
    path: '/auth',
    route: authRoute,
  },
  {
    path: '/users',
    route: userRoute,
  },
  {
    path: '/profiles',
    route: profileRoute,
  },
  { path: '/destinations', route: destinationRoute },
  {
    path: '/attractions',
    route: attractionRoute,
  },
  {
    path: '/reviews',
    route: reviewRoute,
  },
  {
    path: '/tours',
    route: tourRoute,
  },
  {
    path: '/restore-requests',
    route: restoreRequestRoute,
  },
  {
    path: '/audit-events',
    route: auditEventRoute,
  },
  {
    path: '/openapi.json',
    route: openapiRoute,
  },
  {
    path: '/bookings',
    route: bookingRoute,
  },
  {
    path: '/payments',
    route: paymentRoute,
  },
  {
    path: '/refunds',
    route: refundRoute,
  },
  {
    path: '/payouts',
    route: payoutRoute,
  },
  {
    path: '/notifications',
    route: notificationRoute,
  },
  {
    path: '/privacy',
    route: privacyRoute,
  },
  {
    path: '/legal',
    route: legalRoute,
  },
  {
    path: '/admin',
    route: adminRoute,
  },
  {
    path: '/payout-accounts',
    route: payoutAccountRoute,
  },
  {
    path: '/support',
    route: supportPublicRoute,
  },
  {
    path: '/public/invoices',
    route: publicInvoiceRoute,
  },
  {
    path: '/gift-cards',
    route: giftCardPublicRoute,
  },
  {
    path: '/search',
    route: searchRoute,
  },
  {
    path: '/guides',
    route: guideRoute,
  },
  {
    path: '/oauth',
    route: oauthRoute,
  },
  {
    path: '/partner',
    route: partnerRoute,
  },
];

const devRoutes = [
  // routes available only in development mode
  {
    path: '/docs',
    route: docsRoute,
  },
];

defaultRoutes.forEach((route) => {
  router.use(route.path, route.route);
});

/* istanbul ignore next */
if (config.env === 'development') {
  devRoutes.forEach((route) => {
    router.use(route.path, route.route);
  });
}

module.exports = router;
