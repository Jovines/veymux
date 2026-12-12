import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { readSqliteValue, writeSqliteValue } from '../../src/server/utils/sqliteValue.js';

/** Legacy fixtures remain real JSON until the application migrates them. */
export function writeStoredFixture(file: string, value: unknown): void {
  if (fs.existsSync(`${file}.sqlite`)) writeSqliteValue(file,value);
  else fs.writeFileSync(file,JSON.stringify(value),{mode:0o600});
}
export const readStoredFixture = <T = any>(file: string): T => (fs.existsSync(`${file}.sqlite`) ? readSqliteValue<T>(file) : JSON.parse(fs.readFileSync(file,'utf8'))) as T;
export const storedFixtureText = (input: string | URL): string => { const file = input instanceof URL ? fileURLToPath(input) : input; return fs.existsSync(`${file}.sqlite`) ? JSON.stringify(readStoredFixture(file)) : fs.readFileSync(file,'utf8'); };
export const storedFixturePath = (file: string): string => fs.existsSync(`${file}.sqlite`) ? `${file}.sqlite` : file;
