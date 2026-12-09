const { runScheduledAlertEmails } = require('../../server/scheduler');

module.exports.handler = async () => {
  const summary = await runScheduledAlertEmails();
  return {
    statusCode: 200,
    body: JSON.stringify(summary),
  };
};
