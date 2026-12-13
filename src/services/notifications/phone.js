const normalizePhone = (value, defaultCountryCode = '+263') => {
  if (!value) return null;
  let phone = String(value)
    .trim()
    .replace(/[^\d+]/g, '');
  if (!phone) return null;
  if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
  if (phone.startsWith('0')) phone = `${defaultCountryCode}${phone.slice(1)}`;
  if (!phone.startsWith('+')) phone = `${defaultCountryCode}${phone}`;
  return phone;
};

module.exports = { normalizePhone };
