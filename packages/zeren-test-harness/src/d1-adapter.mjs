// Wraps a node:sqlite DatabaseSync so it satisfies the Cloudflare D1
// prepared-statement shape (`prepare(sql).bind(...).first/all/run/raw()`,
// plus `batch`) — a pure interface adapter with no schema or domain
// knowledge, so any worker code written against the D1 interface can run
// against a real, migrated local SQLite database in tests.
export function sqliteD1Adapter(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() {
          const result = database.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(result.changes ?? 0) } };
        },
        raw() { return []; },
      });
      return { ...statement([]), bind(...values) { return statement(values); }, raw() { return []; } };
    },
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

/** Wraps a query counter around every `.prepare()` call issued against a D1-shaped adapter — useful for asserting bounded query counts (e.g. no N+1). */
export function withQueryCounter(d1) {
  const state = { count: 0, log: [] };
  const wrapped = {
    prepare(sql) {
      const inner = d1.prepare(sql);
      state.count += 1;
      if (state.log.length < 5000) state.log.push(sql);
      return {
        bind(...values) {
          const bound = inner.bind(...values);
          return {
            first: (...args) => bound.first(...args),
            all: (...args) => bound.all(...args),
            run: (...args) => bound.run(...args),
            raw: (...args) => bound.raw(...args),
          };
        },
        first: (...args) => inner.first(...args),
        all: (...args) => inner.all(...args),
        run: (...args) => inner.run(...args),
        raw: (...args) => inner.raw(...args),
      };
    },
    batch: d1.batch?.bind(d1),
  };
  return { d1: wrapped, state };
}
