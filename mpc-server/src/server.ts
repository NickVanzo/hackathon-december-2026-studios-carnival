import { buildApp } from '#src/app.ts';
import { loadConfig } from '#src/config.ts';
import { getErrorMessage } from '#src/errors.ts';

const LISTEN_HOST = '0.0.0.0';

try {
  const config = loadConfig(process.env);
  const app = await buildApp(config);
  await app.listen({ port: config.port, host: LISTEN_HOST });
} catch (error) {
  process.stderr.write(`${getErrorMessage(error)}\n`);
  process.exit(1);
}
