// Entry point of the tasks of a deployment (infra/staging/bin/storebuilder), which runs it in the
// API's image: `prepare`, `check <commit>`, `checkout-page`, and `search-key`, which reads the master key from
// standard input and says the application key.
import { text } from 'node:stream/consumers';

import { S3Client } from '@aws-sdk/client-s3';

import { searchKeyValue } from '../search.ts';
import { checkCheckoutPage, checkRelease, prepare } from './check.ts';
import { readDeployedEnv } from './env.ts';

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

async function main([command, commit]: readonly string[]): Promise<number> {
  if (command === 'search-key') {
    print(searchKeyValue((await text(process.stdin)).trim()));
    return 0;
  }
  const settings = readDeployedEnv();
  if (command === 'prepare') {
    const storage = new S3Client({
      endpoint: settings.STORAGE_ENDPOINT,
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: settings.STORAGE_ACCESS_KEY_ID,
        secretAccessKey: settings.STORAGE_SECRET_ACCESS_KEY,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    for (const line of await prepare(settings, storage, fetch)) print(line);
    return 0;
  }
  if (command === 'check' && commit !== undefined) {
    await checkRelease(settings, commit, fetch, print);
    return 0;
  }
  if (command === 'checkout-page') {
    await checkCheckoutPage(settings, fetch, print);
    return 0;
  }
  process.stderr.write('Usage: cli.ts prepare | check <commit> | checkout-page | search-key\n');
  return 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  // The cause says why an address could not be reached; the message alone does not.
  const { message, cause } = error instanceof Error ? error : new Error(String(error));
  process.stderr.write(`${message}${cause instanceof Error ? `: ${cause.message}` : ''}\n`);
  process.exitCode = 1;
}
