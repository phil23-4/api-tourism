/* eslint-disable no-console */
process.env.NODE_ENV = process.env.NODE_ENV || 'development';
// Keep the committed artifact deterministic: a developer's .env may point at a
// deployed server, but the spec's default server stays localhost unless the
// caller explicitly exports OPENAPI_SERVER_URL.
process.env.OPENAPI_SERVER_URL = process.env.OPENAPI_SERVER_URL || 'http://localhost:3000/v1';

const fs = require('fs');
const path = require('path');
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerDefinition = require('../src/docs/swaggerDef');

const output = path.resolve(__dirname, '../docs/openapi.json');
const specs = swaggerJsdoc({
  swaggerDefinition,
  apis: ['src/docs/*.yml', 'src/routes/v1/*.js'],
});

fs.writeFileSync(output, `${JSON.stringify(specs, null, 2)}\n`);
console.log(`Wrote ${output}`);
