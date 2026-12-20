const { Strategy: JwtStrategy, ExtractJwt } = require('passport-jwt');
const config = require('./config');
const { tokenTypes } = require('./tokens');
const { Token, User } = require('../models');

const jwtOptions = {
  secretOrKey: config.jwt.secret,
  jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
  algorithms: ['HS256'],
  ...(config.jwt.issuer && { issuer: config.jwt.issuer }),
  ...(config.jwt.audience && { audience: config.jwt.audience }),
};

const jwtVerify = async (payload, done) => {
  try {
    if (payload.type !== tokenTypes.ACCESS) {
      throw new Error('Invalid token type');
    }
    const user = await User.findById(payload.sub);
    if (!user) {
      return done(null, false);
    }
    const currentPasswordChangedAt = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
    if (payload.pwdAt !== undefined && payload.pwdAt !== currentPasswordChangedAt) {
      // Exact millisecond comparison for tokens issued by this version.
      return done(null, false);
    }
    if (payload.pwdAt === undefined && user.changedPasswordAfter(payload.iat)) {
      // Backwards-compatible check for tokens issued before pwdAt existed.
      return done(null, false);
    }
    if (payload.sid) {
      // Access tokens issued by this version are tied to a stored refresh
      // session. Revoking that session invalidates the access token at once.
      const session = await Token.findOne({
        _id: payload.sid,
        user: user._id,
        type: tokenTypes.REFRESH,
        blacklisted: false,
        expires: { $gt: new Date() },
      }).select('_id lastUsedAt createdAt expires');
      if (!session) {
        return done(null, false);
      }
      if (user.$locals) {
        user.$locals.sessionLastUsedAt = session.lastUsedAt || null;
        user.$locals.sessionCreatedAt = session.createdAt || null;
      }
    }
    if (user.$locals) user.$locals.sessionId = payload.sid || null;
    done(null, user);
  } catch (error) {
    done(error, false);
  }
};

const jwtStrategy = new JwtStrategy(jwtOptions, jwtVerify);

module.exports = {
  jwtStrategy,
};
