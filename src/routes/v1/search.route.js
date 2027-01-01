const express = require('express');
const validate = require('../../middlewares/validate');
const searchValidation = require('../../validations/search.validation');
const searchController = require('../../controllers/search.controller');

const router = express.Router();

router.get('/autocomplete', validate(searchValidation.autocomplete), searchController.autocomplete);

module.exports = router;
