/* eslint-disable no-console */
const { runWorkerCli } = require('../src/utils/workerCli');

runWorkerCli('reconcile-payments', { label: 'Payment reconciliation' });
