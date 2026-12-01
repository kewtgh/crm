-- Run in each connectable database. A versionless collation is normal when
-- both versions are NULL. Keep mismatched explicit collations and dependents.
WITH collations AS MATERIALIZED (
  SELECT c.oid, format('%I.%I', n.nspname, c.collname) AS name,
    c.collprovider AS provider, coalesce(c.colllocale, c.collcollate) AS locale,
    c.collversion AS recorded, pg_collation_actual_version(c.oid) AS actual
  FROM pg_collation c JOIN pg_namespace n ON n.oid = c.collnamespace
  WHERE c.collprovider <> 'd' AND c.collencoding IN (-1, pg_char_to_encoding(current_setting('server_encoding')))
), changed AS (
  SELECT c.*, coalesce((
    SELECT jsonb_agg(jsonb_build_object('object', pg_describe_object(d.classid, d.objid, d.objsubid),
       'index', coalesce(d.classid = 'pg_class'::regclass AND dependent.relkind = 'i', false))
       ORDER BY d.classid, d.objid, d.objsubid)
    FROM pg_depend d LEFT JOIN pg_class dependent ON d.classid = 'pg_class'::regclass AND dependent.oid = d.objid
    WHERE d.refclassid = 'pg_collation'::regclass AND d.refobjid = c.oid
  ), '[]'::jsonb) AS dependencies
  FROM collations c WHERE recorded IS DISTINCT FROM actual
), relations AS (
  SELECT c.*, format('%I.%I', n.nspname, c.relname) AS qualified
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
), checks AS (
  SELECT con.*, r.qualified
  FROM pg_constraint con JOIN relations r ON r.oid = con.conrelid
  WHERE con.contype = 'c'
), review AS (
  SELECT qualified AS object, CASE relkind WHEN 'm' THEN 'materialized_view'
    WHEN 'f' THEN 'foreign_table' ELSE 'partition' END AS reason
    FROM relations WHERE relkind IN ('m', 'p', 'f') OR relispartition
  UNION ALL
  SELECT r.qualified || '.' || quote_ident(a.attname), 'collatable_generated_column'
    FROM relations r JOIN pg_attribute a ON a.attrelid = r.oid JOIN pg_attrdef d ON d.adrelid = r.oid AND d.adnum = a.attnum
    WHERE a.attgenerated <> '' AND (a.attcollation <> 0 OR d.adbin::text ~ ':(inputcollid|collOid) [1-9]' OR EXISTS (
      SELECT FROM pg_depend p JOIN pg_proc f ON p.refobjid = f.oid
      WHERE p.classid = 'pg_attrdef'::regclass AND p.objid = d.oid AND p.refclassid = 'pg_proc'::regclass
        AND f.pronamespace <> 'pg_catalog'::regnamespace))
  UNION ALL
  SELECT r.qualified || '.' || quote_ident(c.conname),
    CASE c.contype WHEN 'x' THEN 'exclusion_constraint' ELSE 'collatable_foreign_key' END
    FROM pg_constraint c JOIN relations r ON r.oid = c.conrelid
    WHERE c.contype = 'x' OR (c.contype = 'f' AND EXISTS (
      SELECT FROM unnest(c.conkey, c.confkey, c.conpfeqop) AS k(child, parent, equality)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.child
      JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = k.parent
      JOIN pg_operator o ON o.oid = k.equality
      LEFT JOIN pg_collation ac ON ac.oid = a.attcollation
      LEFT JOIN pg_collation bc ON bc.oid = b.attcollation
      WHERE (a.attcollation <> 0 OR b.attcollation <> 0)
        -- With deterministic collations built-in equality for these types
        -- compares bytes (bpchar disregards trailing space), not sort order.
        AND NOT (coalesce(ac.collisdeterministic, false) AND coalesce(bc.collisdeterministic, false)
          AND o.oprnamespace = 'pg_catalog'::regnamespace AND o.oprname = '='
          AND o.oprleft = o.oprright AND o.oprleft IN ('text'::regtype, 'bpchar'::regtype, 'name'::regtype))))
  UNION ALL
  SELECT format('%I.%I.%I', n.nspname, t.typname, c.conname), 'collatable_domain_check'
    FROM pg_constraint c JOIN pg_type t ON t.oid = c.contypid JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE c.contype = 'c' AND t.typcollation <> 0 AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  UNION ALL
  SELECT qualified || '.' || quote_ident(conname), 'unvalidated_check'
    FROM checks WHERE NOT convalidated AND conbin::text ~ ':(inputcollid|collOid) [1-9]'
), indexes AS (
  SELECT r.qualified AS name, a.amname AS method, x.indexprs IS NOT NULL AS expression,
    x.indpred IS NOT NULL AS partial, x.indcollation::text ~ '(^| )[1-9]' AS collatable
  FROM pg_index x JOIN relations r ON r.oid = x.indexrelid JOIN pg_am a ON a.oid = r.relam
)
SELECT jsonb_build_object(
  'explicit', coalesce((SELECT jsonb_agg(to_jsonb(changed) - 'oid' ORDER BY name) FROM changed), '[]'::jsonb),
  'review', coalesce((SELECT jsonb_agg(to_jsonb(review) ORDER BY object, reason) FROM review), '[]'::jsonb),
  'indexes', coalesce((SELECT jsonb_agg(to_jsonb(indexes) ORDER BY name) FROM indexes
    WHERE expression OR partial OR collatable), '[]'::jsonb),
  'invalidIndexes', coalesce((SELECT jsonb_agg(x.indexrelid::regclass::text ORDER BY x.indexrelid)
    FROM pg_index x WHERE NOT (x.indisvalid AND x.indisready AND x.indislive)), '[]'::jsonb),
  'checks', coalesce((SELECT jsonb_agg(qualified || '.' || quote_ident(conname) ORDER BY qualified, conname)
    FROM checks WHERE convalidated AND conbin::text ~ ':(inputcollid|collOid) [1-9]'), '[]'::jsonb)
);
