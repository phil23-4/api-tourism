const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const recentlyViewedValidation = require('../../validations/recentlyViewed.validation');
const recentlyViewedController = require('../../controllers/recentlyViewed.controller');

const router = express.Router();

router.use(auth());
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

router.get('/', validate(recentlyViewedValidation.list), recentlyViewedController.list);
router.post('/', validate(recentlyViewedValidation.record), recentlyViewedController.record);
router.delete('/', recentlyViewedController.clear);
router.delete('/:targetType/:targetId', validate(recentlyViewedValidation.remove), recentlyViewedController.remove);

module.exports = router;
