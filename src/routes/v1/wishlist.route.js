const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const wishlistValidation = require('../../validations/wishlist.validation');
const wishlistController = require('../../controllers/wishlist.controller');

const router = express.Router();

router.use(auth());
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

router
  .route('/')
  .get(validate(wishlistValidation.list), wishlistController.list)
  .post(validate(wishlistValidation.create), wishlistController.create);
router
  .route('/:wishlistId')
  .get(validate(wishlistValidation.wishlistId), wishlistController.getOne)
  .patch(validate(wishlistValidation.update), wishlistController.update)
  .delete(validate(wishlistValidation.wishlistId), wishlistController.remove);
router.post('/:wishlistId/items', validate(wishlistValidation.addItem), wishlistController.addItem);
router.delete(
  '/:wishlistId/items/:targetType/:targetId',
  validate(wishlistValidation.removeItem),
  wishlistController.removeItem
);

module.exports = router;
