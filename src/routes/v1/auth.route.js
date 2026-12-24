const express = require('express');
const validate = require('../../middlewares/validate');
const authValidation = require('../../validations/auth.validation');
const authController = require('../../controllers/auth.controller');
const sessionController = require('../../controllers/session.controller');
const emailChangeController = require('../../controllers/emailChange.controller');
const emailChangeValidation = require('../../validations/emailChange.validation');
const auth = require('../../middlewares/auth');
const { registerLimiter, loginLimiter, sensitiveEmailLimiter } = require('../../middlewares/rateLimiter');

const router = express.Router();

router.post('/register', registerLimiter, validate(authValidation.register), authController.register);
router.post('/login', loginLimiter, validate(authValidation.login), authController.login);
router.post('/mfa/verify', validate(authValidation.verifyMfa), authController.verifyMfa);
router.get('/mfa/status', auth(), authController.getMfaStatus);
router.post('/mfa/setup', auth(), validate(authValidation.mfaPassword), authController.setupMfa);
router.post('/mfa/confirm', auth(), validate(authValidation.mfaCode), authController.confirmMfa);
router.post('/mfa/disable', auth(), validate(authValidation.mfaPasswordAndCode), authController.disableMfa);
router.post(
  '/mfa/recovery-codes',
  auth(),
  validate(authValidation.mfaPasswordAndCode),
  authController.regenerateRecoveryCodes
);
router.post('/logout', validate(authValidation.logout), authController.logout);
router.post('/refresh-tokens', validate(authValidation.refreshTokens), authController.refreshTokens);
router.post(
  '/forgot-password',
  sensitiveEmailLimiter,
  validate(authValidation.forgotPassword),
  authController.forgotPassword
);
router.post('/restore-account', validate(authValidation.accountRestoreRequest), authController.requestAccountRestore);
router.post(
  '/restore-account/confirm',
  validate(authValidation.accountRestoreConfirm),
  authController.confirmAccountRestore
);
router.post('/reset-password', validate(authValidation.resetPassword), authController.resetPassword);
router.patch('/change-password', auth(), validate(authValidation.changePassword), authController.changePassword);
router.post('/send-verification-email', auth(), authController.sendVerificationEmail);
router.post('/verify-email', validate(authValidation.verifyEmail), authController.verifyEmail);
router.get('/email-change', auth(), emailChangeController.status);
router.post(
  '/email-change',
  auth(),
  sensitiveEmailLimiter,
  validate(emailChangeValidation.requestEmailChange),
  emailChangeController.request
);
router.delete('/email-change', auth(), emailChangeController.cancel);
router.post(
  '/email-change/confirm',
  sensitiveEmailLimiter,
  validate(emailChangeValidation.confirmEmailChange),
  emailChangeController.confirm
);
router.get('/sessions', auth(), sessionController.getSessions);
router.delete('/sessions', auth(), validate(authValidation.revokeAllSessions), sessionController.revokeAllSessions);
router.delete('/sessions/:sessionId', auth(), validate(authValidation.revokeSession), sessionController.revokeSession);

module.exports = router;

/**
 * @swagger
 * tags:
 *   name: Auth
 *   description: Authentication
 */

/**
 * @swagger
 * /auth/register:
 *   post:
 *     summary: Register as user
 *     tags: [Auth]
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
 *             example:
 *               username: fake name
 *               email: fake@example.com
 *               password: password1
 *     responses:
 *       "202":
 *         description: >
 *           Accepted. The response is identical whether or not the email can be
 *           registered: a verification, reset, or account-restore email is sent
 *           to the address when appropriate, and no tokens are issued here.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 message:
 *                   type: string
 *                   example: Check your inbox for the next steps.
 *       "400":
 *         $ref: '#/components/responses/BadRequest'
 *       "409":
 *         $ref: '#/components/responses/UsernameTaken'
 *       "429":
 *         description: Too many registration attempts (production only)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               code: 429
 *               errorCode: RATE_LIMITED
 *               message: Too many registration attempts, please try again later
 */

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: Login
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - password
 *             properties:
 *               email:
 *                 type: string
 *                 description: Plain required string; malformed addresses are not rejected here.
 *               password:
 *                 type: string
 *                 format: password
 *             example:
 *               email: fake@example.com
 *               password: password1
 *     responses:
 *       "200":
 *         description: OK
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *                 tokens:
 *                   $ref: '#/components/schemas/AuthTokens'
 *       "202":
 *         description: MFA challenge is required before tokens are issued
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                 mfaRequired:
 *                   type: boolean
 *                 mfaToken:
 *                   type: string
 *                 expiresAt:
 *                   type: string
 *                   format: date-time
 *       "401":
 *         description: Invalid email or password
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               code: 401
 *               message: Invalid email or password
 */

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: Logout
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - refreshToken
 *             properties:
 *               refreshToken:
 *                 type: string
 *             example:
 *               refreshToken: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI1ZWJhYzUzNDk1NGI1NDEzOTgwNmMxMTIiLCJpYXQiOjE1ODkyOTg0ODQsImV4cCI6MTU4OTMwMDI4NH0.m1U63blB0MLej_WfB7yC2FTMnCziif9X8yzwDEfJXAg
 *     responses:
 *       "204":
 *         description: No content
 *       "404":
 *         $ref: '#/components/responses/NotFound'
 */

