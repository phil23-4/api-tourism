/* eslint-disable no-console */
const { runWorkerCli } = require('../src/utils/workerCli');

runWorkerCli('notifications:send', { label: 'Notification worker' });
