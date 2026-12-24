const faker = require('faker');
const { User } = require('../../../src/models');

describe('User model', () => {
  describe('User validation', () => {
    let newUser;
    beforeEach(() => {
      newUser = {
        username: faker.name.findName(),
        email: faker.internet.email().toLowerCase(),
        password: 'password1',
        role: 'user',
      };
    });

    test('should correctly validate a valid user', async () => {
      await expect(new User(newUser).validate()).resolves.toBeUndefined();
    });

    test('should throw a validation error if email is invalid', async () => {
      newUser.email = 'invalidEmail';
      await expect(new User(newUser).validate()).rejects.toThrow();
    });

    test('should throw a validation error if password length is less than 8 characters', async () => {
      newUser.password = 'passwo1';
      await expect(new User(newUser).validate()).rejects.toThrow();
    });

    test('should throw a validation error if password does not contain numbers', async () => {
      newUser.password = 'password';
      await expect(new User(newUser).validate()).rejects.toThrow();
    });

    test('should throw a validation error if password does not contain letters', async () => {
      newUser.password = '11111111';
      await expect(new User(newUser).validate()).rejects.toThrow();
    });

    test('accepts exactly 72 password bytes and rejects 73 bytes', async () => {
      newUser.password = `A1${'x'.repeat(70)}`;
      await expect(new User(newUser).validate()).resolves.toBeUndefined();
      newUser.password = `${newUser.password}y`;
      await expect(new User(newUser).validate()).rejects.toThrow(/72 bytes/);
    });

    test('enforces the password limit in UTF-8 bytes rather than characters', async () => {
      newUser.password = `A1${'é'.repeat(36)}`;
      expect(newUser.password.length).toBeLessThan(72);
      expect(Buffer.byteLength(newUser.password, 'utf8')).toBeGreaterThan(72);
      await expect(new User(newUser).validate()).rejects.toThrow(/72 bytes/);
    });

    test('should accept custom role keys while rejecting malformed identifiers', async () => {
      newUser.role = 'supportAgent';
      await expect(new User(newUser).validate()).resolves.toBeUndefined();

      newUser.role = 'Invalid Role!';
      await expect(new User(newUser).validate()).rejects.toThrow();
    });
  });

  describe('changedPasswordAfter', () => {
    test('should return true when the token was issued before the password changed', () => {
      const user = new User({
        username: faker.name.findName(),
        email: faker.internet.email().toLowerCase(),
        password: 'password1',
        role: 'user',
      });
      user.passwordChangedAt = new Date();

      const issuedAt = Math.floor(user.passwordChangedAt.getTime() / 1000) - 10;
      expect(user.changedPasswordAfter(issuedAt)).toBe(true);
    });

    test('should return false when the password has never changed', () => {
      const user = new User({
        username: faker.name.findName(),
        email: faker.internet.email().toLowerCase(),
        password: 'password1',
        role: 'user',
      });

      expect(user.changedPasswordAfter(Math.floor(Date.now() / 1000))).toBe(false);
    });
  });

  describe('User toJSON()', () => {
    test('should not return user password when toJSON is called', () => {
      const newUser = {
        username: faker.name.findName(),
        email: faker.internet.email().toLowerCase(),
        password: 'password1',
        role: 'user',
      };
      expect(new User(newUser).toJSON()).not.toHaveProperty('password');
    });
  });
});
