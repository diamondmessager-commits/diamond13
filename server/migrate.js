// Safe, additive, idempotent schema migration. NEVER drops or rewrites existing user data or collections.
// - createIndexes() only adds missing indexes (unlike syncIndexes(), it never removes existing ones).
// - Phase 2 only ADDS optional fields; legacy documents stay valid and need no backfill.
const VERSION = 2;
module.exports = async (mongoose, log) => {
  const models = require('./models');
  for (const [name, model] of Object.entries(models)) {
    try { await model.createCollection().catch(() => {}); await model.createIndexes(); }
    catch (e) { log(`index warning on ${name}: ${e.message}`); }
  }
  const meta = mongoose.connection.collection('_dm_meta');
  const cur = await meta.findOne({ _id: 'schema' });
  if (!cur || cur.version < VERSION) {
    // v2: add the channel-message pin index used by /pins (additive)
    await models.Message.collection.createIndex({ roomId: 1, pinned: 1 }, { sparse: true }).catch(() => {});
    await meta.updateOne({ _id: 'schema' }, { $set: { version: VERSION, migratedAt: new Date() } }, { upsert: true });
    log(`schema migrated to v${VERSION}`);
  } else log(`schema up to date (v${cur.version})`);
};
