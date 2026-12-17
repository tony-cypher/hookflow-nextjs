export * from './auth-schema.ts';
export * from './client.ts';
export * from './migrate.ts';
export * from './schema.ts';

// Apps import these from here. Their own drizzle-orm could be a second, incompatible copy.
export {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
export type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
