const sdk = require('node-appwrite');
const { handleSubmitQuizLead, createLeadWriter } = require('./handler');

const writeLead = createLeadWriter(sdk);

module.exports = async ({ req, res, log, error }) => {
  return handleSubmitQuizLead({
    req,
    res,
    log,
    error,
    env: process.env,
    writeLead,
  });
};

module.exports.handleSubmitQuizLead = handleSubmitQuizLead;
module.exports.createLeadWriter = createLeadWriter;
