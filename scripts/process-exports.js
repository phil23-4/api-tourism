/* eslint-disable no-console */
const { runWorkerCli } = require('../src/utils/workerCli');

runWorkerCli('exports:process', { label: 'Exports worker' });
