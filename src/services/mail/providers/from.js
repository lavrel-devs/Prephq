// "Wreddi <no-reply@x.com>" -> { name, email }
exports.parseFrom = (from) => {
  const m = /^\s*(.*?)\s*<(.+)>\s*$/.exec(from);
  return m ? { name: m[1] || 'Wreddi', email: m[2] } : { name: 'Wreddi', email: from.trim() };
};
