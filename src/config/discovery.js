const DISCOVERY_TARGET_TYPES = Object.freeze(['tour', 'attraction', 'destination']);

const GUIDE_PROFILE_TYPES = Object.freeze(['guide', 'operator']);

const GUIDE_VERIFICATION_STATUSES = Object.freeze(['unsubmitted', 'pending', 'verified', 'rejected', 'suspended']);

const GUIDE_AVAILABILITY_STATUSES = Object.freeze(['available', 'busy', 'unavailable']);

module.exports = {
  DISCOVERY_TARGET_TYPES,
  GUIDE_PROFILE_TYPES,
  GUIDE_VERIFICATION_STATUSES,
  GUIDE_AVAILABILITY_STATUSES,
};
