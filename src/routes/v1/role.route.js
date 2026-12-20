const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const roleValidation = require('../../validations/role.validation');
const roleController = require('../../controllers/role.controller');

const router = express.Router();

router.get('/', auth(), authorize('roles.read'), roleController.list);
router.get('/permissions', auth(), authorize('roles.read'), roleController.getPermissions);
router.post('/', auth(), authorize('roles.manage'), validate(roleValidation.createRole), roleController.create);
router.get('/:roleKey', auth(), authorize('roles.read'), validate(roleValidation.getRole), roleController.get);
router.patch('/:roleKey', auth(), authorize('roles.manage'), validate(roleValidation.updateRole), roleController.update);
router.delete('/:roleKey', auth(), authorize('roles.manage'), validate(roleValidation.getRole), roleController.remove);

module.exports = router;
