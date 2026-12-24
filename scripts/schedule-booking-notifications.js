/* eslint-disable no-console */
const { runWorkerCli } = require('../src/utils/workerCli');

runWorkerCli('notifications:schedule', { label: 'Notification scheduler' });
