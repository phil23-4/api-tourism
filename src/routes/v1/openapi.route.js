const path = require('path');
const express = require('express');

const router = express.Router();

router.get('/', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../docs/openapi.json'));
});

module.exports = router;
