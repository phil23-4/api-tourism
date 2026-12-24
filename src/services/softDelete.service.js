const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const httpStatus = require('http-status');
const config = require('../config/config');
const {
  Attraction,
  DeletionBatch,
  Destination,
  MfaChallenge,
  MfaCredential,
  Profile,
  RestoreRequest,
  Review,
  Token,
  Tour,
  User,
} = require('../models');
const ApiError = require('../utils/ApiError');
const uploadService = require('./upload.service');
const auditService = require('./audit.service');
const roleManagerGuard = require('./roleManagerGuard.service');

const MODELS = {
  user: User,
  profile: Profile,
  attraction: Attraction,
  tour: Tour,
  destination: Destination,
  review: Review,
};

const RESOURCE_TYPES = Object.keys(MODELS);

const getModel = (type) => {
  const model = MODELS[type];
  if (!model) throw new ApiError(httpStatus.BAD_REQUEST, `Unsupported resource type: ${type}`);
  return model;
};

const isAdmin = (actor) => actor && actor.role === 'admin';

const recordAudit = (event) => auditService.recordAudit(event);

const uniqueById = (docs) => [...new Map(docs.map((doc) => [doc._id.toString(), doc])).values()];

const collectCascade = async (type, doc) => {
  if (type === 'destination') {
    const attractions = await Attraction.find({ destination: doc._id });
    const attractionIds = attractions.map((item) => item._id);
    const tours = attractionIds.length ? await Tour.find({ attraction: { $in: attractionIds } }) : [];
    const tourIds = tours.map((item) => item._id);
    const reviews = uniqueById(
      await Review.find({
        $or: [{ attraction: { $in: attractionIds } }, { tour: { $in: tourIds } }],
      })
    );
    return {
      reviews,
      tours,
      attractions,
      ordered: [
        ...reviews.map((review) => ({ type: 'review', doc: review, parentId: review.tour || review.attraction })),
        ...tours.map((tour) => ({ type: 'tour', doc: tour, parentId: tour.attraction })),
        ...attractions.map((attraction) => ({
          type: 'attraction',
          doc: attraction,
          parentId: attraction.destination,
        })),
      ],
    };
  }

  if (type === 'attraction') {
    const tours = await Tour.find({ attraction: doc._id });
    const tourIds = tours.map((item) => item._id);
    const reviews = uniqueById(await Review.find({ $or: [{ attraction: doc._id }, { tour: { $in: tourIds } }] }));
    return {
      reviews,
      tours,
      attractions: [],
      ordered: [
        ...reviews.map((review) => ({ type: 'review', doc: review, parentId: review.tour || review.attraction })),
        ...tours.map((tour) => ({ type: 'tour', doc: tour, parentId: tour.attraction })),
      ],
    };
  }

  if (type === 'tour') {
    const reviews = await Review.find({ tour: doc._id });
    return {
      reviews,
      tours: [],
      attractions: [],
      ordered: reviews.map((review) => ({ type: 'review', doc: review, parentId: review.tour })),
    };
  }

  if (type === 'user') {
    const profile = await Profile.findOne({ user: doc._id });
    return { reviews: [], tours: [], attractions: [], profile, ordered: [] };
  }

  return { reviews: [], tours: [], attractions: [], ordered: [] };
};

const markDeleted = async ({ type, doc, actor, batchId, parentId, reason, requestId, now }) => {
  const model = getModel(type);
  const update = {
    deletedAt: now,
    deletedBy: actor ? actor.id : null,
    deletionBatchId: batchId,
    deletionParent: parentId || null,
    deletionReason: reason || null,
    restoredAt: null,
    restoredBy: null,
  };
  if (type === 'user') update.active = false;
  if (type === 'profile') update.profile_status = false;

  const result = await model.updateOne({ _id: doc._id, deletedAt: null }, { $set: update });
  if (!result.modifiedCount) return false;

  await recordAudit({
    action: type === 'user' ? 'user.deleted' : 'content.deleted',
    resourceType: type,
    resourceId: doc._id,
    actor,
    requestId,
    batchId,
    parentResourceId: parentId,
    reason,
    metadata: { cascade: Boolean(parentId) },
  });
  return true;
};

