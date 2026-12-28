SELECT fk.conname, src.relname, local_col.attname,
       dest_ns.nspname, dest.relname, dest_col.attname,
       CASE fk.confupdtype WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT'
           WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' END,
       CASE fk.confdeltype WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT'
           WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' END
FROM pg_catalog.pg_constraint fk
JOIN pg_catalog.pg_class src ON src.oid = fk.conrelid
JOIN pg_catalog.pg_namespace src_ns ON src_ns.oid = src.relnamespace
JOIN pg_catalog.pg_class dest ON dest.oid = fk.confrelid
JOIN pg_catalog.pg_namespace dest_ns ON dest_ns.oid = dest.relnamespace
CROSS JOIN LATERAL generate_subscripts(fk.conkey, 1) AS pos(n)
JOIN pg_catalog.pg_attribute local_col
  ON local_col.attrelid = src.oid AND local_col.attnum = fk.conkey[pos.n]
JOIN pg_catalog.pg_attribute dest_col
  ON dest_col.attrelid = dest.oid AND dest_col.attnum = fk.confkey[pos.n]
WHERE fk.contype = 'f' AND src_ns.nspname = $1 AND ($2::text IS NULL OR src.relname = $2)
  AND has_schema_privilege(src_ns.oid, 'USAGE')
  AND has_schema_privilege(dest_ns.oid, 'USAGE')
  -- Hide the whole key if even one of its column pairs is inaccessible.
  AND NOT EXISTS (
    SELECT 1 FROM generate_subscripts(fk.conkey, 1) AS part(i)
    WHERE NOT has_column_privilege(src.oid, fk.conkey[part.i], 'SELECT, INSERT, UPDATE, REFERENCES')
       OR NOT has_column_privilege(dest.oid, fk.confkey[part.i], 'SELECT, INSERT, UPDATE, REFERENCES')
  )
ORDER BY src.relname, fk.conname, pos.n
