const express = require('express');
const webhookController = require('../controllers/webhook.controller');

const router = express.Router();

// Mounted before the JSON body parser so signature verification sees the exact
// bytes the provider signed.
router.post('/stripe', webhookController.stripe);
router.post('/paynow', webhookController.paynow);

module.exports = router;
