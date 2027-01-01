const express = require('express');
const validate = require('../../middlewares/validate');
const apiClientValidation = require('../../validations/apiClient.validation');
const oauthController = require('../../controllers/oauth.controller');

const router = express.Router();

router.post('/token', validate(apiClientValidation.oauthToken), oauthController.token);

module.exports = router;
