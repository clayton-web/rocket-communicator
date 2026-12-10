-- core_usage_record.cost_amount must be null or a finite non-negative number.
-- A negative, NaN, or infinite cost is refused. Existing rows are not updated
-- or deleted: if any violate the rule, this migration stops and leaves them.

DO $$
DECLARE
  violators integer;
BEGIN
  SELECT count(*)::integer INTO violators
  FROM "core_usage_record"
  WHERE "cost_amount" IS NOT NULL
    AND NOT (
      "cost_amount" >= 0
      AND "cost_amount" < 'Infinity'::double precision
    );

  IF violators > 0 THEN
    RAISE EXCEPTION
      'core_usage_record has % cost_amount value(s) that are negative or not finite. The migration will not change those rows.',
      violators;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'core_usage_record_cost_amount_finite_nonneg_check'
      AND conrelid = 'public.core_usage_record'::regclass
  ) THEN
    ALTER TABLE "core_usage_record"
      ADD CONSTRAINT "core_usage_record_cost_amount_finite_nonneg_check"
      CHECK (
        "cost_amount" IS NULL
        OR (
          "cost_amount" >= 0
          AND "cost_amount" < 'Infinity'::double precision
        )
      );
  END IF;
END $$;
