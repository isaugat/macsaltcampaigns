/** node:sqlite behind the small part of the Cloudflare D1 API this project uses (local server and tests). */
export function localD1(database) {
  database.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  return {
    prepare: sql => ({ bind(...values) {
      const run = () => database.prepare(sql).all(...values);
      return { run, first: async () => run()[0] ?? null, all: async () => ({ results: run() }) };
    } }),
    // Runs without awaiting inside the transaction, so concurrent requests cannot interleave.
    async batch(statements) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(statement => ({ results: statement.run() }));
        database.exec('COMMIT');
        return results;
      } catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  };
}
