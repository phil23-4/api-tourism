const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Profile, RestoreRequest, Review, ReviewReport, Token, Tour, User } = require('../../src/models');
const { tokenTypes } = require('../../src/config/tokens');
const { authEmailService } = require('../../src/services');
const roleService = require('../../src/services/role.service');
const { userOne, userTwo, admin, adminTwo, insertUsers } = require('../fixtures/user.fixture');
const {
  userOneAccessToken,
  userTwoAccessToken,
  adminAccessToken,
  adminTwoAccessToken,
} = require('../fixtures/token.fixture');

setupTestDB();

describe('Admin routes', () => {
  describe('GET /v1/admin/summary', () => {
    test('returns dashboard counters and recent audit activity to admins', async () => {
      await insertUsers([userOne, userTwo, admin]);
      const tour = await Tour.create({
        name: 'Dashboard tour',
        duration: 2,
        maxGroupSize: 5,
        difficulty: 'easy',
        price: 50,
        description: 'A tour for dashboard counting.',
        startDates: [new Date('2027-03-01')],
      });
      const review = await Review.create({
        review: 'A review that appears in the moderation queue',
        rating: 4,
        user: userOne._id,
        tour: tour._id,
      });
      await ReviewReport.create({
        review: review._id,
        reporter: userTwo._id,
        reason: 'spam',
      });
      await RestoreRequest.create({
        resourceType: 'review',
        resourceId: review._id,
        requestedBy: userOne._id,
        reason: 'Dashboard fixture',
      });

      const res = await request(app)
        .get('/v1/admin/summary')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body.summary.users).toEqual({ total: 3, byRole: { user: 2, guide: 0, leadGuide: 0, admin: 1 } });
      expect(res.body.summary.reviews).toMatchObject({ total: 1, pendingReports: 1, flagged: 0, hidden: 0 });
      expect(res.body.summary.restoreRequests.pending).toBe(1);
      expect(res.body.summary.bookings).toMatchObject({ total: 0, byStatus: {} });
      expect(res.body.summary.notifications).toEqual({ pending: 0, failed: 0, processing: 0 });
      expect(Array.isArray(res.body.summary.recentActivity)).toBe(true);
    });

    test('requires an admin token', async () => {
      await insertUsers([userOne, admin]);
      await request(app).get('/v1/admin/summary').expect(httpStatus.UNAUTHORIZED);
      await request(app)
        .get('/v1/admin/summary')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.FORBIDDEN);
    });
  });

  describe('GET /v1/admin/notifications', () => {
    test('returns recent audit events as admin notifications', async () => {
      await insertUsers([userOne, admin]);
      await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: userOne.password })
        .expect(httpStatus.OK);

      const res = await request(app)
        .get('/v1/admin/notifications')
        .query({ limit: 5 })
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body.notifications.results.length).toBeGreaterThanOrEqual(1);
      expect(res.body.notifications.results[0]).toMatchObject({ action: 'auth.login_succeeded' });
      expect(res.body.notifications.limit).toBe(5);

      await request(app)
        .get('/v1/admin/notifications')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.FORBIDDEN);
    });
  });

  describe('PATCH /v1/users/:userId/role', () => {
    test('changes a role, revokes sessions, and audits the change', async () => {
      await insertUsers([userOne, admin]);
      const login = await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: userOne.password })
        .expect(httpStatus.OK);

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}/role`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ role: 'guide' })
        .expect(httpStatus.OK);
      expect(res.body.user.role).toBe('guide');

      await request(app)
        .get('/v1/users/me')
        .set('Authorization', `Bearer ${login.body.tokens.access.token}`)
        .expect(httpStatus.UNAUTHORIZED);
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.REFRESH })).toBe(0);
      const event = await AuditEvent.findOne({ action: 'user.role_changed', resourceId: userOne._id });
      const effectiveBefore = await roleService.getEffectivePermissions({ _id: userOne._id, role: 'user' });
      const effectiveAfter = await roleService.getEffectivePermissions({ _id: userOne._id, role: 'guide' });
      expect(event.metadata).toMatchObject({
        fromRole: 'user',
        toRole: 'guide',
        sessionsRevoked: 1,
        effectiveBefore,
        effectiveAfter,
      });
    });

    test('prevents a user from promoting themselves', async () => {
      await insertUsers([userTwo, admin]);
      await request(app)
        .patch(`/v1/users/${userTwo._id}/role`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .send({ role: 'admin' })
        .expect(httpStatus.FORBIDDEN);
      expect((await User.findById(userTwo._id)).role).toBe('user');
    });

    test('prevents demoting the last admin but allows it when another admin exists', async () => {
      await insertUsers([admin]);
      const lastAdmin = await request(app)
        .patch(`/v1/users/${admin._id}/role`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ role: 'user' })
        .expect(httpStatus.CONFLICT);
      expect(lastAdmin.body.errorCode).toBe('LAST_ADMIN');

      await insertUsers([adminTwo]);
      const demoted = await request(app)
        .patch(`/v1/users/${admin._id}/role`)
        .set('Authorization', `Bearer ${adminTwoAccessToken}`)
        .send({ role: 'user' })
        .expect(httpStatus.OK);
      expect(demoted.body.user.role).toBe('user');
    });

    test('validates the role and rejects non-admins even for their own id', async () => {
      await insertUsers([userOne, admin]);
      await request(app)
        .patch(`/v1/users/${userOne._id}/role`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ role: 'superadmin' })
        .expect(httpStatus.BAD_REQUEST);
      await request(app)
        .patch(`/v1/users/${userOne._id}/role`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ role: 'admin' })
        .expect(httpStatus.FORBIDDEN);
    });
  });

  describe('POST /v1/users/:userId/reset-password', () => {
    test('emails a reset link, revokes sessions, and audits the request', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }, admin]);
      const sendReset = jest.spyOn(authEmailService, 'enqueuePasswordResetEmail').mockResolvedValue();
      await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: userOne.password })
        .expect(httpStatus.OK);

      const res = await request(app)
        .post(`/v1/users/${userOne._id}/reset-password`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.ACCEPTED);
      expect(res.body).toEqual({ status: 'success', message: 'Password reset email sent' });
      expect(sendReset).toHaveBeenCalledWith(expect.objectContaining({ email: userOne.email, token: expect.any(String) }));
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.REFRESH })).toBe(0);

      const resetToken = await Token.findOne({ user: userOne._id, type: tokenTypes.RESET_PASSWORD });
      expect(resetToken).not.toBeNull();
      await request(app)
        .post('/v1/auth/reset-password')
        .send({ token: resetToken.token, password: 'newPassword1' })
        .expect(httpStatus.NO_CONTENT);
      await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: 'newPassword1' })
        .expect(httpStatus.OK);
      expect(await AuditEvent.countDocuments({ action: 'user.password_reset_requested', resourceId: userOne._id })).toBe(1);
    });

    test('does not email a reset link to an unverified account and sends verification instead', async () => {
      await insertUsers([userOne, admin]);
      const sendReset = jest.spyOn(authEmailService, 'enqueuePasswordResetEmail').mockResolvedValue();
      const sendVerification = jest.spyOn(authEmailService, 'enqueueVerificationEmail').mockResolvedValue();

      const res = await request(app)
        .post(`/v1/users/${userOne._id}/reset-password`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.ACCEPTED);

      expect(res.body).toEqual({ status: 'success', message: 'Verification email sent' });
      expect(sendReset).not.toHaveBeenCalled();
      expect(sendVerification).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.RESET_PASSWORD })).toBe(0);
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.VERIFY_EMAIL })).toBe(1);
      expect(await AuditEvent.countDocuments({ action: 'auth.verification_email_sent', resourceId: userOne._id })).toBe(1);
    });

    test('rejects non-admins including the target themselves', async () => {
      await insertUsers([userOne]);
      await request(app)
        .post(`/v1/users/${userOne._id}/reset-password`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.FORBIDDEN);
    });

    test('returns 404 for an unknown user', async () => {
      await insertUsers([admin]);
      await request(app)
        .post('/v1/users/64b000000000000000000000/reset-password')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.NOT_FOUND);
    });
  });

  describe('Admin access to another user profile', () => {
    test('allows an admin to read, edit, and delete another user profile', async () => {
      await insertUsers([userOne, admin]);
      const created = await request(app)
        .post('/v1/profiles')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ personal_info: { firstName: 'Original', lastName: 'Owner' } })
        .expect(httpStatus.CREATED);
      const profileId = created.body.newProfile.id;

      const read = await request(app)
        .get(`/v1/profiles/${profileId}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);
      expect(read.body.data.personal_info.firstName).toBe('Original');

      const edited = await request(app)
        .patch(`/v1/profiles/${profileId}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ personal_info: { firstName: 'AdminEdited' } })
        .expect(httpStatus.OK);
      expect(edited.body.data.personal_info.firstName).toBe('AdminEdited');
      expect(await AuditEvent.countDocuments({ action: 'profile.updated', resourceId: profileId })).toBe(1);

      await request(app)
        .delete(`/v1/profiles/${profileId}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.NO_CONTENT);
      expect(await Profile.findById(profileId)).toBeNull();
    });

    test('still forbids one non-admin from editing another user profile', async () => {
      await insertUsers([userOne, userTwo]);
      const created = await request(app)
        .post('/v1/profiles')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ personal_info: { firstName: 'Original' } })
        .expect(httpStatus.CREATED);

      await request(app)
        .patch(`/v1/profiles/${created.body.newProfile.id}`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .send({ personal_info: { firstName: 'Nope' } })
        .expect(httpStatus.FORBIDDEN);
    });
  });

  describe('Auth audit coverage', () => {
    test('audits login success and failure, password reset requests, and logout', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      jest.spyOn(authEmailService, 'enqueuePasswordResetEmail').mockResolvedValue();
      const login = await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: userOne.password })
        .expect(httpStatus.OK);
      await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: 'wrongPassword1' })
        .expect(httpStatus.UNAUTHORIZED);
      await request(app).post('/v1/auth/forgot-password').send({ email: userOne.email }).expect(httpStatus.NO_CONTENT);
      await request(app)
        .post('/v1/auth/logout')
        .send({ refreshToken: login.body.tokens.refresh.token })
        .expect(httpStatus.NO_CONTENT);

      const actions = await AuditEvent.distinct('action', { resourceType: 'user', resourceId: userOne._id });
      expect(actions).toEqual(
        expect.arrayContaining(['auth.login_succeeded', 'auth.login_failed', 'auth.password_reset_requested'])
      );
      expect(await AuditEvent.countDocuments({ action: 'auth.logged_out' })).toBe(1);
    });
  });
});
