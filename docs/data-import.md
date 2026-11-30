# Clinical data transfer

The transfer reads a complete JSON snapshot of the seven clinical tables. It preserves source primary keys, customer–pet and pet–visit relationships, specialty assignments, nullable values, leading zeros in telephone numbers, and calendar dates. PostgreSQL stores the tables in the `customers`, `visits`, and `vets` schemas of a single database.

## Prepare a source snapshot

Pause source writes across the clinical services or use mutually consistent database backups. Export the tables with a database client against that snapshot. Each top-level JSON field contains an array of objects with the exact source column names below. Include empty arrays for empty tables. Use JSON numbers for IDs, strings for text, and JSON null for SQL NULL. Export DATE fields directly as `YYYY-MM-DD` calendar strings. Reading DATE into a timezone-aware timestamp can change the day.

| JSON field | Columns |
| --- | --- |
| types | id, name |
| owners | id, first_name, last_name, address, city, telephone |
| pets | id, name, birth_date, type_id, owner_id |
| visits | id, pet_id, visit_date, description |
| vets | id, first_name, last_name |
| specialties | id, name |
| vet_specialties | vet_id, specialty_id |

For example, a single MySQL instance holding the original tables can produce a consistent export with this read-only query. Run it against the selected clinical database with `mysql --batch --raw --skip-column-names` and redirect its single output row to a protected file. If the services use separate databases, collect the corresponding arrays from their frozen snapshots and combine them under the same keys.

```sql
SELECT JSON_OBJECT(
  'types', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'name', name)) FROM types), JSON_ARRAY()),
  'owners', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'first_name', first_name,
    'last_name', last_name, 'address', address, 'city', city, 'telephone', telephone)) FROM owners), JSON_ARRAY()),
  'pets', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'name', name,
    'birth_date', DATE_FORMAT(birth_date, '%Y-%m-%d'), 'type_id', type_id, 'owner_id', owner_id)) FROM pets), JSON_ARRAY()),
  'visits', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'pet_id', pet_id,
    'visit_date', DATE_FORMAT(visit_date, '%Y-%m-%d'), 'description', description)) FROM visits), JSON_ARRAY()),
  'vets', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'first_name', first_name,
    'last_name', last_name)) FROM vets), JSON_ARRAY()),
  'specialties', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'name', name)) FROM specialties), JSON_ARRAY()),
  'vet_specialties', COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('vet_id', vet_id,
    'specialty_id', specialty_id)) FROM vet_specialties), JSON_ARRAY())
);
```

## Rehearse locally

From the repository root, run either the supplied synthetic snapshot or a local export. Both commands create an ephemeral PGlite database and load the service schemas. Simulation ignores `DATABASE_URL`.

```sh
node scripts/import-clinical.cjs
node scripts/import-clinical.cjs --file /secure/path/clinical.json
```

The synthetic example includes the six canonical type IDs already present in a fresh Compose database. Its people, pets and visits are invented. Operator exports contain clinical and personal data and belong outside the repository.

## Apply and reconcile

Initialize the destination with `db/customers.sql`, `db/visits.sql`, and `db/vets.sql` before applying a snapshot. A fresh Compose database initializes these schemas on first startup. Stage the transfer before admitting application writes, retain the source snapshot and database backup, and supply the destination connection string through `DATABASE_URL`. The importing database role needs SELECT, INSERT and table lock privileges and ownership of the identity sequences.

```sh
node scripts/import-clinical.cjs --apply --file /secure/path/clinical.json > /secure/path/reconciliation.json
```

The importer locks the seven destination tables for writes, inserts in dependency order, compares all rows by primary key and validates every reference within one PostgreSQL transaction. Pre-existing rows must appear in the source with identical column values. A missing source table, duplicate key, invalid date, orphaned relationship, mismatching value or destination-only row fails the import. A failed transaction rolls back inserted records and identity changes. Resolve the source or staging discrepancy and retry the same command. An identical successful retry reports zero inserted rows.

Each table reports source and destination counts, inserted rows and SHA-256 digests. The digests cover ordered values of every column for every row in primary-key order. DATE columns also report null and non-null counts and the earliest and latest dates. Foreign key totals and matches include visits linked to pets across service schemas. Each identity report shows the maximum imported ID and the next generated ID. Identity repair preserves an existing higher sequence position. Review this report alongside source counts before admitting clinical traffic. To abandon a completed cutover, stop target writes and restore the pre-transfer database backup or return traffic to a consistent source snapshot.