const recalculateReviews = async (reviews) => {
  const targets = new Map();
  reviews.forEach((review) => {
    const key = review.tour ? `tour:${review.tour}` : `attraction:${review.attraction}`;
    targets.set(key, { tour: review.tour, attraction: review.attraction });
  });
  await Promise.all([...targets.values()].map(({ tour, attraction }) => Review.calcAverageRatings(tour, attraction)));
};

const listDeleted = async ({ type, page = 1, limit = 25 }) => {
  const model = getModel(type);
  const filter = { deletedAt: { $ne: null } };
  const [results, totalResults] = await Promise.all([
    model
      .find(filter)
      .setOptions({ includeDeleted: true })
      .sort({ deletedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    model.countDocuments(filter).setOptions({ includeDeleted: true }),
  ]);
  return {
    results: results.map((doc) => {
      const object = doc.toObject();
      delete object.password;
      return object;
    }),
    page,
    limit,
    totalPages: Math.ceil(totalResults / limit),
    totalResults,
  };
};

const findDeleted = async (type, id) => {
  const model = getModel(type);
  return model.findOne({ _id: id, deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
};

const deleteResourceInternal = async ({ type, id, actor, reason, requestId, batchId: requestedBatchId }) => {
  const model = getModel(type);
  const existingBatch = requestedBatchId ? await DeletionBatch.findOne({ batchId: requestedBatchId }) : null;
  if (existingBatch && existingBatch.status === 'completed') {
    return { batchId: requestedBatchId, deletedCount: 0, alreadyCompleted: true };
  }

  const doc = await model.findById(id);
  if (!doc) {
    if (existingBatch) {
      const deleted = await findDeleted(type, id);
      if (deleted) {
        await DeletionBatch.updateOne(
          { batchId: existingBatch.batchId },
          { $set: { status: 'completed', completedAt: new Date(), error: null } }
        );
        return { batchId: existingBatch.batchId, deletedCount: 0, alreadyCompleted: true };
      }
    }
    throw new ApiError(httpStatus.NOT_FOUND, `${type} not found`);
  }

  const now = new Date();
  const batchId = requestedBatchId || crypto.randomUUID();
  if (existingBatch) {
    await DeletionBatch.updateOne(
      { batchId },
      { $set: { status: 'in_progress', error: null, reason: reason || existingBatch.reason } }
    );
  } else {
    await DeletionBatch.create({
      batchId,
      rootResourceType: type,
      rootResourceId: doc._id,
      actorId: actor ? actor.id : null,
      actorRole: actor ? actor.role : null,
      reason: reason || null,
      requestId: requestId || null,
    });
  }

  try {
    const cascade = await collectCascade(type, doc);

    const deleteOrdered = [
      ...cascade.ordered,
      ...(cascade.profile ? [{ type: 'profile', doc: cascade.profile, parentId: doc._id }] : []),
      { type, doc, parentId: null },
    ];

    let deletedCount = 0;
    await deleteOrdered.reduce(
      (promise, item) =>
        promise.then(async () => {
          const marked = await markDeleted({
            type: item.type,
            doc: item.doc,
            actor,
            batchId,
            parentId: item.parentId,
            reason,
            requestId,
            now,
          });
          if (marked) deletedCount += 1;
        }),
      Promise.resolve()
    );

    if (type === 'user') {
      // Capture the author name before the account can be anonymized later.
      await Review.updateMany(
        {
          user: doc._id,
          $or: [{ authorSnapshot: { $exists: false } }, { 'authorSnapshot.username': { $exists: false } }],
        },
        { $set: { 'authorSnapshot.username': doc.username } }
      );
      // Reviews remain publicly visible when their author is deleted.
      await Token.deleteMany({ user: doc._id });
      await MfaChallenge.deleteMany({ user: doc._id });
      await User.updateOne({ _id: doc._id }, { $unset: { profile: 1 } });
    }
    if (type === 'profile') {
      await User.updateOne({ _id: doc.user, profile: doc._id }, { $unset: { profile: 1 } });
    }

    const reviewsToRecalculate = type === 'review' ? [doc] : cascade.reviews;
    if (reviewsToRecalculate.length) await recalculateReviews(reviewsToRecalculate);

    await DeletionBatch.updateOne({ batchId }, { $set: { status: 'completed', completedAt: new Date(), error: null } });
    return { batchId, deletedAt: now, deletedCount };
  } catch (error) {
    await DeletionBatch.updateOne(
      { batchId },
      { $set: { status: 'failed', error: error.message ? error.message.slice(0, 500) : 'Unknown error' } }
    ).catch(() => {});
    throw error;
  }
};

const deleteResource = async (options) => {
  if (options.type !== 'user') return deleteResourceInternal(options);
  return roleManagerGuard.withGuard(async () => {
    await roleManagerGuard.assertCanRemoveRoleManager(options.id);
    return deleteResourceInternal(options);
  });
};

const retryDeletionBatch = async (batch) => {
  const actor = batch.actorId ? { id: batch.actorId, role: batch.actorRole } : null;
  return deleteResource({
    type: batch.rootResourceType,
    id: batch.rootResourceId,
    actor,
    reason: batch.reason,
    requestId: 'cli:retry-deletion-batch',
    batchId: batch.batchId,
  });
};

const isOwner = (type, doc, actor) => {
  if (isAdmin(actor)) return true;
  if (type === 'user') return doc._id.toString() === actor.id.toString();
  if (type === 'profile' || type === 'review') return doc.user && doc.user.toString() === actor.id.toString();
  return doc.createdBy && doc.createdBy.toString() === actor.id.toString();
};

const requestRestore = async ({ type, id, actor, reason, requestId }) => {
  const doc = await findDeleted(type, id);
  if (!doc) throw new ApiError(httpStatus.NOT_FOUND, 'Deleted resource not found');
  if (doc.purgedAt) {
    throw new ApiError(httpStatus.CONFLICT, 'Purged or anonymized accounts cannot be restored');
  }
  if (!isOwner(type, doc, actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only the owner or an admin can request restore');
  }

  const existing = await RestoreRequest.findOne({ resourceType: type, resourceId: doc._id, status: 'pending' });
  if (existing) throw new ApiError(httpStatus.CONFLICT, 'A restore request is already pending');

  const request = await RestoreRequest.create({
    resourceType: type,
    resourceId: doc._id,
    requestedBy: actor.id,
    reason,
    deletionBatchId: doc.deletionBatchId,
  });

  await recordAudit({
    action: 'restore.requested',
    resourceType: type,
    resourceId: doc._id,
    actor,
    requestId,
    batchId: doc.deletionBatchId,
    reason,
  });

  return request;
};

const ensureParentActive = async (type, doc) => {
  if (type === 'attraction' && doc.destination) {
    const parent = await Destination.findById(doc.destination);
    if (!parent) throw new ApiError(httpStatus.CONFLICT, 'Restore the destination before this attraction');
  }
  if (type === 'tour' && doc.attraction) {
    const parent = await Attraction.findById(doc.attraction);
    if (!parent) throw new ApiError(httpStatus.CONFLICT, 'Restore the attraction before this tour');
  }
  if (type === 'review') {
    if (doc.attraction) {
      const parent = await Attraction.findById(doc.attraction);
      if (!parent) throw new ApiError(httpStatus.CONFLICT, 'Restore the attraction before this review');
    }
    if (doc.tour) {
      const parent = await Tour.findById(doc.tour);
      if (!parent) throw new ApiError(httpStatus.CONFLICT, 'Restore the tour before this review');
    }
  }
  if (type === 'profile') {
    const parent = await User.findById(doc.user);
    if (!parent) throw new ApiError(httpStatus.CONFLICT, 'Restore the user before this profile');
  }
};

const restoreOne = async ({ type, doc, actor, requestId, now }) => {
  const model = getModel(type);
  const update = { deletedAt: null, restoredAt: now, restoredBy: actor.id };
  if (type === 'user') update.active = true;
  if (type === 'profile') update.profile_status = true;

  const result = await model.updateOne({ _id: doc._id, deletedAt: { $ne: null } }, { $set: update });
  if (!result.modifiedCount) return false;

  if (type === 'profile') {
    await User.updateOne({ _id: doc.user }, { $set: { profile: doc._id } });
  }

  await recordAudit({
    action: 'content.restored',
    resourceType: type,
    resourceId: doc._id,
    actor,
    requestId,
    batchId: doc.deletionBatchId,
  });
  return true;
};

const collectRestoreBatch = async (type, doc) => {
  const batchId = doc.deletionBatchId;
  if (!batchId) return { attractions: [], tours: [], reviews: [], profile: null };

  const deleted = { deletedAt: { $ne: null }, deletionBatchId: batchId };
  if (type === 'destination') {
    return {
      attractions: await Attraction.find(deleted).setOptions({ includeDeleted: true }),
      tours: await Tour.find(deleted).setOptions({ includeDeleted: true }),
      reviews: await Review.find(deleted).setOptions({ includeDeleted: true }),
      profile: null,
    };
  }
  if (type === 'attraction') {
    return {
      attractions: [],
      tours: await Tour.find(deleted).setOptions({ includeDeleted: true }),
      reviews: await Review.find(deleted).setOptions({ includeDeleted: true }),
      profile: null,
    };
  }
  if (type === 'tour') {
    return {
      attractions: [],
      tours: [],
      reviews: await Review.find(deleted).setOptions({ includeDeleted: true }),
      profile: null,
    };
  }
  if (type === 'user') {
    return {
      attractions: [],
      tours: [],
      reviews: [],
      profile: await Profile.findOne({ ...deleted, user: doc._id }).setOptions({ includeDeleted: true }),
    };
  }
  return { attractions: [], tours: [], reviews: [], profile: null };
};

const restoreResource = async ({ request, actor, requestId }) => {
  const type = request.resourceType;
  const doc = await findDeleted(type, request.resourceId);
  if (!doc) throw new ApiError(httpStatus.NOT_FOUND, 'Deleted resource not found');
  if (doc.purgedAt) throw new ApiError(httpStatus.CONFLICT, 'Purged or anonymized accounts cannot be restored');
  await ensureParentActive(type, doc);

  const batch = await collectRestoreBatch(type, doc);
  const now = new Date();
  let restoredCount = 0;

  // top-down: root/parent first, then descendants
  const restoreOrder = [
    { type, doc },
    ...(batch.profile ? [{ type: 'profile', doc: batch.profile }] : []),
    ...batch.attractions.map((item) => ({ type: 'attraction', doc: item })),
    ...batch.tours.map((item) => ({ type: 'tour', doc: item })),
    ...batch.reviews.map((item) => ({ type: 'review', doc: item })),
  ];

  await restoreOrder.reduce(
    (promise, item) =>
      promise.then(async () => {
        if (item.type === 'review') {
          try {
            await ensureParentActive('review', item.doc);
          } catch (error) {
            return;
          }
        }
        const restored = await restoreOne({ ...item, actor, requestId, now });
        if (restored) restoredCount += 1;
      }),
    Promise.resolve()
  );

  const reviewsToRecalculate = type === 'review' ? [...batch.reviews, doc] : batch.reviews;
  if (reviewsToRecalculate.length) await recalculateReviews(reviewsToRecalculate);
  return { restoredCount, restoredAt: now };
};

const listMyRestoreRequests = async ({ userId, status }) => {
  const filter = { requestedBy: userId };
  if (status) filter.status = status;
  return RestoreRequest.find(filter).sort({ createdAt: -1 }).limit(100);
};

const cancelRestore = async ({ requestId, actor, traceId }) => {
  const request = await RestoreRequest.findById(requestId);
  if (!request) throw new ApiError(httpStatus.NOT_FOUND, 'Restore request not found');
  if (request.status !== 'pending') throw new ApiError(httpStatus.CONFLICT, 'Restore request is not pending');
  if (!isAdmin(actor) && request.requestedBy.toString() !== actor.id.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only the requester or an admin can cancel this request');
  }
  request.status = 'cancelled';
  request.decidedBy = actor.id;
  request.decidedAt = new Date();
  request.decisionReason = 'Cancelled by requester';
  await request.save();
  await recordAudit({
    action: 'restore.cancelled',
    resourceType: request.resourceType,
    resourceId: request.resourceId,
    actor,
    requestId: traceId,
    batchId: request.deletionBatchId,
  });
  return request;
};

const decideRestore = async ({ requestId, action, actor, decisionReason, traceId }) => {
  const request = await RestoreRequest.findById(requestId);
  if (!request) throw new ApiError(httpStatus.NOT_FOUND, 'Restore request not found');
  if (request.status !== 'pending') throw new ApiError(httpStatus.CONFLICT, 'Restore request is not pending');
  if (request.requestedBy.toString() === actor.id.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, 'A different admin must approve this request');
  }

  if (action === 'approved') {
    await restoreResource({ request, actor, requestId: traceId });
  }

  request.status = action;
  request.decidedBy = actor.id;
  request.decidedAt = new Date();
  request.decisionReason = decisionReason || null;
  await request.save();

  await recordAudit({
    action: action === 'approved' ? 'restore.approved' : 'restore.rejected',
    resourceType: request.resourceType,
    resourceId: request.resourceId,
    actor,
    requestId: traceId,
    batchId: request.deletionBatchId,
    reason: decisionReason,
  });

  return request;
};

const purgeResource = async ({ type, id, actor, requestId, retentionDays }) => {
  const doc = await findDeleted(type, id);
  if (!doc) throw new ApiError(httpStatus.NOT_FOUND, 'Deleted resource not found');

  if (doc.purgedAt) throw new ApiError(httpStatus.CONFLICT, 'Resource has already been purged or anonymized');

  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  if (doc.deletedAt.getTime() > cutoff) {
    throw new ApiError(httpStatus.CONFLICT, `Resource is still inside the ${retentionDays}-day retention period`);
  }

  const pending = await RestoreRequest.findOne({
    $or: [
      { resourceType: type, resourceId: doc._id, status: 'pending' },
      { deletionBatchId: doc.deletionBatchId, status: 'pending' },
    ],
  });
  if (pending) throw new ApiError(httpStatus.CONFLICT, 'A restore request is pending for this deletion batch');

  const batch = await collectRestoreBatch(type, doc);

  if (type === 'user') {
    const reviewCount = await Review.countDocuments({ user: doc._id }).setOptions({ includeDeleted: true });
    if (reviewCount > 0) {
      await Review.updateMany(
        {
          user: doc._id,
          $or: [{ authorSnapshot: { $exists: false } }, { 'authorSnapshot.username': { $exists: false } }],
        },
        { $set: { 'authorSnapshot.username': doc.username } }
      );
      if (batch.profile) {
        await uploadService.removeDocumentAssets(batch.profile);
        await Profile.deleteOne({ _id: batch.profile._id });
        await recordAudit({
          action: 'content.purged',
          resourceType: 'profile',
          resourceId: batch.profile._id,
          actor,
          requestId,
          batchId: doc.deletionBatchId,
        });
      }
      await Token.deleteMany({ user: doc._id });
      await MfaCredential.deleteMany({ user: doc._id });
      await MfaChallenge.deleteMany({ user: doc._id });
      const randomPassword = await bcrypt.hash(crypto.randomUUID(), config.auth.passwordHashCost);
      await User.updateOne(
        { _id: doc._id },
        {
          $set: {
            username: `deleted-${doc._id}`,
            email: `deleted+${doc._id}@invalid.local`,
            password: randomPassword,
            active: false,
            purgedAt: new Date(),
          },
        }
      );
      await recordAudit({
        action: 'user.anonymized',
        resourceType: 'user',
        resourceId: doc._id,
        actor,
        requestId,
        batchId: doc.deletionBatchId,
        metadata: { reviewsRetained: reviewCount },
      });
      return { anonymized: true, purgedCount: batch.profile ? 1 : 0 };
    }
  }
  if (type === 'user') {
    await MfaCredential.deleteMany({ user: doc._id });
    await MfaChallenge.deleteMany({ user: doc._id });
  }
  const purgeOrder = [
    ...batch.reviews.map((item) => ({ type: 'review', doc: item })),
    ...batch.tours.map((item) => ({ type: 'tour', doc: item })),
    ...batch.attractions.map((item) => ({ type: 'attraction', doc: item })),
    ...(batch.profile ? [{ type: 'profile', doc: batch.profile }] : []),
    { type, doc },
  ];

  let purgedCount = 0;
  await purgeOrder.reduce(
    (promise, item) =>
      promise.then(async () => {
        await uploadService.removeDocumentAssets(item.doc);
        await getModel(item.type).deleteOne({ _id: item.doc._id });
        await recordAudit({
          action: 'content.purged',
          resourceType: item.type,
          resourceId: item.doc._id,
          actor,
          requestId,
          batchId: doc.deletionBatchId,
        });
        purgedCount += 1;
      }),
    Promise.resolve()
  );

  if (type === 'profile') {
    await User.updateOne({ _id: doc.user, profile: doc._id }, { $unset: { profile: 1 } });
  }

  return { purgedCount };
};

const loadBatchDocuments = async (batchId) => {
  const filter = { deletionBatchId: batchId, deletedAt: { $ne: null } };
  const [users, profiles, destinations, attractions, tours, reviews] = await Promise.all([
    User.find(filter).setOptions({ includeDeleted: true }),
    Profile.find(filter).setOptions({ includeDeleted: true }),
    Destination.find(filter).setOptions({ includeDeleted: true }),
    Attraction.find(filter).setOptions({ includeDeleted: true }),
    Tour.find(filter).setOptions({ includeDeleted: true }),
    Review.find(filter).setOptions({ includeDeleted: true }),
  ]);
  return {
    user: users,
    profile: profiles,
    destination: destinations,
    attraction: attractions,
    tour: tours,
    review: reviews,
  };
};

const assertBatchRestoreable = async (documents) => {
  const all = Object.values(documents).flat();
  if (!all.length) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Deletion batch has no deleted resources to restore',
      true,
      '',
      'DELETION_BATCH_NOTHING_TO_RESTORE'
    );
  }
  if (all.some((doc) => doc.purgedAt)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Deletion batch contains purged or anonymized resources',
      true,
      '',
      'DELETION_BATCH_RESTORE_CONFLICT'
    );
  }
  const idsFor = (type) => documents[type].map((doc) => doc._id);
  const conflict = (message) => new ApiError(httpStatus.CONFLICT, message, true, '', 'DELETION_BATCH_RESTORE_CONFLICT');

  await documents.user.reduce(async (promise, user) => {
    await promise;
    const duplicate = await User.findOne({
      _id: { $nin: idsFor('user') },
      $or: [{ email: user.email }, { username: user.username }],
    }).setOptions({ includeDeleted: true });
    if (duplicate) throw conflict('A restored user would duplicate an existing email or username');
  }, Promise.resolve());
  await documents.destination.reduce(async (promise, destination) => {
    await promise;
    if (
      await Destination.findOne({ _id: { $nin: idsFor('destination') }, name: destination.name }).setOptions({
        includeDeleted: true,
      })
    ) {
      throw conflict('A restored destination would duplicate an existing name');
    }
  }, Promise.resolve());
  await documents.attraction.reduce(async (promise, attraction) => {
    await promise;
    if (
      attraction.attractionName &&
      (await Attraction.findOne({
        _id: { $nin: idsFor('attraction') },
        attractionName: attraction.attractionName,
      }).setOptions({ includeDeleted: true }))
    ) {
      throw conflict('A restored attraction would duplicate an existing name');
    }
  }, Promise.resolve());
  await documents.tour.reduce(async (promise, tour) => {
    await promise;
    if (await Tour.findOne({ _id: { $nin: idsFor('tour') }, name: tour.name }).setOptions({ includeDeleted: true })) {
      throw conflict('A restored tour would duplicate an existing name');
    }
  }, Promise.resolve());
  await documents.profile.reduce(async (promise, profile) => {
    await promise;
    if (
      await Profile.findOne({ _id: { $nin: idsFor('profile') }, user: profile.user }).setOptions({ includeDeleted: true })
    ) {
      throw conflict('A restored profile would duplicate an existing user profile');
    }
  }, Promise.resolve());
  await documents.review.reduce(async (promise, review) => {
    await promise;
    const filter = { _id: { $nin: idsFor('review') }, user: review.user._id || review.user };
    if (review.tour) filter.tour = review.tour;
    if (review.attraction) filter.attraction = review.attraction;
    if (Object.keys(filter).length > 2 && (await Review.findOne(filter).setOptions({ includeDeleted: true }))) {
      throw conflict('A restored review would duplicate an existing review');
    }
  }, Promise.resolve());

  const inBatch = (type, id) => documents[type].some((doc) => String(doc._id) === String(id));
  const assertActiveParent = async (type, id) => {
    if (!id) return;
    if (inBatch(type, id)) return;
    const active = await getModel(type).exists({ _id: id });
    if (!active) throw conflict(`Restore the parent ${type} before this resource`);
  };
  await documents.profile.reduce(async (promise, profile) => {
    await promise;
    await assertActiveParent('user', profile.user);
  }, Promise.resolve());
  await documents.attraction.reduce(async (promise, attraction) => {
    await promise;
    await assertActiveParent('destination', attraction.destination);
  }, Promise.resolve());
  await documents.tour.reduce(async (promise, tour) => {
    await promise;
    await assertActiveParent('attraction', tour.attraction);
  }, Promise.resolve());
  await documents.review.reduce(async (promise, review) => {
    await promise;
    await assertActiveParent('attraction', review.attraction);
    await assertActiveParent('tour', review.tour);
  }, Promise.resolve());
};

const restoreBatch = async ({ batchId, actor, requestId }) => {
  const batch = await DeletionBatch.findOne({ batchId });
  if (!batch) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Deletion batch not found', true, '', 'DELETION_BATCH_NOT_FOUND');
  }
  const documents = await loadBatchDocuments(batchId);
  await assertBatchRestoreable(documents);
  const now = new Date();
  const order = ['user', 'destination', 'attraction', 'tour', 'profile', 'review'];
  let restoredCount = 0;
  await order.reduce(async (promise, type) => {
    await promise;
    await documents[type].reduce(async (inner, doc) => {
      await inner;
      if (await restoreOne({ type, doc, actor, requestId, now })) restoredCount += 1;
    }, Promise.resolve());
  }, Promise.resolve());
  if (documents.review.length) await recalculateReviews(documents.review);
  await recordAudit({
    action: 'deletion_batch.restored',
    resourceType: 'deletion_batch',
    resourceId: batch._id,
    actor,
    requestId,
    batchId,
    metadata: { restoredCount },
  });
  return { restoredCount, resourceTypes: order.filter((type) => documents[type].length) };
};

