/* eslint-disable no-console */
const { runWorkerCli } = require('../src/utils/workerCli');

runWorkerCli('reconcile-soft-deletes', { label: 'Soft-delete reconciliation' });
