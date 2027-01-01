/**
 * ADOPTION MIGRATION: users who opted in to marketing before the consent
 * ledger existed get an explicit granted record. Existing consent records are
 * never overwritten. The original opt-in timestamp is unknown, so the user's
 * last update time is used as the best available evidence.
 */
const up = async ({ models }) => {
  const now = new Date();
  const users = await models.User.find({ 'notificationPreferences.marketing': true })
    .select('_id notificationPreferences updatedAt')
    .lean();
  await Promise.all(
    users.map((user) => {
      const at = user.updatedAt || now;
      return models.ConsentRecord.updateOne(
        { user: { $eq: user._id }, purpose: { $eq: 'marketing_email' } },
        {
          $setOnInsert: {
            user: user._id,
            purpose: 'marketing_email',
            status: 'granted',
            policyVersion: 'legacy-opt-in',
            source: 'legacy_opt_in',
            grantedAt: at,
            withdrawnAt: null,
            history: [
              {
                status: 'granted',
                policyVersion: 'legacy-opt-in',
                source: 'legacy_opt_in',
                at,
              },
            ],
          },
        },
        { upsert: true, setDefaultsOnInsert: true }
      );
    })
  );
};

const down = async () => {
  // Consent evidence is retained for compliance; do not remove it on rollback.
};

module.exports = { up, down };
