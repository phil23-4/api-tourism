const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const jobsValidation = require('../../validations/jobs.validation');
const jobsController = require('../../controllers/jobs.controller');

const router = express.Router();

router.get('/', auth(), authorize('jobs.read'), validate(jobsValidation.listJobs), jobsController.list);

router.get('/:name', auth(), authorize('jobs.read'), validate(jobsValidation.getJob), jobsController.get);

module.exports = router;
