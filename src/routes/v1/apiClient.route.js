const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const apiClientValidation = require('../../validations/apiClient.validation');
const apiClientController = require('../../controllers/apiClient.controller');

const router = express.Router();

router.use(auth());

router.get('/', authorize('apiClients.read'), validate(apiClientValidation.listClients), apiClientController.list);
router.post('/', authorize('apiClients.manage'), validate(apiClientValidation.createClient), apiClientController.create);
router.get('/:clientId/usage', authorize('apiClients.read'), validate(apiClientValidation.usage), apiClientController.usage);
router.get('/:clientId', authorize('apiClients.read'), validate(apiClientValidation.getClient), apiClientController.getOne);
router.patch(
  '/:clientId',
  authorize('apiClients.manage'),
  validate(apiClientValidation.updateClient),
  apiClientController.update
);
router.post(
  '/:clientId/rotate-secret',
  authorize('apiClients.manage'),
  validate(apiClientValidation.rotateSecret),
  apiClientController.rotateSecret
);
router.post(
  '/:clientId/deactivate',
  authorize('apiClients.manage'),
  validate(apiClientValidation.deactivate),
  apiClientController.deactivate
);

module.exports = router;
