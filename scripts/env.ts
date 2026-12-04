// Load .env for scripts (Node >= 20.12). Variables already in the environment win.
try {
  process.loadEnvFile(".env");
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
}
