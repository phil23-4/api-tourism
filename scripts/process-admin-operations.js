/* eslint-disable no-console */
const { runWorkerCli } = require('../src/utils/workerCli');

runWorkerCli('operations:process', { label: 'Admin operations worker' });
