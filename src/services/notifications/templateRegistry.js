const defaultTemplates = require('./defaultTemplates');

const registry = new Map(Object.entries(defaultTemplates));

const registerTemplate = (key, renderer) => {
  if (!key || typeof key !== 'string') throw new Error('Notification template key is required');
  if (typeof renderer !== 'function') throw new Error('Notification template renderer must be a function');
  registry.set(key, renderer);
  return renderer;
};

const unregisterTemplate = (key) => {
  if (Object.prototype.hasOwnProperty.call(defaultTemplates, key)) {
    registry.set(key, defaultTemplates[key]);
    return false;
  }
  return registry.delete(key);
};

const getTemplateRenderer = (key) => registry.get(key) || null;

const renderCodeTemplate = (notification) => {
  const renderer = getTemplateRenderer(notification.template || notification.type);
  if (!renderer) return null;
  return renderer(notification);
};

module.exports = {
  registerTemplate,
  unregisterTemplate,
  getTemplateRenderer,
  renderCodeTemplate,
};
