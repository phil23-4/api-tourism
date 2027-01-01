const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const favouriteValidation = require('../../validations/favourite.validation');
const favouriteController = require('../../controllers/favourite.controller');

const router = express.Router();

router.use(auth());
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

router.get('/', validate(favouriteValidation.list), favouriteController.list);
router.post('/', validate(favouriteValidation.add), favouriteController.add);
router.delete('/:targetType/:targetId', validate(favouriteValidation.remove), favouriteController.remove);

module.exports = router;
