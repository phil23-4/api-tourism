const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const authorize = require('../../middlewares/authorize');
const userValidation = require('../../validations/user.validation');
const userController = require('../../controllers/user.controller');
const emailChangeController = require('../../controllers/emailChange.controller');
const emailChangeValidation = require('../../validations/emailChange.validation');
const { sensitiveEmailLimiter } = require('../../middlewares/rateLimiter');
const profileRoute = require('./profile.route');
const userInvoiceRoute = require('./userInvoice.route');
const userAnnouncementRoute = require('./userAnnouncement.route');
const favouriteRoute = require('./favourite.route');
const wishlistRoute = require('./wishlist.route');
const itineraryRoute = require('./itinerary.route');
const recentlyViewedRoute = require('./recentlyViewed.route');

const router = express.Router();

router.use('/profile', profileRoute);
router.use('/:profileId/profile', profileRoute);
router.use('/me/invoices', userInvoiceRoute);
router.use('/me/announcements', userAnnouncementRoute);
router.use('/me/favourites', favouriteRoute);
router.use('/me/wishlists', wishlistRoute);
router.use('/me/itineraries', itineraryRoute);
router.use('/me/recently-viewed', recentlyViewedRoute);
router.get('/me', auth('manageUser'), validate(userValidation.getUser), userController.getUser);
router.get('/me/reviews', auth('manageReviews'), validate(userValidation.getReviews), userController.getReviews);
router.get('/me/permissions', auth(), userController.getMyPermissions);

// Delete LoggedIn User Account Route
router.post('/deactivate', auth('manageUser'), validate(userValidation.deleteUser), userController.deleteMyAccount);

router
  .route('/')
  .post(auth('manageUsers'), validate(userValidation.createUser), userController.createUser)
  .get(auth('getUsers'), validate(userValidation.getUsers), userController.getUsers);

router.patch(
  '/:userId/role',
  auth(),
  authorize('roles.manage'),
  validate(userValidation.updateUserRole),
  userController.updateUserRole
);
router.post(
  '/:userId/reset-password',
  auth('manageUsers'),
  sensitiveEmailLimiter,
  validate(userValidation.resetUserPassword),
  userController.resetUserPassword
);
router.post(
  '/:userId/email-change',
  auth('manageUsers'),
  sensitiveEmailLimiter,
  validate(emailChangeValidation.adminRequestEmailChange),
  emailChangeController.adminRequest
);
router.get(
  '/:userId/sessions',
  auth('manageUsers'),
  validate(userValidation.listUserSessions),
  userController.getUserSessions
);
router.delete(
  '/:userId/sessions',
  auth('manageUsers'),
  validate(userValidation.revokeUserSessions),
  userController.revokeUserSessions
);
router.delete(
  '/:userId/sessions/:sessionId',
  auth('manageUsers'),
  validate(userValidation.revokeUserSession),
  userController.revokeUserSession
);

router
  .route('/:userId')
  .get(auth('getUsers'), validate(userValidation.getUser), userController.getUser)
  .patch(auth('manageUsers'), validate(userValidation.updateUser), userController.updateUser)
  .delete(auth('manageUsers'), validate(userValidation.deleteUser), userController.deleteUser);

module.exports = router;

/**
 * @swagger
 * tags:
 *   name: Users
 *   description: User management and retrieval
 */

