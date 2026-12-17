// Weekly off-site backup. Keys come from function variables only.
// This file does not read the dynamic execution key or the committed .env.
// A thrown error is a failed execution. The reason is logged without secrets.

module.exports = async (context) => {
  const { handleExecution } = await import('./run.mjs');
  return handleExecution(context || {});
};
