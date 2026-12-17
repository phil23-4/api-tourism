const { PERMISSIONS } = require('./permissions');

// These are the rights the existing routes check. They are retained while
// those routes migrate to the granular permission catalogue. `admin` also
// receives every granular permission by default.
const legacyRoleRights = {
  user: ['viewAttractions', 'createReview', 'manageReviews', 'deleteReview', 'manageUser'],
  admin: [
    'getUsers',
    'manageUser',
    'manageUsers',
    'manageDestinations',
    'manageAttractions',
    'manageReviews',
    'deleteReview',
    'manageTours',
    'manageBookings',
    'managePayments',
  ],
  guide: ['viewAttractions', 'createReview', 'manageUser', 'manageTours'],
  leadGuide: ['viewAttractions', 'createReview', 'manageUser', 'manageTours', 'manageGuides'],
};

const allRoles = Object.fromEntries(
  Object.entries(legacyRoleRights).map(([role, rights]) => [
    role,
    role === 'admin' ? [...new Set([...rights, ...PERMISSIONS])] : rights,
  ])
);

const roles = Object.keys(allRoles);
const roleRights = new Map(Object.entries(allRoles));

const builtInRoleDefinitions = [
  { key: 'user', name: 'Traveller', description: 'Public traveller account' },
  { key: 'guide', name: 'Guide', description: 'Tour guide' },
  { key: 'leadGuide', name: 'Lead guide', description: 'Guide with team management rights' },
  { key: 'admin', name: 'Administrator', description: 'Administrative access' },
];

module.exports = {
  roles,
  roleRights,
  legacyRoleRights,
  builtInRoleDefinitions,
};
