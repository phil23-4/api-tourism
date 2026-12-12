/* eslint-disable no-console */
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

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