const purgeBatch = async ({ batchId, actor, requestId, retentionDays }) => {
  const batch = await DeletionBatch.findOne({ batchId });
  if (!batch) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Deletion batch not found', true, '', 'DELETION_BATCH_NOT_FOUND');
  }
  const pending = await RestoreRequest.exists({ deletionBatchId: batchId, status: 'pending' });
  if (pending) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'A restore request is pending for this deletion batch',
      true,
      '',
      'DELETION_BATCH_RESTORE_PENDING'
    );
  }
  const root = await findDeleted(batch.rootResourceType, batch.rootResourceId);
  if (!root) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The root resource is no longer deleted and cannot be purged as a batch',
      true,
      '',
      'DELETION_BATCH_NOT_PURGEABLE'
    );
  }
  const result = await purgeResource({
    type: batch.rootResourceType,
    id: batch.rootResourceId,
    actor,
    requestId,
    retentionDays,
  });
  await recordAudit({
    action: 'deletion_batch.purged',
    resourceType: 'deletion_batch',
    resourceId: batch._id,
    actor,
    requestId,
    batchId,
    metadata: result,
  });
  return result;
};

module.exports = {
  RESOURCE_TYPES,
  getDeletedResource: findDeleted,
  listDeleted,
  retryDeletionBatch,
  deleteResource,
  requestRestore,
  listMyRestoreRequests,
  cancelRestore,
  decideRestore,
  restoreResource,
  purgeResource,
  restoreBatch,
  purgeBatch,
  recordAudit,
};
