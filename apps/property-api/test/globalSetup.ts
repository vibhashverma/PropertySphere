import { migrate } from '../src/db/migrate.js';

export default async function setup() {
  await migrate(process.env.DATABASE_URL!, true); // fresh schema in the TEST database only
}
