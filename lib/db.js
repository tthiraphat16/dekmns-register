// Single database entry point. All SQL in this project is "SELECT * FROM auth_xxx(...)": the functions in
// db/003_auth.sql do the writing, each as one atomic transaction (the Neon HTTP driver has no interactive transactions).
let impl = null;

export function setDb(custom) { impl = custom; }   // tests inject a psql-backed adapter

export async function query(text, params = []) {
  if (!impl) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    impl = { query: (t, p) => sql.query(t, p) };
  }
  return impl.query(text, params);
}
