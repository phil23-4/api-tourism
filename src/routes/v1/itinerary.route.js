const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const itineraryValidation = require('../../validations/itinerary.validation');
const itineraryController = require('../../controllers/itinerary.controller');

const router = express.Router();

router.use(auth());
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

router
  .route('/')
  .get(validate(itineraryValidation.list), itineraryController.list)
  .post(validate(itineraryValidation.create), itineraryController.create);
router
  .route('/:itineraryId')
  .get(validate(itineraryValidation.itineraryId), itineraryController.getOne)
  .patch(validate(itineraryValidation.update), itineraryController.update)
  .delete(validate(itineraryValidation.itineraryId), itineraryController.remove);
router.post('/:itineraryId/items', validate(itineraryValidation.addItem), itineraryController.addItem);
router
  .route('/:itineraryId/items/:targetType/:targetId')
  .patch(validate(itineraryValidation.updateItem), itineraryController.updateItem)
  .delete(validate(itineraryValidation.removeItem), itineraryController.removeItem);

module.exports = router;