/**
 * @swagger
 * /users:
 *   post:
 *     summary: Create a user
 *     description: Only admins can create other users.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - email
 *               - password
 *               - role
 *             properties:
 *               username:
 *                 type: string
 *                 minLength: 3
 *                 maxLength: 30
 *                 description: trimmed
 *               email:
 *                 type: string
 *                 format: email
 *                 maxLength: 254
 *                 description: trimmed and lowercased; must be unique
 *               password:
 *                 type: string
 *                 format: password
 *                 minLength: 8
 *                 description: At least one number and one letter
 *               role:
 *                 type: string
 *                 enum: [user, guide, leadGuide, admin]
 *             example:
 *               username: fake name
 *               email: fake@example.com
 *               password: password1
 *               role: user
 *     responses:
 *       "201":
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *       "400":
 *         $ref: '#/components/responses/BadRequest'
 *       "409":
 *         $ref: '#/components/responses/DuplicateEmail'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "403":
 *         $ref: '#/components/responses/Forbidden'
 *
 *   get:
 *     summary: Get all users
 *     description: Only admins can retrieve all users.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: username
 *         schema:
 *           type: string
 *         description: Username
 *       - in: query
 *         name: role
 *         schema:
 *           type: string
 *         description: User role
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *         description: sort by query in the form of field:desc/asc (ex. username:asc)
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 10
 *         description: Maximum number of users
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: Page number
 *       - in: query
 *         name: cursor
 *         schema:
 *           type: string
 *           maxLength: 2048
 *         description: Opaque cursor returned as nextCursor in cursor pagination mode
 *       - in: query
 *         name: pagination
 *         schema:
 *           type: string
 *           enum: [page, cursor]
 *           default: page
 *         description: Set to cursor to start keyset pagination without a page count
 *     responses:
 *       "200":
 *         description: OK
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                 users:
 *                   allOf:
 *                     - $ref: '#/components/schemas/PaginationMeta'
 *                     - type: object
 *                       properties:
 *                         results:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/User'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "403":
 *         $ref: '#/components/responses/Forbidden'
 */

/**
 * @swagger
 * /users/{userId}:
 *   get:
 *     summary: Get a user
 *     description: Logged in users can fetch only their own user information. Only admins can fetch other users.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: User id
 *     responses:
 *       "200":
 *         description: OK
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "403":
 *         $ref: '#/components/responses/Forbidden'
 *       "404":
 *         $ref: '#/components/responses/NotFound'
 *
 *   patch:
 *     summary: Update a user
 *     description: Logged in users can only update their own information. Only admins can update other users.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: User id
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             minProperties: 1
 *             description: >
 *               Password changes and actual email changes are rejected here; use
 *               PATCH /auth/change-password and the verified email-change flow.
 *             properties:
 *               username:
 *                 type: string
 *                 minLength: 3
 *                 maxLength: 30
 *                 description: trimmed
 *             example:
 *               username: fake name
 *     responses:
 *       "200":
 *         description: OK
 *         content:
 *           application/json:
 *             schema:
 *                $ref: '#/components/schemas/User'
 *       "400":
 *         $ref: '#/components/responses/BadRequest'
 *       "409":
 *         $ref: '#/components/responses/DuplicateEmail'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "403":
 *         $ref: '#/components/responses/Forbidden'
 *       "404":
 *         $ref: '#/components/responses/NotFound'
 *
 *   delete:
 *     summary: Delete a user
 *     description: Logged in users can delete only themselves. Only admins can delete other users.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: User id
 *     responses:
 *       "204":
 *         description: User soft deleted
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "403":
 *         $ref: '#/components/responses/Forbidden'
 *       "404":
 *         $ref: '#/components/responses/NotFound'
 */

/**
 * @swagger
 * /users/{userId}/email-change:
 *   post:
 *     summary: Request a verified email change for a user
 *     description: >
 *       Admin (manageUsers). Requires the administrator's current password and a
 *       current MFA factor when enabled, sends verification to the new address
 *       and a tokenless notice to the current address. The canonical email does
 *       not change until the mailbox token is consumed. The request is audited
 *       with adminInitiated=true.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [newEmail, currentPassword]
 *             properties:
 *               newEmail:
 *                 type: string
 *                 format: email
 *                 maxLength: 254
 *               currentPassword:
 *                 type: string
 *                 format: password
 *                 description: The administrator's own current password
 *               mfaCode:
 *                 type: string
 *                 description: The administrator's TOTP or recovery code when MFA is enabled
 *     responses:
 *       "202":
 *         description: Pending email change created
 *       "400":
 *         $ref: '#/components/responses/BadRequest'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "403":
 *         $ref: '#/components/responses/Forbidden'
 *       "404":
 *         $ref: '#/components/responses/NotFound'
 *       "409":
 *         $ref: '#/components/responses/DuplicateEmail'
 */
