const { runScheduledAlertEmails } = require('../../server/scheduler');

module.exports.handler = async () => {
  await runScheduledAlertEmails();
  return { statusCode: 200 };
};
