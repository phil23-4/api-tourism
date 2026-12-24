const { AsyncLocalStorage } = require('async_hooks');

const requestStorage = new AsyncLocalStorage();

const runWithRequestContext = (context, fn) => requestStorage.run(context, fn);

const currentRequestContext = () => requestStorage.getStore();

module.exports = { runWithRequestContext, currentRequestContext };