/**
 * @swagger
 * /auth/refresh-tokens:
 *   post:
 *     summary: Refresh auth tokens
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - refreshToken
 *             properties:
 *               refreshToken:
 *                 type: string
 *             example:
 *               refreshToken: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI1ZWJhYzUzNDk1NGI1NDEzOTgwNmMxMTIiLCJpYXQiOjE1ODkyOTg0ODQsImV4cCI6MTU4OTMwMDI4NH0.m1U63blB0MLej_WfB7yC2FTMnCziif9X8yzwDEfJXAg
 *     responses:
 *       "200":
 *         description: OK
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AuthTokens'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 */

/**
 * @swagger
 * /auth/forgot-password:
 *   post:
 *     summary: Forgot password
 *     description: An email will be sent to reset password.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 maxLength: 254
 *                 description: trimmed and lowercased
 *             example:
 *               email: fake@example.com
 *     responses:
 *       "204":
 *         description: No content
 *       "404":
 *         $ref: '#/components/responses/NotFound'
 */

/**
 * @swagger
 * /auth/reset-password:
 *   post:
 *     summary: Reset password
 *     tags: [Auth]
 *     parameters:
 *       - in: query
 *         name: token
 *         required: false
 *         schema:
 *           type: string
 *         description: Deprecated query form; prefer sending the token in the request body
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - password
 *             properties:
 *               token:
 *                 type: string
 *                 description: The reset password token (preferred over the query parameter)
 *               password:
 *                 type: string
 *                 format: password
 *                 minLength: 8
 *                 description: At least one number and one letter
 *             example:
 *               token: reset-token
 *               password: password1
 *     responses:
 *       "204":
 *         description: No content
 *       "401":
 *         description: Password reset failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               code: 401
 *               message: Password reset failed
 */

/**
 * @swagger
 * /auth/send-verification-email:
 *   post:
 *     summary: Send verification email
 *     description: An email will be sent to verify email.
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       "204":
 *         description: No content
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 */

/**
 * @swagger
 * /auth/verify-email:
 *   post:
 *     summary: verify email
 *     tags: [Auth]
 *     parameters:
 *       - in: query
 *         name: token
 *         required: false
 *         schema:
 *           type: string
 *         description: Deprecated query form; prefer sending the token in the request body
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               token:
 *                 type: string
 *                 description: The verify email token
 *     responses:
 *       "204":
 *         description: No content
 *       "401":
 *         description: verify email failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               code: 401
 *               message: verify email failed
 */

/**
 * @swagger
 * /auth/change-password:
 *   patch:
 *     summary: Change the authenticated user's password
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - currentPassword
 *               - password
 *             properties:
 *               currentPassword:
 *                 type: string
 *                 format: password
 *               password:
 *                 type: string
 *                 format: password
 *                 minLength: 8
 *                 description: At least one number and one letter
 *     responses:
 *       "200":
 *         description: Password changed; existing refresh tokens are revoked
 *       "400":
 *         description: Current password is wrong or the new password is invalid
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 */

/**
 * @swagger
 * /auth/email-change:
 *   get:
 *     summary: Inspect the caller's pending email change
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       "200":
 *         description: Pending email-change fields
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *   post:
 *     summary: Request a verified email change
 *     description: >
 *       Requires the current password and, when enabled, a current MFA factor.
 *       The canonical email and verification state stay unchanged while the
 *       proposed address is stored in pendingEmail. A confirmation link is sent
 *       to the new address and a tokenless notice to the current address.
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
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
 *               mfaCode:
 *                 type: string
 *                 description: TOTP or recovery code when MFA is enabled
 *     responses:
 *       "202":
 *         description: Pending email change created and verification emails sent
 *       "400":
 *         $ref: '#/components/responses/BadRequest'
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "409":
 *         $ref: '#/components/responses/DuplicateEmail'
 *   delete:
 *     summary: Cancel a pending email change
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       "204":
 *         description: Pending email change cancelled and its token invalidated
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 */

/**
 * @swagger
 * /auth/email-change/confirm:
 *   post:
 *     summary: Confirm a pending email change
 *     description: >
 *       Consumes the single-use token from the new mailbox, promotes pendingEmail,
 *       marks it verified, clears pending fields, expires old verification/reset
 *       tokens, and revokes other refresh sessions.
 *     tags: [Auth]
 *     parameters:
 *       - in: query
 *         name: token
 *         required: false
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               token:
 *                 type: string
 *     responses:
 *       "200":
 *         description: Email changed and other sessions revoked
 *       "401":
 *         $ref: '#/components/responses/Unauthorized'
 *       "409":
 *         $ref: '#/components/responses/DuplicateEmail'
 */
