/**
 * What students reported, for the team. Run from the repository root:
 *
 *   node server/cc/safety/reports.js                       list open reports, oldest first
 *   node server/cc/safety/reports.js hide-post <postId>    take a board post down
 *   node server/cc/safety/reports.js close-listing <id>    close a listing (Integration API)
 *   node server/cc/safety/reports.js resolve <reportId> "what was done"
 *
 * App Store review expects reports to be acted on within 24 hours. Check this every day.
 */

require('../../env').configureEnv();

const { types } = require('sharetribe-flex-integration-sdk');
const db = require('../db');
const { requireEnv } = require('../env');
const { getIntegrationSdk } = require('../integrationSdk');
const store = require('./store');

/* eslint-disable no-console */

const commands = {
  list: async () => {
    const reports = await store.listOpenReports();
    if (reports.length === 0) {
      console.log('No open reports.');
      return;
    }
    for (const report of reports) {
      console.log(
        [
          `#${report.id}  ${report.created_at.toISOString()}  ${report.reason}`,
          `  ${report.target_kind} ${report.target_id}  "${report.target_title}"`,
          `  owner: ${report.target_user_id || 'unknown'}`,
          `  from: ${report.reporter_name} <${report.reporter_email}> (${report.reporter_id})`,
          report.details ? `  details: ${report.details}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
  },
  'hide-post': async id => {
    const { rowCount } = await db.query('update board_posts set hidden = true where id = $1', [id]);
    console.log(rowCount ? `Post ${id} is hidden.` : `No post ${id}.`);
  },
  'close-listing': async id => {
    requireEnv(['SHARETRIBE_INTEGRATION_CLIENT_ID', 'SHARETRIBE_INTEGRATION_CLIENT_SECRET']);
    await getIntegrationSdk().listings.close({ id: new types.UUID(id) });
    console.log(`Listing ${id} is closed.`);
  },
  resolve: async (id, ...words) => {
    const resolution = words.join(' ').trim();
    if (!resolution) throw new Error('Say what was done, for example "hid the post".');
    const report = await store.resolveReport({ id, resolution });
    console.log(report ? `Report ${id} is resolved.` : `No open report ${id}.`);
  },
};

const [name = 'list', ...args] = process.argv.slice(2);
const command = commands[name];

requireEnv(['DATABASE_URL']);

(command ? command(...args) : Promise.reject(new Error(`Unknown command: ${name}`)))
  .catch(e => {
    console.error(e.message || e);
    process.exitCode = 1;
  })
  .finally(() => db.close());
